//! Web Push, sent by the host itself (outbound HTTPS to the phone's push service; the relay
//! is not involved). A moment is a workspace that needs the user; each one is pushed once,
//! to every device with a subscription, unless a phone has that workspace open.
//!
//! Wire: RFC 8291 `aes128gcm` bodies, signed with VAPID (RFC 8292). The payload is
//! `{"title": <task>, "body": <word>, "workspace": <id>}`.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes128Gcm, Nonce};
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use hkdf::Hkdf;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use p256::{PublicKey, SecretKey};
use serde_json::{json, Value};
use sha2::Sha256;

use super::devices::{self, now_ms};
use crate::host::HostList;
use crate::report::Report;
use crate::store::Catalog;

const EVERY: Duration = Duration::from_secs(2);
const TTL: &str = "3600";
const RECORD_SIZE: u32 = 4096;

/// A phone's `PushSubscription`: where to post, and its keys.
pub struct Subscription {
    pub endpoint: String,
    pub p256dh: Vec<u8>,
    pub auth: Vec<u8>,
}

impl Subscription {
    pub fn parse(v: &Value) -> Option<Self> {
        let b64 = |s: &Value| {
            let s = s.as_str()?;
            URL_SAFE_NO_PAD
                .decode(s.trim_end_matches('='))
                .or_else(|_| STANDARD.decode(s))
                .ok()
        };
        let endpoint = v["endpoint"].as_str()?.to_string();
        if !endpoint.starts_with("https://") {
            return None;
        }
        let p256dh = b64(&v["keys"]["p256dh"])?;
        let auth = b64(&v["keys"]["auth"])?;
        (p256dh.len() == 65 && auth.len() == 16).then_some(Self {
            endpoint,
            p256dh,
            auth,
        })
    }
}

fn expand(prk: &Hkdf<Sha256>, info: &[u8], out: &mut [u8]) {
    prk.expand(info, out).expect("valid HKDF length");
}

/// RFC 8291 §3: the payload as one `aes128gcm` record, under a fresh key and salt.
pub fn encrypt(sub: &Subscription, payload: &[u8]) -> Vec<u8> {
    let mut salt = [0u8; 16];
    getrandom::fill(&mut salt).expect("random bytes");
    encrypt_with(sub, payload, salt, &devices::new_key())
}

pub fn encrypt_with(
    sub: &Subscription,
    payload: &[u8],
    salt: [u8; 16],
    eph: &SecretKey,
) -> Vec<u8> {
    let ua = PublicKey::from_sec1_bytes(&sub.p256dh).expect("a checked key");
    let as_pub = eph.public_key().to_sec1_bytes();
    let shared = p256::ecdh::diffie_hellman(eph.to_nonzero_scalar(), ua.as_affine());
    let key_prk = Hkdf::<Sha256>::new(Some(&sub.auth), shared.raw_secret_bytes());
    let info = [b"WebPush: info\0".as_slice(), &sub.p256dh, &as_pub].concat();
    let mut ikm = [0u8; 32];
    expand(&key_prk, &info, &mut ikm);
    let prk = Hkdf::<Sha256>::new(Some(&salt), &ikm);
    let (mut cek, mut nonce) = ([0u8; 16], [0u8; 12]);
    expand(&prk, b"Content-Encoding: aes128gcm\0", &mut cek);
    expand(&prk, b"Content-Encoding: nonce\0", &mut nonce);
    let record = [payload, &[2]].concat();
    let ct = Aes128Gcm::new(&cek.into())
        .encrypt(
            &Nonce::try_from(&nonce[..]).expect("12 bytes"),
            record.as_slice(),
        )
        .expect("AES-GCM encryption does not fail");
    let mut body = salt.to_vec();
    body.extend(RECORD_SIZE.to_be_bytes());
    body.push(as_pub.len() as u8);
    body.extend(&*as_pub);
    body.extend(ct);
    body
}

/// The JWT's `sub`: the relay's own `https://` origin (Apple refuses `localhost` addresses),
/// else a mail address on a reserved domain.
pub fn vapid_sub(relay: Option<&str>) -> String {
    relay
        .filter(|r| r.starts_with("https://"))
        .map_or_else(|| "mailto:logit@example.com".into(), str::to_string)
}

