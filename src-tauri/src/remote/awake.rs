//! Keeps the Mac awake on AC power while a phone is paired and the user asked for it:
//! `caffeinate -s -w <host pid>` runs for as long as that holds, and ends with the host.

use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;

use super::devices;

const CHECK_EVERY: Duration = Duration::from_secs(2);

static HELD: Mutex<Option<Child>> = Mutex::new(None);

/// Whether the Mac should be kept awake now.
pub fn wanted(paired: bool, awake: bool) -> bool {
    paired && awake
}

/// Starts or ends the hold; at most one `caffeinate` ever runs.
pub fn hold(on: bool) {
    hold_with(on, || {
        Command::new("caffeinate")
            .args(["-s", "-w", &std::process::id().to_string()])
            .spawn()
            .ok()
    });
}

fn hold_with(on: bool, spawn: impl FnOnce() -> Option<Child>) {
    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    // One that ended by itself is no longer held.
    if held
        .as_mut()
        .is_some_and(|c| c.try_wait().ok().flatten().is_some())
    {
        *held = None;
    }
    match (on, held.is_some()) {
        (true, false) => *held = spawn(),
        (false, true) => {
            if let Some(mut c) = held.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        _ => {}
    }
}

/// Follows `mobile.json`, once per process. Not in tests.
pub fn start() {
    if cfg!(test) || !cfg!(target_os = "macos") {
        return;
    }
    std::thread::spawn(|| loop {
        let m = super::current();
        let paired = m
            .as_ref()
            .is_some_and(|m| super::has_phones(m, devices::now_ms()));
        hold(wanted(paired, m.is_some_and(|m| m.awake)));
        std::thread::sleep(CHECK_EVERY);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn running() -> bool {
        HELD.lock()
            .unwrap()
            .as_mut()
            .is_some_and(|c| c.try_wait().unwrap().is_none())
    }

    #[test]
    fn awake_only_when_paired_and_on() {
        assert!(wanted(true, true));
        assert!(!wanted(true, false) && !wanted(false, true) && !wanted(false, false));
        let sleeper = || Command::new("sleep").arg("30").spawn().ok();
        hold_with(true, sleeper);
        assert!(running());
        let pid = HELD.lock().unwrap().as_ref().unwrap().id();
        hold_with(true, sleeper);
        assert_eq!(
            HELD.lock().unwrap().as_ref().unwrap().id(),
            pid,
            "never two"
        );
        hold_with(false, sleeper);
        assert!(HELD.lock().unwrap().is_none());
    }
}
