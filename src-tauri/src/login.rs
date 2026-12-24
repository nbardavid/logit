//! Signing in to an assistant without a terminal. Claude Code's `claude auth login` and Codex's
//! own login each run their OAuth flow with a callback on a port of their own; logit only shows
//! the provider's sign-in page in a small window of its own ("Sign in to Claude") instead of
//! the user's browser, and closes it once the CLI says it is done. Closing it cancels.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::channel;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::accounts;
use crate::codex::Rpc;
use crate::store::data_dir;

const LABEL: &str = "sign-in";
/// How long the user may take on the provider's page.
const PATIENCE: Duration = Duration::from_secs(15 * 60);
const CANCELLED: &str = "Sign-in was cancelled.";

/// What the sign-in window may show: the web over https, and the CLI's own callback on this
/// Mac over http. Never the app itself (Tauri treats its origins as local).
fn allowed(url: &Url) -> bool {
    match url.scheme() {
        "https" | "about" => true,
        "http" => {
            matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
                && url.port() != Some(DEV_PORT)
        }
        _ => false,
    }
}

/// The dev server's port (`bun run web:dev`, `bun run dev`): the app, never a callback.
const DEV_PORT: u16 = 1420;

/// Opens the sign-in window on `url`; the flag turns true once the user closed it.
fn open_window(app: &AppHandle, title: &str, url: &str) -> Result<Arc<AtomicBool>, String> {
    close_window(app);
    let url: Url = url
        .parse()
        .map_err(|_| format!("Bad sign-in address: {url}"))?;
    if !allowed(&url) {
        return Err(format!("Bad sign-in address: {url}"));
    }
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title(title)
        .inner_size(480.0, 700.0)
        .min_inner_size(380.0, 520.0)
        .center()
        .focused(true)
        .user_agent(&crate::browser::user_agent())
        .on_navigation(allowed)
        .build()
        .map_err(|e| format!("Could not open the sign-in window: {e}"))?;
    let closed = Arc::new(AtomicBool::new(false));
    let flag = closed.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            flag.store(true, Ordering::Relaxed);
        }
    });
    Ok(closed)
}

fn close_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

/// Runs `claude auth login` as account `dir` (None: the default one), its page in the window.
pub fn claude_login(app: &AppHandle, dir: Option<&Path>) -> Result<(), String> {
    let folder = data_dir().join("sign-in");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    // Claude Code opens `$BROWSER <url>`: this one only writes the address down for us.
    let browser = folder.join("browser.sh");
    std::fs::write(
        &browser,
        "#!/bin/sh\nprintf '%s' \"$1\" > \"$LOGIT_SIGN_IN_URL\"\n",
    )
    .map_err(|e| e.to_string())?;
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&browser, std::fs::Permissions::from_mode(0o700));
    }
    let url_file: PathBuf = folder.join(format!("url-{}", std::process::id()));
    let _ = std::fs::remove_file(&url_file);
    let mut child = accounts::claude_command(dir, &["auth", "login", "--claudeai"])
        .env("BROWSER", &browser)
        .env("LOGIT_SIGN_IN_URL", &url_file)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("claude: {e}. Is Claude Code installed?"))?;
    let started = Instant::now();
    let mut closed: Option<Arc<AtomicBool>> = None;
    let result = loop {
        std::thread::sleep(Duration::from_millis(150));
        if let Ok(Some(status)) = child.try_wait() {
            break if status.success() {
                Ok(())
            } else {
                Err(stderr_of(&mut child).unwrap_or_else(|| "Sign-in did not finish.".into()))
            };
        }
        if closed.is_none() {
            if let Some(url) = std::fs::read_to_string(&url_file)
                .ok()
                .filter(|u| !u.is_empty())
            {
                match open_window(app, "Sign in to Claude", url.trim()) {
                    Ok(flag) => closed = Some(flag),
                    Err(e) => break Err(e),
                }
            } else if started.elapsed() > Duration::from_secs(30) {
                break Err("Claude Code did not start its sign-in.".into());
            }
        }
        if closed.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)) {
            break Err(CANCELLED.into());
        }
        if started.elapsed() > PATIENCE {
            break Err("Sign-in took too long.".into());
        }
    };
    let _ = child.kill();
    let _ = child.wait();
    let _ = std::fs::remove_file(&url_file);
    close_window(app);
    result
}