/// RFC 8292: `vapid t=<ES256 JWT>, k=<public key>` for the push service of `endpoint`.
pub fn vapid_header(endpoint: &str, key: &SigningKey, sub: &str, now: u64) -> String {
    let aud = endpoint.split('/').take(3).collect::<Vec<_>>().join("/");
    let enc = |v: Value| URL_SAFE_NO_PAD.encode(v.to_string());
    let signing = format!(
        "{}.{}",
        enc(json!({ "typ": "JWT", "alg": "ES256" })),
        enc(json!({ "aud": aud, "exp": now + 12 * 3600, "sub": sub }))
    );
    let sig: Signature = key.sign(signing.as_bytes());
    format!(
        "vapid t={signing}.{}, k={}",
        URL_SAFE_NO_PAD.encode(sig.to_bytes()),
        public_b64(key)
    )
}

/// The raw 65-byte public key, base64url: what the phone subscribes with.
pub fn public_b64(key: &SigningKey) -> String {
    URL_SAFE_NO_PAD.encode(key.verifying_key().to_sec1_point(false).as_bytes())
}

pub fn vapid_key(b64: &str) -> Option<SigningKey> {
    let der = STANDARD.decode(b64).ok()?;
    let secret = <SecretKey as p256::pkcs8::DecodePrivateKey>::from_pkcs8_der(&der).ok()?;
    Some(SigningKey::from(secret))
}

#[derive(Debug, PartialEq)]
pub struct Moment {
    pub workspace: String,
    /// `<task> · <Question|To review|PR ready|Blocked|Waiting>`
    pub text: String,
}

/// What was already told: chats that waited, and each workspace's last stopped state.
#[derive(Default, Clone)]
pub struct Seen {
    primed: bool,
    waiting: HashSet<String>,
    states: HashMap<String, String>,
}

fn stop_word(state: &str) -> Option<&'static str> {
    match state {
        "question" => Some("Question"),
        "review" => Some("To review"),
        "ready" => Some("PR ready"),
        "blocked" => Some("Blocked"),
        _ => None,
    }
}

/// The workspace's name, or its first chat's title, else its colour word.
fn task(catalog: &Catalog, workspace: &str) -> String {
    let Some(w) = catalog.workspaces.iter().find(|w| w.id == workspace) else {
        return "logit".into();
    };
    let colour = crate::naming::colour_of(w);
    let first = catalog
        .chats
        .iter()
        .filter(|c| c.workspace_id == workspace && !c.title.trim().is_empty())
        .min_by_key(|c| c.created_at)
        .map(|c| c.title.trim().to_string());
    if !w.name.trim().is_empty() && w.name != colour {
        w.name.trim().to_string()
    } else {
        first.unwrap_or(colour)
    }
}

/// What newly needs the user: a chat that became `waiting`, or a report whose state became
/// a stop. Each only once; nothing for the first look (it only sets the baseline), nor for a
/// workspace a phone has open.
pub fn moments(
    prev: &Seen,
    list: &HostList,
    reports: &[Report],
    catalog: &Catalog,
    viewing: &[String],
) -> (Seen, Vec<Moment>) {
    let mut next = Seen {
        primed: true,
        ..Seen::default()
    };
    let mut out: Vec<Moment> = Vec::new();
    let mut said: HashSet<String> = HashSet::new();
    let mut push = |ws: &str, word: &str, out: &mut Vec<Moment>| {
        if prev.primed && !viewing.iter().any(|v| v == ws) && said.insert(ws.to_string()) {
            out.push(Moment {
                workspace: ws.to_string(),
                text: format!("{} · {word}", task(catalog, ws)),
            });
        }
    };
    for r in reports {
        if stop_word(&r.state).is_some() {
            next.states.insert(r.workspace_id.clone(), r.state.clone());
            if prev.states.get(&r.workspace_id) != Some(&r.state) {
                push(&r.workspace_id, stop_word(&r.state).unwrap(), &mut out);
            }
        }
    }
    for c in list.chats.iter().filter(|c| c.waiting) {
        next.waiting.insert(c.id.clone());
        if prev.waiting.contains(&c.id) {
            continue;
        }
        if let Some(rec) = catalog.chats.iter().find(|r| r.id == c.id) {
            push(&rec.workspace_id, "Waiting", &mut out);
        }
    }
    (next, out)
}

/// `{title, body, workspace}` from a moment.
fn payload(m: &Moment) -> Vec<u8> {
    let (title, body) = m.text.rsplit_once(" · ").unwrap_or((&m.text, ""));
    json!({ "title": title, "body": body, "workspace": m.workspace })
        .to_string()
        .into_bytes()
}

