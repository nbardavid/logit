//! One phone's connection, as the host sees it: the handshake that agrees its keys, the
//! pairing, and what is sent to it (sealed, in counter order, in parts when long). The wire
//! is described in `link.rs`.

use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use p256::{PublicKey, SecretKey};
use serde_json::{json, Value};

use super::calls::Chans;
use super::crypto::{derive, Keys, Opener, Sealer};
use super::current;
use super::devices::{self, now_ms, Device, Mobile};

/// The relay takes frames up to 1 MiB; a sealed message this long, in base64 and its
/// envelope, stays under it.
const MAX_PLAIN: usize = 700_000;
const PART: usize = 512 * 1024;
/// Shorter than this, a message goes as it is.
const WORTH_ZIPPING: usize = 512;

/// What one phone connection sends: clear frames before the keys, sealed ones after, in
/// counter order whatever thread sends them.
pub(super) struct ConnOut {
    pub(super) conn: String,
    pub(super) sealer: Mutex<Option<Sealer>>,
    /// The phone reads compressed messages (its hello says so, `"z": 1`).
    pub(super) zips: AtomicBool,
    pub(super) tx: Sender<String>,
}

impl ConnOut {
    pub(super) fn clear(&self, v: &Value) {
        let d = STANDARD.encode(v.to_string());
        let _ = self
            .tx
            .send(json!({ "conn": self.conn, "d": d }).to_string());
    }