fn stderr_of(child: &mut std::process::Child) -> Option<String> {
    use std::io::Read;
    let mut text = String::new();
    child.stderr.take()?.read_to_string(&mut text).ok()?;
    let text = text.trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// Signs Codex in with ChatGPT through its app server, the page in the window.
fn codex_login(app: &AppHandle) -> Result<(), String> {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let (tx, rx) = channel::<Value>();
    let rpc = Rpc::start(&home, move |m| {
        if m["method"] == "account/login/completed" {
            let _ = tx.send(m["params"].clone());
        }
    })?;
    let started = rpc.call("account/login/start", json!({ "type": "chatgpt" }))?;
    let (Some(url), Some(login)) = (started["authUrl"].as_str(), started["loginId"].as_str())
    else {
        return Err("Codex did not start its sign-in.".into());
    };
    let closed = open_window(app, "Sign in to Codex", url)?;
    let began = Instant::now();
    let result = loop {
        if let Ok(done) = rx.recv_timeout(Duration::from_millis(150)) {
            break if done["success"] == true {
                Ok(())
            } else {
                Err(done["error"]
                    .as_str()
                    .unwrap_or("Sign-in did not finish.")
                    .to_string())
            };
        }
        if closed.load(Ordering::Relaxed) {
            let _ = rpc.call("account/login/cancel", json!({ "loginId": login }));
            break Err(CANCELLED.into());
        }
        if began.elapsed() > PATIENCE {
            break Err("Sign-in took too long.".into());
        }
    };
    close_window(app);
    result
}

/// Signs an assistant in, in logit's window: `claude` (as `account`, the default one when
/// none) or `codex`. Returns once the user signed in, or with why not.
#[tauri::command(async)]
pub fn assistant_sign_in(
    app: AppHandle,
    provider: String,
    account: Option<String>,
) -> Result<(), String> {
    match provider.as_str() {
        "codex" => codex_login(&app),
        _ => {
            let dir = account.as_deref().and_then(accounts::config_dir);
            claude_login(&app, dir.as_deref())
        }
    }
}

/// Who Codex is signed in as: `{ signedIn, email, plan }`. An error when Codex is missing.
#[tauri::command(async)]
pub fn codex_account() -> Result<Value, String> {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let rpc = Rpc::start(&home, |_| {})?;
    let read = rpc.call("account/read", json!({ "refreshToken": false }))?;
    Ok(account_of(&read))
}

fn account_of(read: &Value) -> Value {
    let account = &read["account"];
    let signed_in = account.is_object() || read["requiresOpenaiAuth"] == false;
    json!({
        "signedIn": signed_in,
        "email": account["email"].as_str().unwrap_or_default(),
        "plan": account["planType"].as_str().unwrap_or_default(),
    })
}

#[tauri::command(async)]
pub fn codex_sign_out() -> Result<(), String> {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let rpc = Rpc::start(&home, |_| {})?;
    rpc.call("account/logout", Value::Null).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_shows_the_web_and_local_callbacks_only() {
        let ok = |u: &str| allowed(&u.parse().unwrap());
        assert!(ok("https://claude.ai/oauth/authorize?x=1"));
        assert!(ok("http://localhost:50104/callback?code=1"));
        assert!(ok("http://127.0.0.1:1455/auth/callback"));
        assert!(!ok("http://localhost:1420/"));
        assert!(!ok("http://example.com/"));
        assert!(!ok("tauri://localhost/"));
        assert!(!ok("file:///etc/passwd"));
    }

    #[test]
    fn codex_account_reads_signed_in_or_not() {
        let signed = account_of(&json!({
            "account": { "type": "chatgpt", "email": "a@b.c", "planType": "plus" },
            "requiresOpenaiAuth": true,
        }));
        assert_eq!(signed["signedIn"], true);
        assert_eq!(signed["email"], "a@b.c");
        let out = account_of(&json!({ "account": null, "requiresOpenaiAuth": true }));
        assert_eq!(out["signedIn"], false);
    }
}
