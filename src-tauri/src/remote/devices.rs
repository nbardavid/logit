//! What the Mac knows about phones: its relay, its keys, the paired phones and the pairing
//! tokens waiting to be scanned. One file, `mobile.json` in the profile folder, readable by
//! the user alone. The app and the host both write it: both processes write only through
//! `update`, which holds an exclusive lock on `mobile.lock` around load, change and save.

use std::path::PathBuf;

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use p256::pkcs8::EncodePrivateKey;
use p256::SecretKey;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::store::data_dir;

/// A pairing QR works for five minutes.
const TOKEN_TTL_MS: u64 = 5 * 60_000;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Mobile {
    pub relay: Option<String>,
    pub room: String,
    pub room_secret: String,
    /// The host's P-256 key, base64 PKCS#8.
    pub host_key: String,
    /// The key web push is signed with, base64 PKCS#8.
    pub vapid_key: String,
    pub awake: bool,
    pub devices: Vec<Device>,
    pub tokens: Vec<Token>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Device {
    pub id: String,
    /// Filled in by the host when the phone connects.
    pub name: String,
    pub public_key: String,
    pub added_at: u64,
    /// Milliseconds since the epoch.
    pub last_seen: Option<u64>,
    pub push: Option<Value>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Token {
    pub value: String,
    pub expires_at: u64,
}

pub(crate) fn file() -> PathBuf {
    data_dir().join("mobile.json")
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).expect("the system has randomness");
    bytes
}

pub(crate) fn random_id<const N: usize>() -> String {
    URL_SAFE_NO_PAD.encode(random::<N>())
}

pub(crate) fn new_key() -> SecretKey {
    loop {
        // All but a vanishing share of 32-byte strings are valid keys.
        if let Ok(key) = SecretKey::from_slice(&random::<32>()) {
            return key;
        }
    }
}

fn key_b64(key: &SecretKey) -> String {
    let der = key.to_pkcs8_der().expect("a P-256 key encodes");
    STANDARD.encode(der.as_bytes())
}

/// The state on disk. Only a missing file starts afresh (a new room and keys, saved); a file
/// that cannot be read or parsed is an error and is never overwritten.
/// The pairing state, made on first use. Reads and writes go through `update`, under the lock.
pub fn load() -> Result<Mobile, String> {
    update(|m| Ok(m.clone()))
}

fn read() -> Result<Mobile, String> {
    let mut m: Mobile = match std::fs::read_to_string(file()) {
        Ok(s) => serde_json::from_str(&s).map_err(|e| format!("mobile.json: {e}"))?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Mobile::default(),
        Err(e) => return Err(format!("mobile.json: {e}")),
    };
    if m.room.is_empty() || m.room_secret.is_empty() || m.host_key.is_empty() {
        m.room = random_id::<16>();
        m.room_secret = random_id::<32>();
        m.host_key = key_b64(&new_key());
        m.vapid_key = key_b64(&new_key());
    }
    Ok(m)
}

/// Load, change, save, with the file locked against the other process. Nothing is saved
/// when `f` fails, nor when nothing changed (the Mobile pane reads every 2 s, and the host
/// watches the file's stamp).
pub fn update<T>(f: impl FnOnce(&mut Mobile) -> Result<T, String>) -> Result<T, String> {
    use std::os::unix::fs::OpenOptionsExt;
    let path = file().with_file_name("mobile.lock");
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let lock = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(&path)
        .map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let mut m = read()?;
    let before = std::fs::read_to_string(file()).ok();
    let out = f(&mut m)?;
    let json = serde_json::to_string_pretty(&m).map_err(|e| e.to_string())?;
    if before.as_deref() != Some(json.as_str()) {
        save(&json)?;
    }
    Ok(out)
}

fn save(json: &str) -> Result<(), String> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let path = file();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!("tmp.{}", std::process::id()));
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(|e| e.to_string())?;
    f.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// Spends a pairing token: true once, and only before it expires. Expired ones are dropped.
pub fn take_token(m: &mut Mobile, value: &str, now: u64) -> bool {
    m.tokens.retain(|t| t.expires_at > now);
    let before = m.tokens.len();
    m.tokens.retain(|t| t.value != value);
    m.tokens.len() < before
}

/// What the QR holds. The secrets sit after `#`, so they never reach the relay's logs.
pub fn pair_url(relay: &str, room: &str, host_pub: &str, token: &str) -> String {
    format!(
        "{}/#p={room}.{host_pub}.{token}",
        relay.trim_end_matches('/')
    )
}