    pub(super) fn close(&self, reason: &str) {
        let msg = json!({ "t": "close", "conn": self.conn, "reason": reason });
        let _ = self.tx.send(msg.to_string());
        *self.sealer.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    /// Seals `v` for the phone, in parts when it would not fit in one relay frame.
    pub(super) fn send(&self, v: Value) {
        let plain = v.to_string();
        if plain.len() <= MAX_PLAIN {
            return self.seal(&plain);
        }
        let (key, whole, last) =
            if let (Some(chan), Some(line)) = (v.get("chan"), v["line"].as_str()) {
                (("chan", chan.clone()), line.to_string(), true)
            } else if let (Some(id), Some(ok)) = (v.get("id"), v.get("ok")) {
                (("id", id.clone()), ok.to_string(), false)
            } else {
                eprintln!("logit remote: a message too long for the phone was dropped");
                return;
            };
        // One sequence at a time on this connection, so its parts stay together.
        let mut sealer = self.sealer.lock().unwrap_or_else(|e| e.into_inner());
        let (mut rest, mut parts) = (whole.as_str(), 0);
        loop {
            // Escaping can make a piece several times longer in JSON: smaller until it fits.
            let mut max = PART;
            let (text, at) = loop {
                let at = cut(rest, max);
                let piece = &rest[..at];
                let msg = if last && at == rest.len() {
                    json!({ key.0: key.1.clone(), "line": piece })
                } else {
                    json!({ key.0: key.1.clone(), "part": piece })
                };
                let text = msg.to_string();
                if text.len() <= MAX_PLAIN || max <= 1024 {
                    break (text, at);
                }
                max /= 2;
            };
            self.seal_with(&mut sealer, &text);
            parts += 1;
            rest = &rest[at..];
            if rest.is_empty() {
                break;
            }
        }
        if !last {
            let end = json!({ key.0: key.1, "parts": parts }).to_string();
            self.seal_with(&mut sealer, &end);
        }
    }

    fn seal(&self, plain: &str) {
        let mut sealer = self.sealer.lock().unwrap_or_else(|e| e.into_inner());
        self.seal_with(&mut sealer, plain);
    }

    fn seal_with(&self, sealer: &mut Option<Sealer>, plain: &str) {
        // Gone once the connection closed: nothing more for it.
        let Some(sealer) = sealer.as_mut() else {
            return;
        };
        let zipped = (self.zips.load(Ordering::Relaxed) && plain.len() >= WORTH_ZIPPING)
            .then(|| zip(plain))
            .flatten();
        let d = STANDARD.encode(sealer.seal(zipped.as_deref().unwrap_or(plain.as_bytes())));
        // Queued under the sealer's lock: counters reach the wire in order.
        let _ = self
            .tx
            .send(json!({ "conn": self.conn, "d": d }).to_string());
    }
}

/// `plain` gzipped: the phone tells it by its first byte, which JSON never starts with.
fn zip(plain: &str) -> Option<Vec<u8>> {
    let mut out = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    out.write_all(plain.as_bytes()).ok()?;
    out.finish().ok()
}

/// Where to cut `s` to keep at most `max` bytes, on a character boundary.
fn cut(s: &str, max: usize) -> usize {
    let mut at = max.min(s.len());
    while !s.is_char_boundary(at) {
        at -= 1;
    }
    at
}

pub(super) enum Stage {
    Hello,
    /// Keys agreed, waiting for the phone's first sealed frame (`pair`, or anything from a
    /// known phone).
    First {
        opener: Opener,
        phone: String,
    },
    Open {
        opener: Opener,
        phone: String,
    },
}

pub(super) struct Conn {
    pub(super) out: Arc<ConnOut>,
    pub(super) chans: Chans,
    pub(super) stage: Stage,
    pub(super) inflight: Arc<AtomicUsize>,
    /// A long call's parts so far (`link::assemble`).
    pub(super) parts: String,
}

impl Conn {
    pub(super) fn phone(&self) -> Option<&str> {
        match &self.stage {
            Stage::Open { phone, .. } => Some(phone),
            _ => None,
        }
    }
}

pub(super) fn host_key(m: &Mobile) -> Result<SecretKey, String> {
    let der = STANDARD.decode(&m.host_key).map_err(|_| "bad host key")?;
    <SecretKey as p256::pkcs8::DecodePrivateKey>::from_pkcs8_der(&der)
        .map_err(|_| "bad host key".to_string())
}

/// A raw uncompressed P-256 point, in base64 (url-safe also taken): the key and its
/// canonical form, standard base64, as devices are stored.
pub(super) fn point(b64: &str) -> Result<(PublicKey, String), String> {
    let bytes = STANDARD
        .decode(b64)
        .or_else(|_| URL_SAFE_NO_PAD.decode(b64))
        .map_err(|_| "bad key")?;
    if bytes.len() != 65 || bytes[0] != 4 {
        return Err("bad key".into());
    }
    let key = PublicKey::from_sec1_bytes(&bytes).map_err(|_| "bad key")?;
    Ok((key, STANDARD.encode(&bytes)))
}

pub(super) fn dh(secret: &SecretKey, public: &PublicKey) -> Vec<u8> {
    p256::ecdh::diffie_hellman(secret.to_nonzero_scalar(), public.as_affine())
        .raw_secret_bytes()
        .to_vec()
}

/// The host's side of the keys: both of the phone's keys against the host's static key, and
/// the two ephemeral keys together.
pub(super) fn host_keys(
    host: &SecretKey,
    eph: &SecretKey,
    phone: &PublicKey,
    phone_eph: &PublicKey,
    room: &str,
) -> Keys {
    derive(
        room.as_bytes(),
        &dh(host, phone_eph),
        &dh(host, phone),
        &dh(eph, phone_eph),
    )
}

/// The phone's hello answered: the keys, the host's hello and the phone's static key.
pub(super) fn hello(
    host: &SecretKey,
    room: &str,
    frame: &[u8],
) -> Result<(Keys, Value, String, bool), String> {
    let v: Value = serde_json::from_slice(frame).map_err(|_| "bad hello")?;
    let (phone, phone_b64) = point(v["hello"]["phone"].as_str().ok_or("bad hello")?)?;
    let (phone_eph, _) = point(v["hello"]["eph"].as_str().ok_or("bad hello")?)?;
    let eph = devices::new_key();
    let keys = host_keys(host, &eph, &phone, &phone_eph, room);
    let eph_b64 = STANDARD.encode(eph.public_key().to_sec1_bytes());
    let zips = v["hello"]["z"] == 1;
    Ok((
        keys,
        json!({ "hello": { "eph": eph_b64 } }),
        phone_b64,
        zips,
    ))
}

/// The paired device with this static key, as the file has it now.
pub(super) fn known(phone: &str) -> Option<String> {
    current()?
        .devices
        .iter()
        .find(|d| d.public_key == phone)
        .map(|d| d.id.clone())
}

/// What the phone calls itself: one line, at most 40 characters.
pub(super) fn device_name(v: &Value) -> String {
    let name: String = v
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(40)
        .collect();
    let name = name.trim().to_string();
    if name.is_empty() {
        "Phone".into()
    } else {
        name
    }
}

/// Spends `token` for `phone` and stores it as a device: its id. A phone paired meanwhile
/// keeps its id and the token is left.
pub(super) fn pair(phone: &str, token: &str, name: String) -> Result<String, String> {
    devices::update(|m| {
        if let Some(d) = m.devices.iter().find(|d| d.public_key == phone) {
            return Ok(d.id.clone());
        }
        let now = now_ms();
        if !devices::take_token(m, token, now) {
            return Err("unpaired".into());
        }
        let id = devices::random_id::<8>();
        m.devices.push(Device {
            id: id.clone(),
            name,
            public_key: phone.to_string(),
            added_at: now,
            last_seen: Some(now),
            push: None,
        });
        Ok(id)
    })
}

pub(super) fn open_json(opener: &mut Opener, frame: &[u8]) -> Result<Value, String> {
    let plain = opener.open(frame)?;
    serde_json::from_slice(&plain).map_err(|_| "bad frame".into())
}

/// Ends a phone connection: told why when it has keys, then closed by the relay.
pub(super) fn refuse(conn: Conn, reason: &str) {
    eprintln!("logit remote: refused a phone ({reason})");
    if reason == "unpaired" {
        conn.out.send(json!({ "event": "unpaired" }));
    }
    conn.out.close(reason);
    conn.chans.close_all();
    super::push::set_viewing(&conn.out.conn, None);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What `send` queued, opened as the phone would.
    fn sent(v: Value) -> Vec<String> {
        let (tx, rx) = std::sync::mpsc::channel();
        let key = [9u8; 32];
        let out = ConnOut {
            conn: "c".into(),
            sealer: Mutex::new(Some(Sealer::new(key))),
            zips: AtomicBool::new(false),
            tx,
        };
        out.send(v);
        drop(out);
        let mut opener = Opener::new(key);
        rx.iter()
            .map(|t| {
                let v: Value = serde_json::from_str(&t).unwrap();
                let frame = STANDARD.decode(v["d"].as_str().unwrap()).unwrap();
                String::from_utf8(opener.open(&frame).unwrap()).unwrap()
            })
            .collect()
    }

    #[test]
    fn long_lines_go_in_parts_that_fit() {
        // Quotes and control characters grow when escaped.
        let line = "\"\u{1}é".repeat(300_000);
        let frames = sent(json!({ "chan": "7", "line": line }));
        assert!(frames.len() > 1);
        assert!(frames.iter().all(|f| f.len() <= MAX_PLAIN));
        let msgs: Vec<Value> = frames
            .iter()
            .map(|f| serde_json::from_str(f).unwrap())
            .collect();
        let (last, parts) = msgs.split_last().unwrap();
        let mut joined: String = parts.iter().map(|m| m["part"].as_str().unwrap()).collect();
        joined += last["line"].as_str().unwrap();
        assert_eq!(joined, line);
        assert!(msgs.iter().all(|m| m["chan"] == "7"));
    }

    #[test]
    fn long_messages_are_zipped_for_a_phone_that_reads_them() {
        let (tx, rx) = std::sync::mpsc::channel();
        let out = ConnOut {
            conn: "c".into(),
            sealer: Mutex::new(Some(Sealer::new([9u8; 32]))),
            zips: AtomicBool::new(true),
            tx,
        };
        let long = json!({ "id": 1, "ok": "word ".repeat(10_000) });
        out.send(json!({ "id": 0, "ok": 1 }));
        out.send(long.clone());
        let mut opener = Opener::new([9u8; 32]);
        let mut next = || {
            let v: Value = serde_json::from_str(&rx.recv().unwrap()).unwrap();
            let frame = STANDARD.decode(v["d"].as_str().unwrap()).unwrap();
            opener.open(&frame).unwrap()
        };
        assert_eq!(next()[0], b'{');
        let zipped = next();
        assert!(zipped[0] == 0x1f && zipped.len() < 1_000);
        let plain: Value =
            serde_json::from_reader(flate2::read::GzDecoder::new(&zipped[..])).unwrap();
        assert_eq!(plain, long);
    }

    #[test]
    fn long_answers_go_in_parts() {
        let ok = json!({ "text": "x".repeat(2_000_000) });
        let frames = sent(json!({ "id": 3, "ok": ok }));
        let msgs: Vec<Value> = frames
            .iter()
            .map(|f| serde_json::from_str(f).unwrap())
            .collect();
        let (end, parts) = msgs.split_last().unwrap();
        assert_eq!(*end, json!({ "id": 3, "parts": parts.len() }));
        let joined: String = parts.iter().map(|m| m["part"].as_str().unwrap()).collect();
        assert_eq!(serde_json::from_str::<Value>(&joined).unwrap(), ok);
        assert_eq!(
            sent(json!({ "id": 4, "ok": 1 })),
            vec![r#"{"id":4,"ok":1}"#]
        );
    }
}