/// Which workspace each phone connection has open.
static VIEWING: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

pub fn set_viewing(conn: &str, workspace: Option<String>) {
    let mut v = VIEWING.lock().unwrap_or_else(|e| e.into_inner());
    let map = v.get_or_insert_with(HashMap::new);
    match workspace {
        Some(w) => map.insert(conn.to_string(), w),
        None => map.remove(conn),
    };
}

/// The relay line dropped: its connections are gone, and none says so.
pub fn clear_viewing() {
    *VIEWING.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

pub(crate) fn viewing() -> Vec<String> {
    let v = VIEWING.lock().unwrap_or_else(|e| e.into_inner());
    v.iter().flat_map(|m| m.values().cloned()).collect()
}

/// Posts one push. Err(true) when the service says the subscription is gone.
fn post(sub: &Subscription, key: &SigningKey, jwt_sub: &str, payload: &[u8]) -> Result<(), bool> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .into();
    let res = agent
        .post(&sub.endpoint)
        .header(
            "Authorization",
            vapid_header(&sub.endpoint, key, jwt_sub, now_ms() / 1000),
        )
        .header("Content-Encoding", "aes128gcm")
        .header("Content-Type", "application/octet-stream")
        .header("TTL", TTL)
        .header("Urgency", "high")
        .send(&encrypt(sub, payload)[..]);
    match res {
        Ok(r) if r.status().is_success() => Ok(()),
        Ok(r) => Err(matches!(r.status().as_u16(), 404 | 410)),
        Err(_) => Err(false),
    }
}

fn deliver(m: &Moment) {
    let Some(mobile) = super::current() else {
        return;
    };
    let Some(key) = vapid_key(&mobile.vapid_key) else {
        return;
    };
    let body = payload(m);
    let jwt_sub = vapid_sub(mobile.relay.as_deref());
    for d in &mobile.devices {
        let Some(sub) = d.push.as_ref().and_then(Subscription::parse) else {
            continue;
        };
        if post(&sub, &key, &jwt_sub, &body) == Err(true) {
            let id = d.id.clone();
            let _ = devices::update(|m| {
                if let Some(d) = m.devices.iter_mut().find(|d| d.id == id) {
                    d.push = None;
                }
                Ok(())
            });
        }
    }
}

