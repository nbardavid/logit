//! logit mobile: the host's encrypted line to the user's phones, through the user's own relay.

pub mod awake;
pub mod calls;
pub mod crypto;
pub mod devices;
pub mod link;
mod phone;
mod pictures;
pub mod push;
mod tail;

use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use devices::Mobile;

pub use link::start;

/// What `mobile.json` held when its modification time and size were last seen.
struct Seen {
    path: std::path::PathBuf,
    stamp: Option<(SystemTime, u64)>,
    mobile: Option<Arc<Mobile>>,
}

static SEEN: Mutex<Option<Seen>> = Mutex::new(None);

/// `mobile.json` as it is on disk, read again only when it changed. None when there is no
/// such file or it cannot be read: nothing is created here (the app makes it on first use).
pub(crate) fn current() -> Option<Arc<Mobile>> {
    let path = devices::file();
    let stamp = std::fs::metadata(&path)
        .ok()
        .and_then(|m| Some((m.modified().ok()?, m.len())));
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(s) = seen.as_ref().filter(|s| s.path == path && s.stamp == stamp) {
        return s.mobile.clone();
    }
    // Saves are an atomic rename: a plain read never sees half a file.
    let mobile = stamp
        .and_then(|_| std::fs::read_to_string(&path).ok())
        .and_then(|raw| serde_json::from_str::<Mobile>(&raw).ok())
        .map(Arc::new);
    *seen = Some(Seen {
        path,
        stamp,
        mobile: mobile.clone(),
    });
    mobile
}

/// A phone is paired, or a pairing code waits to be scanned.
pub(crate) fn has_phones(m: &Mobile, now: u64) -> bool {
    !m.devices.is_empty() || m.tokens.iter().any(|t| t.expires_at > now)
}

/// Whether a phone may reach this host: then the host stays up with no window open.
pub fn paired() -> bool {
    current().is_some_and(|m| has_phones(&m, devices::now_ms()))
}

/// LOGIT_HOME is process-wide: the tests that set it take turns.
#[cfg(test)]
pub(crate) static TEST_ENV: Mutex<()> = Mutex::new(());

/// A fresh profile folder for one test; hold `TEST_ENV` around it.
#[cfg(test)]
pub(crate) fn test_home(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("logit-remote-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::env::set_var("LOGIT_HOME", &dir);
    dir
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paired_follows_the_file() {
        let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        test_home("paired");
        assert!(!paired(), "no file, no phone");
        devices::load().unwrap();
        assert!(!paired(), "keys only");
        devices::update(|m| {
            m.devices.push(devices::Device {
                id: "a".into(),
                ..Default::default()
            });
            Ok(())
        })
        .unwrap();
        assert!(paired());
        devices::update(|m| {
            m.devices.clear();
            m.tokens.push(devices::Token {
                value: "t".into(),
                expires_at: 1,
            });
            Ok(())
        })
        .unwrap();
        assert!(!paired(), "an expired token does not count");
    }
}