fn host_pub(host_key: &str) -> Result<String, String> {
    let der = STANDARD.decode(host_key).map_err(|e| e.to_string())?;
    let key = <SecretKey as p256::pkcs8::DecodePrivateKey>::from_pkcs8_der(&der)
        .map_err(|e| e.to_string())?;
    let point = key.public_key().to_sec1_bytes();
    Ok(URL_SAFE_NO_PAD.encode(point))
}

/// A relay is `https://host[:port]`, or `http://localhost` / `http://127.0.0.1` with a port.
pub fn clean_relay(url: &str) -> Result<String, String> {
    let url = url.trim().trim_end_matches('/');
    let rest = url.strip_prefix("https://").or_else(|| {
        let local = url.strip_prefix("http://")?;
        let ok = ["localhost:", "127.0.0.1:"].iter().any(|h| {
            local
                .strip_prefix(h)
                .is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        });
        ok.then_some(local)
    });
    match rest {
        Some(r) if !r.is_empty() && !r.contains(['/', ' ', '#', '?']) => Ok(url.to_string()),
        _ => Err("Use an https:// address".into()),
    }
}

fn qr_svg(text: &str) -> Result<String, String> {
    use qrcode::render::svg;
    let code = qrcode::QrCode::new(text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(code
        .render::<svg::Color>()
        .quiet_zone(true)
        .dark_color(svg::Color("#1a1a1a"))
        .light_color(svg::Color("#00000000"))
        .build())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceStatus {
    id: String,
    name: String,
    added_at: u64,
    last_seen: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileStatus {
    relay: Option<String>,
    awake: bool,
    devices: Vec<DeviceStatus>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pairing {
    url: String,
    svg: String,
    expires_at: u64,
}

#[tauri::command(async)]
pub fn mobile_status() -> Result<MobileStatus, String> {
    let m = update(|m| Ok(m.clone()))?;
    Ok(MobileStatus {
        relay: m.relay,
        awake: m.awake,
        devices: m
            .devices
            .into_iter()
            .map(|d| DeviceStatus {
                id: d.id,
                name: d.name,
                added_at: d.added_at,
                last_seen: d.last_seen,
            })
            .collect(),
    })
}

#[tauri::command(async)]
pub fn mobile_set_relay(url: String) -> Result<(), String> {
    update(|m| {
        m.relay = if url.trim().is_empty() {
            None
        } else {
            Some(clean_relay(&url)?)
        };
        Ok(())
    })
}

#[tauri::command(async)]
pub fn mobile_set_awake(on: bool) -> Result<(), String> {
    update(|m| {
        m.awake = on;
        Ok(())
    })
}

#[tauri::command]
pub fn mobile_pair() -> Result<Pairing, String> {
    update(|m| {
        let relay = m.relay.clone().ok_or("Set your relay first")?;
        let now = now_ms();
        m.tokens.retain(|t| t.expires_at > now);
        let token = Token {
            value: random_id::<16>(),
            expires_at: now + TOKEN_TTL_MS,
        };
        let url = pair_url(&relay, &m.room, &host_pub(&m.host_key)?, &token.value);
        let expires_at = token.expires_at;
        m.tokens.push(token);
        Ok(Pairing {
            svg: qr_svg(&url)?,
            url,
            expires_at,
        })
    })
}

/// The code was closed before a phone scanned it: it pairs nothing any more.
#[tauri::command]
pub fn mobile_cancel_pair(token: String) -> Result<(), String> {
    update(|m| {
        m.tokens.retain(|t| t.value != token);
        Ok(())
    })
}

#[tauri::command(async)]
pub fn mobile_remove(id: String) -> Result<(), String> {
    update(|m| {
        m.devices.retain(|d| d.id != id);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// Each test gets its own profile folder.
    fn home(name: &str) {
        let dir = std::env::temp_dir().join(format!("logit-mobile-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::env::set_var("LOGIT_HOME", dir);
    }

    use crate::remote::TEST_ENV as ENV;

    #[test]
    fn first_load_makes_keys_and_room() {
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        home("first");
        let a = load().unwrap();
        assert_eq!(URL_SAFE_NO_PAD.decode(&a.room).unwrap().len(), 16);
        assert_eq!(URL_SAFE_NO_PAD.decode(&a.room_secret).unwrap().len(), 32);
        assert!(!a.host_key.is_empty() && !a.vapid_key.is_empty());
        assert_eq!(host_pub(&a.host_key).unwrap().len(), 87); // 65 bytes
        let b = load().unwrap();
        assert_eq!(a.room, b.room);
        assert_eq!(a.host_key, b.host_key);
    }

    #[test]
    fn token_once_and_expires() {
        let mut m = Mobile::default();
        m.tokens.push(Token {
            value: "a".into(),
            expires_at: 1000 + TOKEN_TTL_MS,
        });
        m.tokens.push(Token {
            value: "b".into(),
            expires_at: 1000 + TOKEN_TTL_MS,
        });
        assert!(take_token(&mut m, "a", 1000));
        assert!(!take_token(&mut m, "a", 1000));
        assert!(!take_token(&mut m, "b", 1000 + TOKEN_TTL_MS));
        assert!(m.tokens.is_empty());
    }

    #[test]
    fn file_is_private() {
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        home("private");
        load().unwrap();
        let mode = std::fs::metadata(file()).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn pair_url_has_secret_in_fragment_only() {
        let url = pair_url("https://relay.example.com/", "ROOM", "PUB", "TOK");
        assert_eq!(url, "https://relay.example.com/#p=ROOM.PUB.TOK");
        let (before, after) = url.split_once('#').unwrap();
        assert!(!before.contains("TOK") && !before.contains("ROOM") && after.contains("TOK"));
    }

    #[test]
    fn relay_must_be_https_or_local() {
        assert_eq!(
            clean_relay(" https://r.example.com/ "),
            Ok("https://r.example.com".into())
        );
        assert!(clean_relay("http://localhost:8787").is_ok());
        assert!(clean_relay("http://127.0.0.1:8787").is_ok());
        assert!(clean_relay("http://localhost").is_err());
        assert!(clean_relay("http://r.example.com").is_err());
        assert!(clean_relay("https://r.example.com/path").is_err());
        assert!(clean_relay("r.example.com").is_err());
    }

    #[test]
    fn pairing_makes_a_qr() {
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        home("pair");
        assert_eq!(mobile_pair().err().as_deref(), Some("Set your relay first"));
        mobile_set_relay("https://r.example.com".into()).unwrap();
        let p = mobile_pair().unwrap();
        assert!(p.svg.contains("<svg") && p.url.starts_with("https://r.example.com/#p="));
        let mut m = load().unwrap();
        let token = p.url.rsplit('.').next().unwrap().to_string();
        assert!(take_token(&mut m, &token, now_ms()));
    }

    #[test]
    fn a_cancelled_code_pairs_nothing() {
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        home("cancel");
        mobile_set_relay("https://r.example.com".into()).unwrap();
        let p = mobile_pair().unwrap();
        let token = p.url.rsplit('.').next().unwrap().to_string();
        mobile_cancel_pair(token.clone()).unwrap();
        assert!(!take_token(&mut load().unwrap(), &token, now_ms()));
    }

    #[test]
    fn reading_does_not_rewrite_the_file() {
        use std::os::unix::fs::MetadataExt;
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        home("unchanged");
        load().unwrap();
        let inode = || std::fs::metadata(file()).unwrap().ino();
        let first = inode();
        mobile_status().unwrap();
        mobile_set_awake(false).unwrap();
        assert_eq!(inode(), first, "nothing changed: not saved again");
        mobile_set_awake(true).unwrap();
        assert_ne!(inode(), first, "a change is saved");
    }

    #[test]
    fn a_broken_file_is_never_overwritten() {
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        home("broken");
        std::fs::create_dir_all(data_dir()).unwrap();
        std::fs::write(file(), "{ not json").unwrap();
        assert!(load().is_err());
        assert!(mobile_set_awake(true).is_err());
        assert_eq!(std::fs::read_to_string(file()).unwrap(), "{ not json");
    }

    #[test]
    fn update_is_exclusive() {
        let _g = ENV.lock().unwrap_or_else(|e| e.into_inner());
        home("exclusive");
        load().unwrap();
        let work = |tag: &'static str| {
            std::thread::spawn(move || {
                for i in 0..50 {
                    update(|m| {
                        m.devices.push(Device {
                            id: format!("{tag}{i}"),
                            ..Device::default()
                        });
                        Ok(())
                    })
                    .unwrap();
                }
            })
        };
        let (a, b) = (work("a"), work("b"));
        a.join().unwrap();
        b.join().unwrap();
        assert_eq!(load().unwrap().devices.len(), 100);
    }
}