/// Looks every two seconds, while some device has a subscription, once per process.
pub fn start(sock: std::path::PathBuf) {
    if cfg!(test) {
        return;
    }
    std::thread::spawn(move || {
        let mut seen = Seen::default();
        loop {
            std::thread::sleep(EVERY);
            let subscribed =
                super::current().is_some_and(|m| m.devices.iter().any(|d| d.push.is_some()));
            if !subscribed {
                seen = Seen::default();
                continue;
            }
            let Ok(list) = super::calls::host_list(&sock) else {
                continue;
            };
            let (next, found) = moments(
                &seen,
                &list,
                &crate::report::list(&crate::store::data_dir()),
                &crate::store::saved_catalog(),
                &viewing(),
            );
            seen = next;
            for m in &found {
                deliver(m);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::HostChat;

    fn b64(s: &str) -> Vec<u8> {
        URL_SAFE_NO_PAD.decode(s).unwrap()
    }

    #[test]
    fn encrypts_rfc8291_example() {
        let sub = Subscription {
            endpoint: "https://push.example.net/push/x".into(),
            p256dh: b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
            auth: b64("BTBZMqHH6r4Tts7J_aSIgg"),
        };
        let eph =
            SecretKey::from_slice(&b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")).unwrap();
        let salt: [u8; 16] = b64("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let body = encrypt_with(
            &sub,
            b"When I grow up, I want to be a watermelon",
            salt,
            &eph,
        );
        let want = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";
        assert_eq!(URL_SAFE_NO_PAD.encode(&body), want);
        assert_eq!(body.len(), 144);
    }

    #[test]
    fn vapid_is_es256_jwt() {
        use p256::ecdsa::signature::Verifier;
        let key = SigningKey::from(devices::new_key());
        let sub = vapid_sub(Some("https://relay.example.com"));
        let h = vapid_header("https://fcm.googleapis.com/fcm/send/abc", &key, &sub, 1000);
        let rest = h.strip_prefix("vapid t=").unwrap();
        let (jwt, k) = rest.split_once(", k=").unwrap();
        assert_eq!(k, public_b64(&key));
        assert_eq!(b64(k).len(), 65);
        let parts: Vec<&str> = jwt.split('.').collect();
        let claims: Value = serde_json::from_slice(&b64(parts[1])).unwrap();
        assert_eq!(
            claims,
            json!({ "aud": "https://fcm.googleapis.com", "exp": 1000 + 43200, "sub": "https://relay.example.com" })
        );
        let head: Value = serde_json::from_slice(&b64(parts[0])).unwrap();
        assert_eq!(head, json!({ "typ": "JWT", "alg": "ES256" }));
        let sig = Signature::from_slice(&b64(parts[2])).unwrap();
        key.verifying_key()
            .verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &sig)
            .unwrap();
    }

    #[test]
    fn vapid_sub_is_the_relay_origin() {
        assert_eq!(
            vapid_sub(Some("https://relay.example.com")),
            "https://relay.example.com"
        );
        assert_eq!(vapid_sub(None), "mailto:logit@example.com");
        assert_eq!(
            vapid_sub(Some("http://localhost:8787")),
            "mailto:logit@example.com"
        );
    }

    fn catalog() -> Catalog {
        serde_json::from_value(json!({
            "workspaces": [{ "id": "w1", "projectId": "p", "name": "", "branch": "",
                "base": "", "path": "/x/amber", "createdAt": 1 }],
            "chats": [{ "id": "c1", "workspaceId": "w1", "title": "Fix login", "createdAt": 1 }]
        }))
        .unwrap()
    }

    fn list(waiting: bool) -> HostList {
        HostList {
            chats: vec![HostChat {
                id: "c1".into(),
                alive: true,
                working: false,
                waiting,
                unread: false,
                history_len: 0,
                account: None,
            }],
            terms: vec![],
        }
    }

    fn report(state: &str) -> Report {
        serde_json::from_value(json!({
            "workspaceId": "w1", "chatId": "c1", "at": 1, "state": state,
            "title": "T", "summary": ""
        }))
        .unwrap()
    }

    #[test]
    fn moment_once_per_stop() {
        let cat = catalog();
        let (s, m) = moments(&Seen::default(), &list(true), &[], &cat, &[]);
        assert!(m.is_empty(), "the first look is only a baseline");
        let (s, m) = moments(&s, &list(false), &[], &cat, &[]);
        assert!(m.is_empty());
        let (s, m) = moments(&s, &list(true), &[], &cat, &[]);
        assert_eq!(
            m,
            vec![Moment {
                workspace: "w1".into(),
                text: "Fix login · Waiting".into()
            }]
        );
        let (s, m) = moments(&s, &list(true), &[], &cat, &[]);
        assert!(m.is_empty(), "still waiting: said once");
        // A report stop, and the chat waiting with it, is one moment.
        let (s, m) = moments(&s, &list(true), &[report("review")], &cat, &[]);
        assert_eq!(m[0].text, "Fix login · To review");
        let (s, m) = moments(&s, &list(true), &[report("review")], &cat, &[]);
        assert!(m.is_empty());
        let (s, m) = moments(&s, &list(false), &[report("working")], &cat, &[]);
        assert!(m.is_empty());
        let (_, m) = moments(&s, &list(false), &[report("ready")], &cat, &[]);
        assert_eq!(m[0].text, "Fix login · PR ready");
    }

    #[test]
    fn no_push_while_viewing() {
        let cat = catalog();
        let (s, _) = moments(&Seen::default(), &list(false), &[], &cat, &[]);
        let (s, m) = moments(&s, &list(true), &[], &cat, &["w1".into()]);
        assert!(m.is_empty());
        let (_, m) = moments(&s, &list(true), &[], &cat, &[]);
        assert!(
            m.is_empty(),
            "what was seen while viewing is not pushed later"
        );
    }

    #[test]
    fn payload_shape_and_colour_fallback() {
        let mut cat = catalog();
        cat.chats.clear();
        assert_eq!(task(&cat, "w1"), "amber");
        cat.workspaces[0].name = "Login".into();
        let p: Value = serde_json::from_slice(&payload(&Moment {
            workspace: "w1".into(),
            text: format!("{} · Waiting", task(&cat, "w1")),
        }))
        .unwrap();
        assert_eq!(
            p,
            json!({ "title": "Login", "body": "Waiting", "workspace": "w1" })
        );
    }
}
