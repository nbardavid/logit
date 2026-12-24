//! Pages of this Mac's servers, in real Chromium: the user's own installed Chrome, started
//! without a window and with a profile of logit's, driven over a pipe (no port is opened). It
//! sends the page's picture as it changes, the panel draws it and sends back the pointer and
//! the keys. One profile for every workspace, kept on disk: signed in once, signed in
//! everywhere, session cookies included.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::FromRawFd;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State, Url};

use crate::browser::{self, Bounds, Size};
use crate::film::{self, Film};

const APPS: [&str; 4] = [
    "Google Chrome.app/Contents/MacOS/Google Chrome",
    "Chromium.app/Contents/MacOS/Chromium",
    "Brave Browser.app/Contents/MacOS/Brave Browser",
    "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
];
/// Pages kept alive at once; past that, the one used longest ago is closed.
const MAX_LIVE: usize = 6;
/// Off screen this long, a page is frozen: nothing runs in it until it is wanted again.
const FREEZE: Duration = Duration::from_secs(30);
/// Then it is closed, and its memory given back; it opens again where it was.
const PUT_AWAY: Duration = Duration::from_secs(10 * 60);
/// Pages are drawn for a Retina screen, whatever the screen.
const DENSITY: f64 = 2.0;
const ANSWER: Duration = Duration::from_secs(10);
/// What a page may tell the panel (page/hints.js).
const HINT: &str = "logitHint";

/// The Chromium this Mac has, if any.
pub fn binary() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Applications"));
    let folders = [Some(PathBuf::from("/Applications")), home];
    APPS.iter()
        .flat_map(|app| folders.iter().flatten().map(move |f| f.join(app)))
        .find(|p| p.is_file())
}

/// Whether `url` opens in Chrome: this Mac's servers. The rest of the web stays in WebKit,
/// where the user is signed in to claude.ai.
pub fn serves(url: &str) -> bool {
    url.parse::<Url>().is_ok_and(|u| crate::drive::is_local(&u)) && binary().is_some()
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// A running Chrome, at the end of its pipe.
struct Wire {
    input: Mutex<File>,
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>,
    gone: AtomicBool,
    /// Chrome's user agent, without the word that says it has no window.
    agent: Mutex<String>,
}

impl Wire {
    fn start(program: &Path, profile: &Path) -> Result<(Arc<Wire>, File, Child), String> {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(profile)
            .map_err(|e| e.to_string())?;
        let (theirs_in, ours_in) = pipe()?;
        let (ours_out, theirs_out) = pipe()?;
        let mut command = Command::new(program);
        command
            .args([
                "--headless=new",
                "--remote-debugging-pipe",
                "--no-first-run",
                "--no-default-browser-check",
                // Its own cookie key: no Keychain question in the middle of the work.
                "--use-mock-keychain",
                // What keeps session cookies from one run to the next.
                "--restore-last-session",
                "--hide-crash-restore-bubble",
                "--disable-background-timer-throttling",
                "--disable-backgrounding-occluded-windows",
                "--disable-renderer-backgrounding",
            ])
            .arg(format!("--force-device-scale-factor={DENSITY}"))
            .arg(format!("--user-data-dir={}", profile.display()))
            .arg("about:blank")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        // SAFETY: only async-signal-safe calls between fork and exec. The two ends are first
        // moved clear of 3 and 4, where Chrome reads and writes.
        unsafe {
            command.pre_exec(move || {
                let read = libc::fcntl(theirs_in, libc::F_DUPFD_CLOEXEC, 10);
                let write = libc::fcntl(theirs_out, libc::F_DUPFD_CLOEXEC, 10);
                if read < 0 || write < 0 || libc::dup2(read, 3) < 0 || libc::dup2(write, 4) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = command.spawn();
        // SAFETY: the four ends were just made here, each closed or owned once.
        let (input, output) = unsafe {
            libc::close(theirs_in);
            libc::close(theirs_out);
            (File::from_raw_fd(ours_in), File::from_raw_fd(ours_out))
        };
        let child = child.map_err(|e| format!("Chrome did not start: {e}"))?;
        let wire = Arc::new(Wire {
            input: Mutex::new(input),
            next: AtomicU64::new(1),
            waiting: Mutex::default(),
            gone: AtomicBool::new(false),
            agent: Mutex::default(),
        });
        Ok((wire, output, child))
    }

    fn write(&self, id: u64, session: &str, method: &str, params: Value) -> Result<(), String> {
        let mut message = json!({ "id": id, "method": method, "params": params });
        if !session.is_empty() {
            message["sessionId"] = json!(session);
        }
        let mut bytes = message.to_string().into_bytes();
        bytes.push(0);
        lock(&self.input)
            .write_all(&bytes)
            .map_err(|_| "Chrome closed".to_string())
    }

    /// Says something without waiting for its answer.
    fn post(&self, session: &str, method: &str, params: Value) {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let _ = self.write(id, session, method, params);
    }

    /// Never from the thread that reads the answers.
    fn call(&self, session: &str, method: &str, params: Value) -> Result<Value, String> {
        self.call_for(ANSWER, session, method, params)
    }

    fn call_for(
        &self,
        longest: Duration,
        session: &str,
        method: &str,
        params: Value,
    ) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        lock(&self.waiting).insert(id, tx);
        let answer = self.write(id, session, method, params).and_then(|()| {
            match self.gone.load(Ordering::SeqCst) {
                true => Err("Chrome closed".into()),
                false => rx
                    .recv_timeout(longest)
                    .unwrap_or_else(|_| Err("Chrome did not answer".into())),
            }
        });
        lock(&self.waiting).remove(&id);
        answer
    }

    /// Reads what Chrome says until it ends, its events through `event`.
    fn listen(&self, mut output: File, event: impl Fn(&str, &str, &Value)) {
        let mut buffer: Vec<u8> = vec![];
        let mut chunk = vec![0; 1 << 18];
        loop {
            let read = match output.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            // What was there has no end in it: only the new bytes are searched.
            let mut from = buffer.len();
            buffer.extend_from_slice(&chunk[..read]);
            let mut start = 0;
            while let Some(at) = buffer[from..].iter().position(|b| *b == 0) {
                let end = from + at;
                if let Ok(message) = serde_json::from_slice::<Value>(&buffer[start..end]) {
                    self.hear(message, &event);
                }
                start = end + 1;
                from = start;
            }
            buffer.drain(..start);
        }
        self.gone.store(true, Ordering::SeqCst);
        // Whoever waits is told at once.
        lock(&self.waiting).clear();
    }

    fn hear(&self, mut message: Value, event: &impl Fn(&str, &str, &Value)) {
        if let Some(id) = message["id"].as_u64() {
            if let Some(tx) = lock(&self.waiting).remove(&id) {
                let _ = tx.send(match message["error"]["message"].as_str() {
                    Some(error) => Err(error.to_string()),
                    None => Ok(message["result"].take()),
                });
            }
            return;
        }
        let method = message["method"].as_str().unwrap_or_default();
        let session = message["sessionId"].as_str().unwrap_or_default();
        event(method, session, &message["params"]);
    }
}

/// A pipe, `(read, write)`, that no other process started meanwhile inherits.
fn pipe() -> Result<(i32, i32), String> {
    let mut ends = [0; 2];
    // SAFETY: `ends` is what pipe() fills.
    unsafe {
        if libc::pipe(ends.as_mut_ptr()) != 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        for end in ends {
            libc::fcntl(end, libc::F_SETFD, libc::FD_CLOEXEC);
        }
    }
    Ok((ends[0], ends[1]))
}

/// The panel's room for a page, and how dense its screen is.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub struct Space {
    pub width: f64,
    pub height: f64,
    pub scale: f64,
}

impl Space {
    fn bounds(self) -> Bounds {
        Bounds {
            x: 0.0,
            y: 0.0,
            width: self.width.max(50.0),
            height: self.height.max(50.0),
        }
    }
}

/// One Chrome tab, attached.
#[derive(Clone, Debug, PartialEq)]
struct View {
    target: String,
    session: String,
}

struct Tab {
    /// The page, then the windows it opened over itself (a sign-in): the last one shows.
    views: Vec<View>,
    size: Size,
    space: Option<Space>,
    /// Where its picture goes while it is on screen.
    frames: Option<Channel<InvokeResponseBody>>,
    /// Agents at work in it now.
    working: u32,
    used: u64,
    /// Last wanted: on screen, or asked something.
    awake: Instant,
    frozen: bool,
    /// Where it is now.
    url: String,
    /// The user typed in it since it came there: closed, that would be lost.
    typed: bool,
}

/// What a page off screen is due.
#[derive(Debug, PartialEq)]
enum Due {
    Freeze,
    PutAway,
}

impl Tab {
    /// Nothing for a page on screen, one an agent works in, or one with a window over it (a
    /// sign-in under way).
    fn due(&self, now: Instant) -> Option<Due> {
        if self.frames.is_some() || self.working > 0 || self.views.len() > 1 {
            return None;
        }
        let idle = now.saturating_duration_since(self.awake);
        if idle >= PUT_AWAY && !self.typed {
            return Some(Due::PutAway);
        }
        (idle >= FREEZE && !self.frozen).then_some(Due::Freeze)
    }

    fn top(&self) -> Option<View> {
        self.views.last().cloned()
    }

    /// The page's own size, where it goes in the panel, and its zoom.
    fn laid(&self) -> ((f64, f64), Bounds, f64) {
        let space = self.space.map_or(Size::Desktop.aside(), Space::bounds);
        let (at, zoom) = self.size.laid(space);
        let page = self.size.screen().unwrap_or((space.width, space.height));
        (page, at, zoom)
    }
}

struct Filming {
    session: String,
    film: Arc<Film>,
}

#[derive(Default)]
pub struct Chrome {
    app: Option<AppHandle>,
    wire: Mutex<Option<Arc<Wire>>>,
    tabs: Mutex<HashMap<String, Tab>>,
    /// The size each page was given, kept if it is closed for room and opened again.
    sizes: Mutex<HashMap<String, Size>>,
    /// Where each page closed for room or for rest was, to open it there again.
    places: Mutex<HashMap<String, String>>,
    /// The films under way, each with a session of its own on its page.
    films: Mutex<HashMap<String, Filming>>,
    clock: AtomicU64,
    /// One page made, or Chrome sent away, at a time.
    making: Mutex<()>,
    /// The app is closing: nothing starts Chrome again.
    leaving: AtomicBool,
    /// What the window was told.
    #[cfg(test)]
    told: Mutex<Vec<(String, Value)>>,
}

/// What the panel sends: the user's hand and keys in the page.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Input {
    #[serde(rename_all = "camelCase")]
    Mouse {
        /// mousePressed, mouseReleased, mouseMoved or mouseWheel.
        event: String,
        x: f64,
        y: f64,
        button: String,
        buttons: u32,
        clicks: u32,
        modifiers: u32,
        #[serde(default)]
        dx: f64,
        #[serde(default)]
        dy: f64,
    },
    #[serde(rename_all = "camelCase")]
    Key {
        down: bool,
        key: String,
        code: String,
        key_code: u32,
        /// What it types, if anything.
        text: String,
        modifiers: u32,
        repeat: bool,
        /// The editing it does on a Mac ("moveWordLeft"), which Chrome takes from the caller.
        #[serde(default)]
        command: String,
    },
    /// Words written at once: a paste, an accent, another script.
    Text { text: String },
    /// The selection to the clipboard, out of the page too when `cut`.
    Copy { cut: bool },
    /// An option of the native list the page showed.
    Pick { index: u32 },
    /// The user points at an element for the agent (`page/grab.js`): the page is told nothing.
    Grab { event: Pointing, x: f64, y: f64 },
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Pointing {
    Over,
    Take,
    Off,
}

/// `page/grab.js` with what it stands on, for this Mac's pages only: `watch.js`, run before it,
/// leaves its mark on no other.
fn grab_script() -> String {
    let (find, source, grab) = (
        include_str!("page/find.js"),
        include_str!("page/source.js"),
        include_str!("page/grab.js"),
    );
    format!("(() => {{\nif (window !== top || !window[Symbol.for('logit')] || !window.logitHint) return\n{find}\n{source}\n{grab}\n}})()")
}

impl Chrome {
    pub fn new(app: AppHandle) -> Arc<Chrome> {
        Arc::new(Chrome {
            app: Some(app),
            ..Chrome::default()
        })
    }

    fn emit(&self, event: &str, payload: Value) {
        #[cfg(test)]
        lock(&self.told).push((event.to_string(), payload.clone()));
        if let Some(app) = &self.app {
            let _ = app.emit_to("main", event, payload);
        }
    }

    /// The running Chrome, started if it is not.
    fn wire(self: &Arc<Self>, profile: &Path) -> Result<Arc<Wire>, String> {
        let mut running = lock(&self.wire);
        if let Some(wire) = running.as_ref().filter(|w| !w.gone.load(Ordering::SeqCst)) {
            return Ok(wire.clone());
        }
        if self.leaving.load(Ordering::SeqCst) {
            return Err("logit is closing".into());
        }
        // Those of a Chrome that just left.
        lock(&self.tabs).clear();
        let program = binary().ok_or("no Chrome on this Mac")?;
        let (wire, output, mut child) = Wire::start(&program, profile)?;
        let (chrome, reader) = (self.clone(), wire.clone());
        std::thread::spawn(move || {
            reader.listen(output, |method, session, params| {
                chrome.heard(&reader, method, session, params);
            });
            let _ = child.wait();
            chrome.ended(&reader);
        });
        let version =
            wire.call_for(Duration::from_secs(20), "", "Browser.getVersion", json!({}))?;
        *lock(&wire.agent) = version["userAgent"]
            .as_str()
            .unwrap_or_default()
            .replace("HeadlessChrome", "Chrome");
        // The last run's pages came back with its cookies: only the cookies are wanted. One
        // blank page stays, or Chrome would leave with its last one.
        wire.call("", "Target.createTarget", json!({ "url": "about:blank" }))
            .map(|kept| {
                let all = wire.call("", "Target.getTargets", json!({}));
                let all = all.unwrap_or_default();
                for t in all["targetInfos"].as_array().into_iter().flatten() {
                    if t["type"] == "page" && t["targetId"] != kept["targetId"] {
                        wire.post(
                            "",
                            "Target.closeTarget",
                            json!({ "targetId": t["targetId"] }),
                        );
                    }
                }
            })?;
        wire.call("", "Target.setDiscoverTargets", json!({ "discover": true }))?;
        if let Some(home) = std::env::var_os("HOME") {
            let folder = PathBuf::from(home).join("Downloads");
            wire.post(
                "",
                "Browser.setDownloadBehavior",
                json!({ "behavior": "allow", "downloadPath": folder }),
            );
        }
        *running = Some(wire.clone());
        let (chrome, on) = (Arc::downgrade(self), wire.clone());
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(10));
            let Some(chrome) = chrome.upgrade() else {
                return;
            };
            if on.gone.load(Ordering::SeqCst) {
                return;
            }
            chrome.tidy(Instant::now());
        });
        Ok(wire)
    }

    fn running(&self) -> Option<Arc<Wire>> {
        lock(&self.wire).clone()
    }

    /// Chrome left (an update of it, a crash): what is on screen asks for its page again.
    fn ended(&self, wire: &Arc<Wire>) {
        {
            let mut running = lock(&self.wire);
            if !running.as_ref().is_some_and(|w| Arc::ptr_eq(w, wire)) {
                return;
            }
            *running = None;
            lock(&self.tabs).clear();
            lock(&self.films).clear();
        }
        self.emit("browser-gone", json!({}));
    }

    pub fn has(&self, label: &str) -> bool {
        lock(&self.tabs).contains_key(label)
    }

    /// The page's session, awake to answer.
    fn top(&self, label: &str) -> Option<(Arc<Wire>, String)> {
        let wire = self.running()?;
        let mut tabs = lock(&self.tabs);
        let tab = tabs.get_mut(label)?;
        Self::wake(&wire, tab);
        Some((wire, tab.top()?.session))
    }

    fn wake(wire: &Wire, tab: &mut Tab) {
        tab.awake = Instant::now();
        if std::mem::take(&mut tab.frozen) {
            Self::live(wire, tab, true);
        }
    }

    /// The page running, or frozen. Chrome never freezes one it believes focused.
    fn live(wire: &Wire, tab: &Tab, on: bool) {
        let Some(view) = tab.top() else { return };
        let focus = json!({ "enabled": on });
        let state = json!({ "state": if on { "active" } else { "frozen" } });
        let mut asked = [
            ("Emulation.setFocusEmulationEnabled", focus),
            ("Page.setWebLifecycleState", state),
        ];
        if on {
            asked.reverse();
        }
        for (method, params) in asked {
            wire.post(&view.session, method, params);
        }
    }

    /// Freezes the pages nobody looked at for a while, then closes them.
    fn tidy(self: &Arc<Self>, now: Instant) {
        // Not while one is being opened.
        let _one = lock(&self.making);
        let Some(wire) = self.running() else { return };
        let mut away = vec![];
        for (label, tab) in lock(&self.tabs).iter_mut() {
            match tab.due(now) {
                Some(Due::Freeze) => {
                    tab.frozen = true;
                    Self::live(&wire, tab, false);
                }
                Some(Due::PutAway) => away.push(label.clone()),
                None => {}
            }
        }
        for label in away {
            self.put_away(&label);
        }
    }

    /// Closes a page the user still has, keeping where it was.
    fn put_away(self: &Arc<Self>, label: &str) {
        let at = lock(&self.tabs).get(label).map(|t| t.url.clone());
        self.close(label);
        if let Some(url) = at {
            lock(&self.places).insert(label.to_string(), url);
        }
    }

    /// The tab whose page, or window over it, `is` finds.
    fn label_of(&self, is: impl Fn(&View) -> bool) -> Option<String> {
        lock(&self.tabs)
            .iter()
            .find(|(_, t)| t.views.iter().any(&is))
            .map(|(l, _)| l.clone())
    }

    /// Attached to `target`, and made ready for the panel and the agents.
    fn attach(wire: &Wire, target: &str) -> Result<View, String> {
        let attached = wire.call(
            "",
            "Target.attachToTarget",
            json!({ "targetId": target, "flatten": true }),
        )?;
        let session = attached["sessionId"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let s = &session;
        wire.post(s, "Runtime.addBinding", json!({ "name": HINT }));
        for script in [
            include_str!("page/watch.js"),
            include_str!("page/hints.js"),
            &grab_script(),
        ] {
            let source = json!({ "source": script, "runImmediately": true });
            wire.post(s, "Page.addScriptToEvaluateOnNewDocument", source);
        }
        let agent = lock(&wire.agent).clone();
        wire.post(
            s,
            "Emulation.setUserAgentOverride",
            json!({ "userAgent": agent }),
        );
        wire.post(
            s,
            "Emulation.setFocusEmulationEnabled",
            json!({ "enabled": true }),
        );
        wire.post(
            s,
            "Page.setInterceptFileChooserDialog",
            json!({ "enabled": true }),
        );
        wire.post(s, "Runtime.enable", json!({}));
        wire.call(s, "Page.enable", json!({}))?;
        Ok(View {
            target: target.to_string(),
            session,
        })
    }

    /// Page `label`, made on `url` if it is not there. True when it was made.
    pub fn open(self: &Arc<Self>, profile: &Path, label: &str, url: &str) -> Result<bool, String> {
        let _one = lock(&self.making);
        let now = self.clock.fetch_add(1, Ordering::Relaxed);
        let wire = self.wire(profile)?;
        if let Some(tab) = lock(&self.tabs).get_mut(label) {
            tab.used = now;
            Self::wake(&wire, tab);
            return Ok(false);
        }
        let place = lock(&self.places).get(label).cloned();
        let url = place.as_deref().unwrap_or(url);
        let made = wire.call("", "Target.createTarget", json!({ "url": "about:blank" }))?;
        let target = made["targetId"].as_str().unwrap_or_default();
        let view = Self::attach(&wire, target)?;
        let session = view.session.clone();
        let tab = Tab {
            views: vec![view],
            size: lock(&self.sizes)
                .get(label)
                .copied()
                .unwrap_or(Size::Desktop),
            space: None,
            frames: None,
            working: 0,
            used: now,
            awake: Instant::now(),
            frozen: false,
            url: url.to_string(),
            typed: false,
        };
        lock(&self.tabs).insert(label.to_string(), tab);
        self.draw(label);
        wire.post(&session, "Page.navigate", json!({ "url": url }));
        lock(&self.places).remove(label);
        let over = spare(&lock(&self.tabs), label);
        for old in over {
            self.put_away(&old);
        }
        Ok(true)
    }

    /// Lays page `label` out at its size and, while it is on screen, has its picture sent.
    fn draw(&self, label: &str) {
        let Some(wire) = self.running() else { return };
        let (view, (page, at, zoom), scale, size) = {
            let tabs = lock(&self.tabs);
            let Some(tab) = tabs.get(label) else { return };
            let Some(view) = tab.top() else { return };
            let scale = tab.space.filter(|_| tab.frames.is_some()).map(|s| s.scale);
            (view, tab.laid(), scale, tab.size)
        };
        let s = &view.session;
        wire.post(s, "Page.stopScreencast", json!({}));
        let metrics = json!({
            "width": page.0.round(), "height": page.1.round(),
            "deviceScaleFactor": DENSITY, "mobile": size.is_mobile(),
        });
        wire.post(s, "Emulation.setDeviceMetricsOverride", metrics);
        let Some(scale) = scale else { return };
        let sharp = zoom * scale.clamp(1.0, DENSITY);
        let cast = json!({
            "format": "jpeg", "quality": 90,
            "maxWidth": (page.0 * sharp).ceil(), "maxHeight": (page.1 * sharp).ceil(),
        });
        wire.post(s, "Page.startScreencast", cast);
        let id = browser::id_of(label);
        self.emit(
            "browser-laid",
            json!({ "id": id, "x": at.x, "y": at.y, "width": at.width, "height": at.height, "zoom": zoom }),
        );
        self.emit("browser-size", json!({ "id": id, "size": size }));
    }

    /// On screen in `space`, its picture through `frames`; every other page off it.
    fn show(&self, label: &str, space: Space, frames: Channel<InvokeResponseBody>) {
        self.hide_but(Some(label));
        if let Some(tab) = lock(&self.tabs).get_mut(label) {
            tab.space = Some(space);
            tab.frames = Some(frames);
        }
        self.draw(label);
    }

    fn hide_but(&self, label: Option<&str>) {
        let hidden: Vec<String> = lock(&self.tabs)
            .iter_mut()
            .filter(|(l, t)| Some(l.as_str()) != label && t.frames.is_some())
            .filter_map(|(_, t)| {
                t.frames = None;
                t.awake = Instant::now();
                t.top().map(|v| v.session)
            })
            .collect();
        if let Some(wire) = self.running() {
            for session in hidden {
                wire.post(&session, "Page.stopScreencast", json!({}));
            }
        }
    }

    pub fn resize(&self, label: &str, size: Size) {
        lock(&self.sizes).insert(label.to_string(), size);
        if let Some(tab) = lock(&self.tabs).get_mut(label) {
            tab.size = size;
        }
        self.draw(label);
    }

    pub fn zoom(&self, label: &str) -> f64 {
        let tabs = lock(&self.tabs);
        let seen = tabs.get(label).filter(|t| t.space.is_some());
        seen.map_or(1.0, |t| t.laid().2)
    }

    pub fn work(&self, label: &str, on: bool) {
        if let Some(tab) = lock(&self.tabs).get_mut(label) {
            tab.awake = Instant::now();
            tab.working = if on {
                tab.working + 1
            } else {
                tab.working.saturating_sub(1)
            };
        }
    }

    /// `js`'s value in the page; None when it could not answer.
    pub fn eval(&self, label: &str, js: &str) -> Option<Value> {
        let (wire, session) = self.top(label)?;
        let asked = json!({ "expression": js, "returnByValue": true, "userGesture": true });
        let longest = Duration::from_secs(5);
        let mut answer = wire
            .call_for(longest, &session, "Runtime.evaluate", asked)
            .ok()?;
        if answer.get("exceptionDetails").is_some() {
            return None;
        }
        Some(answer["result"]["value"].take()).filter(|v| !v.is_null())
    }

    pub fn navigate(&self, label: &str, url: &Url) -> Result<(), String> {
        let (wire, session) = self.top(label).ok_or("the page is closed")?;
        wire.post(&session, "Page.navigate", json!({ "url": url.as_str() }));
        Ok(())
    }

    pub fn reload(&self, label: &str) {
        if let Some((wire, session)) = self.top(label) {
            wire.post(&session, "Page.reload", json!({}));
        }
    }

    /// Back or forward; back from a window the page opened closes it.
    pub fn step(&self, label: &str, by: i32) {
        let Some((wire, session)) = self.top(label) else {
            return;
        };
        let over = {
            let tabs = lock(&self.tabs);
            let tab = tabs.get(label).filter(|t| t.views.len() > 1 && by < 0);
            tab.and_then(Tab::top)
        };
        match over {
            Some(view) => wire.post("", "Target.closeTarget", json!({ "targetId": view.target })),
            None => {
                let js = json!({ "expression": format!("history.go({by})") });
                wire.post(&session, "Runtime.evaluate", js);
            }
        }
    }

    pub fn close(self: &Arc<Self>, label: &str) {
        lock(&self.places).remove(label);
        self.filmed(label);
        let Some(tab) = lock(&self.tabs).remove(label) else {
            return;
        };
        if let Some(wire) = self.running() {
            for view in tab.views {
                wire.post("", "Target.closeTarget", json!({ "targetId": view.target }));
            }
        }
        self.rest();
    }

    /// `area` of what is on screen (the page's own pixels), `width` pixels wide.
    pub fn picture(
        &self,
        label: &str,
        area: (f64, f64, f64, f64),
        width: f64,
        png: bool,
    ) -> Result<Vec<u8>, String> {
        let (wire, session) = self.top(label).ok_or("the page is closed")?;
        let scroll = self
            .eval(label, "({ x: scrollX, y: scrollY })")
            .unwrap_or_default();
        let at = |axis: &str| scroll[axis].as_f64().unwrap_or(0.0);
        let mut asked = json!({
            "format": if png { "png" } else { "jpeg" },
            "clip": {
                "x": area.0 + at("x"), "y": area.1 + at("y"), "width": area.2, "height": area.3,
                "scale": width / (area.2 * DENSITY),
            },
        });
        if !png {
            asked["quality"] = json!(85);
        }
        let taken = wire.call(&session, "Page.captureScreenshot", asked)?;
        decode(&taken["data"]).ok_or_else(|| "the page could not be pictured".into())
    }

    /// Films page `label` into `file` until `filmed`; a film already under way there is dropped.
    /// It has its own session: what the panel shows of the page changes nothing to it.
    pub fn film(&self, label: &str, file: PathBuf) -> Result<(), String> {
        let (wire, _) = self.top(label).ok_or("the page is closed")?;
        let (target, page) = {
            let tabs = lock(&self.tabs);
            let tab = tabs.get(label).ok_or("the page is closed")?;
            let view = tab.top().ok_or("the page is closed")?;
            (view.target, tab.laid().0)
        };
        let attached = wire.call(
            "",
            "Target.attachToTarget",
            json!({ "targetId": target, "flatten": true }),
        )?;
        let session = attached["sessionId"].as_str().unwrap_or_default();
        let (on, theirs) = (wire.clone(), session.to_string());
        let film = Film::start(file, move || {
            on.post(
                "",
                "Target.detachFromTarget",
                json!({ "sessionId": theirs }),
            );
        });
        let filming = Filming {
            session: session.to_string(),
            film: Arc::new(film),
        };
        lock(&self.films).insert(label.to_string(), filming);
        let (width, height) = film::scaled(page, DENSITY);
        let cast =
            json!({ "format": "jpeg", "quality": 90, "maxWidth": width, "maxHeight": height });
        wire.call(session, "Page.enable", json!({}))
            .and_then(|_| wire.call(session, "Page.startScreencast", cast))
            .map(|_| ())
            .inspect_err(|_| {
                self.filmed(label);
            })
    }

    /// The film under way in page `label`.
    pub fn filming(&self, label: &str) -> Option<Arc<Film>> {
        lock(&self.films).get(label).map(|f| f.film.clone())
    }

    /// The same, taken away from the page: it films nothing more.
    pub fn filmed(&self, label: &str) -> Option<Arc<Film>> {
        lock(&self.films).remove(label).map(|f| f.film)
    }

    fn input(&self, label: &str, inputs: Vec<Input>) {
        let Some((wire, session)) = self.top(label) else {
            return;
        };
        let types = |i: &Input| match i {
            Input::Key { text, command, .. } => !text.is_empty() || !command.is_empty(),
            Input::Text { .. } | Input::Pick { .. } => true,
            _ => false,
        };
        if inputs.iter().any(types) {
            if let Some(tab) = lock(&self.tabs).get_mut(label) {
                tab.typed = true;
            }
        }
        for input in inputs {
            match input {
                Input::Copy { cut } => {
                    // Asked before what comes next can change the selection.
                    let copied = self.eval(label, SELECTED);
                    if let Some(words) = copied.as_ref().and_then(Value::as_str) {
                        if !words.is_empty() && to_clipboard(words).is_ok() && cut {
                            for (method, params) in pressed(&Input::cut()) {
                                wire.post(&session, method, params);
                            }
                        }
                    }
                }
                Input::Grab { event, x, y } => {
                    let call = match event {
                        Pointing::Over => "over",
                        Pointing::Take => "take",
                        Pointing::Off => "off",
                    };
                    let zoom = self.zoom(label);
                    let js = format!("window[Symbol.for('logit-grab')]?.{call}({x}, {y}, {zoom})");
                    wire.post(&session, "Runtime.evaluate", json!({ "expression": js }));
                }
                other => {
                    for (method, params) in pressed(&other) {
                        wire.post(&session, method, params);
                    }
                }
            }
        }
    }

    fn heard(self: &Arc<Self>, wire: &Arc<Wire>, method: &str, session: &str, params: &Value) {
        let film = lock(&self.films)
            .values()
            .find(|f| f.session == session)
            .map(|f| f.film.clone());
        if let Some(film) = film {
            // The page's other events come through its own session too.
            if let (true, Some(picture)) =
                (method == "Page.screencastFrame", decode(&params["data"]))
            {
                let (wire, session) = (wire.clone(), session.to_string());
                let ack = json!({ "sessionId": params["sessionId"] });
                film.picture(picture, move || {
                    wire.post(&session, "Page.screencastFrameAck", ack);
                });
            }
            return;
        }
        let on = || self.label_of(|v| v.session == session);
        match method {
            "Page.screencastFrame" => {
                let ack = json!({ "sessionId": params["sessionId"] });
                wire.post(session, "Page.screencastFrameAck", ack);
                let frames = lock(&self.tabs)
                    .values()
                    .find(|t| t.top().is_some_and(|v| v.session == session))
                    .and_then(|t| t.frames.clone());
                if let Some((frames, picture)) = frames.zip(decode(&params["data"])) {
                    let _ = frames.send(InvokeResponseBody::Raw(picture));
                }
            }
            "Target.targetInfoChanged" => self.moved(&params["targetInfo"]),
            "Target.targetCreated" => {
                let info = &params["targetInfo"];
                let opener = info["openerId"].as_str().unwrap_or_default();
                let target = info["targetId"].as_str().unwrap_or_default().to_string();
                let Some(label) = self.label_of(|v| v.target == opener) else {
                    return;
                };
                if info["type"] == "page" {
                    let (chrome, wire) = (self.clone(), wire.clone());
                    std::thread::spawn(move || chrome.adopt(&wire, &label, &target));
                }
            }
            "Target.targetDestroyed" => {
                let target = params["targetId"].as_str().unwrap_or_default();
                let Some(label) = self.label_of(|v| v.target == target) else {
                    return;
                };
                let empty = {
                    let mut tabs = lock(&self.tabs);
                    let Some(tab) = tabs.get_mut(&label) else {
                        return;
                    };
                    tab.views.retain(|v| v.target != target);
                    let empty = tab.views.is_empty();
                    if empty {
                        tabs.remove(&label);
                    }
                    empty
                };
                if empty {
                    self.emit("browser-gone", json!({}));
                } else {
                    self.draw(&label);
                }
            }
            "Inspector.targetCrashed" => wire.post(session, "Page.reload", json!({})),
            "Runtime.bindingCalled" if params["name"] == HINT => {
                let hint = params["payload"].as_str().unwrap_or_default();
                if let Some((label, hint)) = on().zip(serde_json::from_str::<Value>(hint).ok()) {
                    let id = browser::id_of(&label);
                    self.emit("browser-hint", json!({ "id": id, "hint": hint }));
                }
            }
            "Page.javascriptDialogOpening" => {
                let (chrome, wire) = (self.clone(), wire.clone());
                let (session, params) = (session.to_string(), params.clone());
                std::thread::spawn(move || {
                    let accept = params["type"] == "beforeunload" || chrome.asked(&params);
                    let answer = json!({ "accept": accept, "promptText": params["defaultPrompt"] });
                    wire.post(&session, "Page.handleJavaScriptDialog", answer);
                });
            }
            "Page.fileChooserOpened" => {
                let (chrome, wire) = (self.clone(), wire.clone());
                let (session, params) = (session.to_string(), params.clone());
                std::thread::spawn(move || {
                    let files = chrome.chosen(params["mode"] == "selectMultiple");
                    if !files.is_empty() {
                        let node = &params["backendNodeId"];
                        let set = json!({ "files": files, "backendNodeId": node });
                        wire.post(&session, "DOM.setFileInputFiles", set);
                    }
                });
            }
            _ => {}
        }
    }

    /// Where the page on screen is, and what it is called: the bar and the tab follow.
    fn moved(&self, info: &Value) {
        let target = info["targetId"].as_str().unwrap_or_default();
        let label = lock(&self.tabs)
            .iter()
            .find(|(_, t)| t.top().is_some_and(|v| v.target == target))
            .map(|(l, _)| l.clone());
        let url = info["url"].as_str().unwrap_or_default();
        let Some(label) = label.filter(|_| !url.is_empty() && url != "about:blank") else {
            return;
        };
        if let Some(tab) = lock(&self.tabs).get_mut(&label) {
            if tab.views.len() == 1 && tab.url != url {
                tab.url = url.to_string();
                tab.typed = false;
            }
        }
        let id = browser::id_of(&label);
        self.emit("browser-url", json!({ "id": id, "url": url }));
        // Until it has a title, Chrome gives the address without its scheme.
        let title = info["title"].as_str().unwrap_or_default();
        if !title.is_empty() && !url.contains(title) {
            self.emit("browser-title", json!({ "id": id, "title": title }));
        }
    }

    /// A window the page opened shows over it, in the panel, until it closes.
    fn adopt(&self, wire: &Wire, label: &str, target: &str) {
        let Ok(view) = Self::attach(wire, target) else {
            return;
        };
        let under = {
            let mut tabs = lock(&self.tabs);
            let Some(tab) = tabs.get_mut(label) else {
                return;
            };
            let under = tab.top();
            tab.views.push(view);
            under
        };
        if let Some(under) = under {
            wire.post(&under.session, "Page.stopScreencast", json!({}));
        }
        self.draw(label);
    }

    /// What the page's own alert or confirm asks, as a Mac dialog.
    fn asked(&self, dialog: &Value) -> bool {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
        let Some(app) = &self.app else { return true };
        let words = dialog["message"].as_str().unwrap_or_default();
        let host = dialog["url"]
            .as_str()
            .and_then(|u| u.parse::<Url>().ok())
            .map(|u| u.origin().ascii_serialization())
            .unwrap_or_default();
        let buttons = match dialog["type"] == "alert" {
            true => MessageDialogButtons::Ok,
            false => MessageDialogButtons::OkCancel,
        };
        app.dialog()
            .message(words)
            .title(host)
            .buttons(buttons)
            .blocking_show()
    }

    fn chosen(&self, many: bool) -> Vec<PathBuf> {
        use tauri_plugin_dialog::DialogExt;
        let Some(app) = &self.app else { return vec![] };
        let picker = app.dialog().file();
        let files = match many {
            true => picker.blocking_pick_files().unwrap_or_default(),
            false => picker.blocking_pick_file().into_iter().collect(),
        };
        files
            .into_iter()
            .filter_map(|f| f.into_path().ok())
            .collect()
    }

    /// Before the app leaves: Chrome writes its cookies down and goes.
    pub fn leave(&self) {
        self.leaving.store(true, Ordering::SeqCst);
        self.quit();
    }

    fn quit(&self) {
        let Some(wire) = self.running() else { return };
        let _ = wire.call_for(Duration::from_secs(2), "", "Browser.close", json!({}));
        let end = std::time::Instant::now() + Duration::from_secs(2);
        while self.running().is_some() && std::time::Instant::now() < end {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// With no page open for a minute, Chrome goes too, and its memory with it.
    fn rest(self: &Arc<Self>) {
        if !lock(&self.tabs).is_empty() {
            return;
        }
        let chrome = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(60));
            let _one = lock(&chrome.making);
            if lock(&chrome.tabs).is_empty() {
                chrome.quit();
            }
        });
    }
}

/// The pages to close for room, used longest ago first: never `label`, one on screen, or one an
/// agent works in.
fn spare(tabs: &HashMap<String, Tab>, label: &str) -> Vec<String> {
    let mut idle: Vec<(&u64, &String)> = tabs
        .iter()
        .filter(|(l, t)| *l != label && t.frames.is_none() && t.working == 0)
        .map(|(l, t)| (&t.used, l))
        .collect();
    idle.sort();
    let over = tabs.len().saturating_sub(MAX_LIVE);
    idle.into_iter()
        .take(over)
        .map(|(_, l)| l.clone())
        .collect()
}

fn decode(data: &Value) -> Option<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(data.as_str()?)
        .ok()
}

/// The words selected, in a field or on the page.
const SELECTED: &str = "(() => { const a = document.activeElement; \
    return a && typeof a.selectionStart === 'number' && a.type !== 'password' \
    ? a.value.slice(a.selectionStart, a.selectionEnd) : String(getSelection()) })()";

fn to_clipboard(words: &str) -> std::io::Result<()> {
    let mut copy = Command::new("/usr/bin/pbcopy")
        .env("LANG", "en_US.UTF-8")
        .stdin(Stdio::piped())
        .spawn()?;
    if let Some(mut input) = copy.stdin.take() {
        input.write_all(words.as_bytes())?;
    }
    copy.wait().map(|_| ())
}

impl Input {
    /// What takes the selection out once it is copied.
    fn cut() -> Input {
        Input::Key {
            down: true,
            key: "Backspace".into(),
            code: "Backspace".into(),
            key_code: 8,
            text: String::new(),
            modifiers: 0,
            repeat: false,
            command: "deleteBackward".into(),
        }
    }
}

/// An input as Chrome takes it.
fn pressed(input: &Input) -> Vec<(&'static str, Value)> {
    match input {
        Input::Mouse {
            event,
            x,
            y,
            button,
            buttons,
            clicks,
            modifiers,
            dx,
            dy,
        } => vec![(
            "Input.dispatchMouseEvent",
            json!({
                "type": event, "x": x, "y": y, "button": button, "buttons": buttons,
                "clickCount": clicks, "modifiers": modifiers, "deltaX": dx, "deltaY": dy,
            }),
        )],
        Input::Key {
            down,
            key,
            code,
            key_code,
            text,
            modifiers,
            repeat,
            command,
        } => {
            let kind = match (down, text.is_empty()) {
                (false, _) => "keyUp",
                (true, true) => "rawKeyDown",
                (true, false) => "keyDown",
            };
            let mut event = json!({
                "type": kind, "key": key, "code": code, "windowsVirtualKeyCode": key_code,
                "modifiers": modifiers, "autoRepeat": repeat,
            });
            if *down && !text.is_empty() {
                event["text"] = json!(text);
                event["unmodifiedText"] = json!(text);
            }
            if *down && !command.is_empty() {
                event["commands"] = json!([command]);
            }
            vec![("Input.dispatchKeyEvent", event)]
        }
        Input::Text { text } => vec![("Input.insertText", json!({ "text": text }))],
        Input::Pick { index } => vec![(
            "Runtime.evaluate",
            json!({ "expression": format!("window[Symbol.for('logit-pick')]?.({index})") }),
        )],
        Input::Copy { .. } | Input::Grab { .. } => vec![],
    }
}

/// logit's Chrome profile: one for every workspace, readable by the user alone.
pub fn profile() -> PathBuf {
    crate::store::data_dir().join("chrome")
}

/// Whether this Mac's own pages open in Chrome here.
#[tauri::command]
pub fn page_ready() -> bool {
    binary().is_some()
}

/// Shows page `id` on `url` in the panel's `space`, making it if needed.
#[tauri::command(async)]
pub fn page_show(
    chrome: State<'_, Arc<Chrome>>,
    id: String,
    url: String,
    space: Space,
    frames: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    let label = browser::label_for(&id).ok_or("bad page id")?;
    if !serves(&url) {
        return Err("only this Mac's pages open here".into());
    }
    chrome.open(&profile(), &label, &url)?;
    chrome.show(&label, space, frames);
    Ok(())
}

#[tauri::command(async)]
pub fn page_space(chrome: State<'_, Arc<Chrome>>, id: String, space: Space) -> Result<(), String> {
    let label = browser::label_for(&id).ok_or("bad page id")?;
    let changed = {
        let mut tabs = lock(&chrome.tabs);
        let tab = tabs.get_mut(&label).filter(|t| t.space != Some(space));
        tab.map(|t| t.space = Some(space)).is_some()
    };
    if changed {
        chrome.draw(&label);
    }
    Ok(())
}

#[tauri::command(async)]
pub fn page_hide(chrome: State<'_, Arc<Chrome>>) {
    chrome.hide_but(None);
}

/// The user's pointer and keys in page `id`, in order.
#[tauri::command(async)]
pub fn page_input(
    chrome: State<'_, Arc<Chrome>>,
    id: String,
    inputs: Vec<Input>,
) -> Result<(), String> {
    chrome.input(&browser::label_for(&id).ok_or("bad page id")?, inputs);
    Ok(())
}

/// The app's Chrome.
pub fn of(app: &AppHandle) -> Arc<Chrome> {
    app.state::<Arc<Chrome>>().inner().clone()
}

/// An agent at work in a page: made if needed, never closed for room meanwhile.
pub struct Work {
    pub chrome: Arc<Chrome>,
    pub label: String,
    pub fresh: bool,
}

impl Work {
    pub fn begin(
        chrome: Arc<Chrome>,
        profile: &Path,
        label: &str,
        url: &str,
    ) -> Result<Work, String> {
        let fresh = chrome.open(profile, label, url)?;
        chrome.work(label, true);
        Ok(Work {
            chrome,
            label: label.to_string(),
            fresh,
        })
    }
}

impl Drop for Work {
    fn drop(&mut self) {
        self.chrome.work(&self.label, false);
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::net::TcpListener;

    fn tab(used: u64, working: u32) -> Tab {
        Tab {
            views: vec![],
            size: Size::Desktop,
            space: None,
            frames: None,
            working,
            used,
            awake: Instant::now(),
            frozen: false,
            url: String::new(),
            typed: false,
        }
    }

    #[test]
    fn room_is_made_from_the_oldest_idle_page() {
        let mut tabs: HashMap<String, Tab> = (0..8).map(|n| (format!("p{n}"), tab(n, 0))).collect();
        tabs.insert("p0".into(), tab(0, 1));
        assert_eq!(spare(&tabs, "p1"), ["p2", "p3"]);
        tabs.retain(|l, _| l != "p2" && l != "p3");
        assert!(spare(&tabs, "p1").is_empty());
    }

    #[test]
    fn a_page_off_screen_is_frozen_then_put_away() {
        let mut t = tab(0, 0);
        let at = |t: &Tab, idle: Duration| t.due(t.awake + idle);
        assert_eq!(at(&t, FREEZE / 2), None);
        assert_eq!(at(&t, FREEZE), Some(Due::Freeze));
        t.frozen = true;
        assert_eq!(at(&t, FREEZE), None);
        assert_eq!(at(&t, PUT_AWAY), Some(Due::PutAway));
        // Words typed in it would be lost.
        t.typed = true;
        assert_eq!(at(&t, PUT_AWAY), None);
        // An agent works in it.
        assert_eq!(at(&tab(0, 1), PUT_AWAY), None);
        // On screen.
        let mut seen = tab(0, 0);
        seen.frames = Some(Channel::new(|_| Ok(())));
        assert_eq!(at(&seen, PUT_AWAY), None);
    }

    /// `cargo test chrome -- --ignored`.
    #[test]
    #[ignore = "starts Chrome"]
    fn a_frozen_page_stops_wakes_and_comes_back_where_it_was() {
        let (url, profile) = (serve(), std::env::temp_dir().join("logit-chrome-rest-test"));
        let _ = std::fs::remove_dir_all(&profile);
        let chrome = Arc::new(Chrome::default());
        chrome.open(&profile, "a", &url).unwrap();
        let get = |js: &str| chrome.eval("a", js);
        let is = |js: &str| get(js) == Some(Value::Bool(true));
        until("loaded", || is("!!document.querySelector('#o')"));
        get("window.n = 0; setInterval(() => n++, 20); 1");
        until("ticking", || is("n > 5"));

        let before = get("n").unwrap().as_i64().unwrap();
        chrome.tidy(Instant::now() + FREEZE);
        assert!(lock(&chrome.tabs)["a"].frozen);
        std::thread::sleep(Duration::from_secs(2));
        // Asking wakes it: about a hundred ticks were not run.
        let after = get("n").unwrap().as_i64().unwrap();
        assert!(after - before < 50, "{before} then {after}");
        assert!(!lock(&chrome.tabs)["a"].frozen);
        until("ticking again", || is(&format!("n > {}", after + 5)));

        // Frozen again, then shown: its picture comes, and follows what changes.
        chrome.tidy(Instant::now() + FREEZE);
        let count = Arc::new(AtomicU64::new(0));
        let seen = count.clone();
        let frames = Channel::new(move |_| {
            seen.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
        let space = Space {
            width: 620.0,
            height: 800.0,
            scale: 2.0,
        };
        chrome.open(&profile, "a", &url).unwrap();
        chrome.show("a", space, frames);
        until("a picture", || count.load(Ordering::SeqCst) > 0);
        until("visible", || is("document.visibilityState === 'visible'"));
        let had = count.load(Ordering::SeqCst);
        get("setInterval(() => b.textContent = n, 50); 1");
        until("moving pictures", || count.load(Ordering::SeqCst) > had + 5);
        chrome.tidy(Instant::now() + PUT_AWAY);
        assert!(chrome.has("a"), "on screen, it stays");

        // Elsewhere on the site, left for long: closed, then back there.
        get("location.href = '/cart?step=2'; 1");
        until("moved", || {
            lock(&chrome.tabs)["a"].url.ends_with("/cart?step=2")
        });
        chrome.hide_but(None);
        chrome.tidy(Instant::now() + PUT_AWAY);
        assert!(!chrome.has("a"));
        assert!(chrome.open(&profile, "a", &url).unwrap());
        until("back", || is("location.search === '?step=2'"));

        // Closed by the user, it starts over.
        chrome.close("a");
        chrome.open(&profile, "a", &url).unwrap();
        until("anew", || is("location.pathname === '/'"));
        chrome.leave();
        let _ = std::fs::remove_dir_all(&profile);
    }

    #[test]
    fn a_key_that_types_and_one_that_edits() {
        let key = |text: &str, command: &str| Input::Key {
            down: true,
            key: "a".into(),
            code: "KeyA".into(),
            key_code: 65,
            text: text.into(),
            modifiers: 0,
            repeat: false,
            command: command.into(),
        };
        let typed = &pressed(&key("a", ""))[0].1;
        assert_eq!(
            (&typed["type"], &typed["text"]),
            (&json!("keyDown"), &json!("a"))
        );
        let edited = &pressed(&key("", "selectAll"))[0].1;
        assert_eq!(edited["type"], "rawKeyDown");
        assert_eq!(edited["commands"], json!(["selectAll"]));
    }

    const PAGE: &str = "<!doctype html><meta name=viewport content='width=device-width'><title>Shop</title><style>body{margin:0;height:3000px}\
        #b{position:absolute;left:100px;top:100px;width:100px;height:40px;cursor:pointer}\
        #i{position:absolute;left:100px;top:200px;width:200px;height:30px}\
        #s{position:absolute;left:100px;top:300px;width:200px;height:30px}\
        #o{position:absolute;left:100px;top:400px;width:200px;height:30px}</style>\
        <button id=b onclick=\"this.textContent='hit'\">Pay</button><input id=i>\
        <select id=s><option>One<option>Two</select>\
        <button id=o onclick=\"window.open('/over','_blank')\">Open</button>";

    /// A server for the test alone; it tells each page the cookies it was sent.
    pub fn serve() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                std::thread::spawn(move || {
                    let mut stream = stream;
                    let mut asked = [0; 8192];
                    let n = stream.read(&mut asked).unwrap_or(0);
                    let asked = String::from_utf8_lossy(&asked[..n]).to_string();
                    let sent = asked
                        .lines()
                        .find(|l| l.to_lowercase().starts_with("cookie:"));
                    let body = format!("{PAGE}<p id=c>{}</p>", sent.unwrap_or(""));
                    let login = match asked.starts_with("GET /login ") {
                        true => "Set-Cookie: session=nathan; HttpOnly; Path=/\r\n",
                        false => "",
                    };
                    let _ = write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n{login}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                });
            }
        });
        format!("http://localhost:{port}")
    }

    fn until(what: &str, is: impl Fn() -> bool) {
        let end = Instant::now() + Duration::from_secs(10);
        while !is() {
            assert!(Instant::now() < end, "never: {what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn click(chrome: &Chrome, x: f64, y: f64) {
        let mouse = |event: &str, buttons| Input::Mouse {
            event: event.into(),
            x,
            y,
            button: "left".into(),
            buttons,
            clicks: 1,
            modifiers: 0,
            dx: 0.0,
            dy: 0.0,
        };
        chrome.input(
            "a",
            vec![mouse("mousePressed", 1), mouse("mouseReleased", 0)],
        );
    }

    /// The real thing, with this Mac's Chrome: `cargo test chrome -- --ignored`.
    #[test]
    #[ignore = "starts Chrome"]
    fn a_page_is_drawn_driven_and_stays_signed_in() {
        let (url, profile) = (serve(), std::env::temp_dir().join("logit-chrome-test"));
        let _ = std::fs::remove_dir_all(&profile);
        let chrome = Arc::new(Chrome::default());
        assert!(chrome.open(&profile, "a", &format!("{url}/login")).unwrap());
        let is = |js: &str| chrome.eval("a", js) == Some(Value::Bool(true));
        until("loaded", || {
            is("!!document.querySelector('#o') && document.readyState === 'complete'")
        });
        assert!(is(
            "innerWidth === 1240 && innerHeight === 1000 && devicePixelRatio === 2"
        ));
        assert!(is("!navigator.userAgent.includes('Headless')"));

        let drawn = Arc::new(Mutex::new(vec![]));
        let seen = drawn.clone();
        let frames = Channel::new(move |body| {
            if let InvokeResponseBody::Raw(picture) = body {
                *lock(&seen) = picture;
            }
            Ok(())
        });
        let space = Space {
            width: 620.0,
            height: 800.0,
            scale: 2.0,
        };
        chrome.show("a", space, frames);
        until("a picture", || !lock(&drawn).is_empty());
        println!("frame size {:?}", jpeg(&lock(&drawn)));
        assert_eq!(jpeg(&lock(&drawn)), Some((1240, 1000)));

        click(&chrome, 150.0, 120.0);
        until("a click", || is("b.textContent === 'hit'"));
        click(&chrome, 150.0, 215.0);
        chrome.input(
            "a",
            vec![Input::Text {
                text: "h\u{e9}llo".into(),
            }],
        );
        until("words", || is("i.value === 'h\u{e9}llo'"));
        click(&chrome, 150.0, 315.0);
        chrome.input("a", vec![Input::Pick { index: 1 }]);
        until("an option", || is("s.value === 'Two'"));

        let small = chrome
            .picture("a", (0.0, 0.0, 1240.0, 1000.0), 620.0, false)
            .unwrap();
        assert_eq!(jpeg(&small), Some((620, 500)));

        chrome.resize("a", Size::Phone);
        until("a phone", || {
            is("innerWidth === 390 && innerHeight === 844")
        });
        chrome.resize("a", Size::Desktop);
        until("a desktop again", || is("innerWidth === 1240"));

        click(&chrome, 150.0, 415.0);
        until("a window over", || is("location.pathname === '/over'"));
        chrome.step("a", -1);
        until("back under it", || is("location.pathname === '/login'"));

        // Signed in on another port, and after a restart.
        let other = serve();
        chrome.open(&profile, "b", &other).unwrap();
        let signed = |label: &str| {
            let js = "document.querySelector('#c')?.textContent.includes('session=nathan')";
            chrome.eval(label, js) == Some(Value::Bool(true))
        };
        until("the other port", || signed("b"));
        chrome.quit();
        until("closed", || chrome.running().is_none());
        chrome.open(&profile, "b", &other).unwrap();
        until("still signed in", || signed("b"));
        chrome.quit();
        until("closed again", || chrome.running().is_none());
        let _ = std::fs::remove_dir_all(&profile);
    }

    #[test]
    #[ignore = "starts Chrome"]
    fn an_element_is_taken_and_the_page_hears_nothing() {
        let (url, profile) = (serve(), std::env::temp_dir().join("logit-chrome-grab-test"));
        let _ = std::fs::remove_dir_all(&profile);
        let chrome = Arc::new(Chrome::default());
        chrome.open(&profile, "a", &url).unwrap();
        let is = |js: &str| chrome.eval("a", js) == Some(Value::Bool(true));
        until("loaded", || is("!!document.querySelector('#o')"));
        // Drawn at half its size.
        let space = Space {
            width: 620.0,
            height: 500.0,
            scale: 2.0,
        };
        chrome.show("a", space, Channel::new(|_| Ok(())));
        assert_eq!(chrome.zoom("a"), 0.5);
        let other = serve();
        let body = format!(
            r#"<style>.x{{position:absolute;left:400px;width:240px;height:40px;box-sizing:border-box;border:0}}</style>
            <button class="x cta" data-testid="pay" style="top:0;font-size:16px"><svg width=16 height=16><path d="M0 0h16v16H0z"/></svg> Pay $48</button>
            <label class=x style="top:50px;height:20px" for=mail>Email</label>
            <input class=x id=mail style="top:70px" value="old@site.test">
            <input class=x id=pass type=password aria-label=Password style="top:120px">
            <form class=x style="top:170px;height:100px"><h2>Card for hunter22</h2><p>hunter22 typed@site.test</p><input id=again type=text></form>
            <div class=x id=shade style="top:280px"></div>
            <iframe class=x src="/in" style="top:330px;height:200px"></iframe>
            <iframe class=x src="{other}/away" style="top:540px;height:100px"></iframe>
            <div class=x contenteditable style="top:650px" aria-label=Note>secret note</div>"#
        );
        chrome.eval(
            "a",
            &format!(
                "document.body.innerHTML = {}; mail.value = 'typed@site.test'; pass.value = 'hunter22';\
                 shade.attachShadow({{mode: 'open'}}).innerHTML = '<button style=\"width:200px;height:40px\">Shady</button>';\
                 window.heard = 0; for (const e of ['mousemove', 'mousedown', 'mouseup', 'click', 'pointerdown', 'mouseover'])\
                 addEventListener(e, () => heard++, true); 1",
                json!(body)
            ),
        );
        until("the frames", || {
            is("!!document.querySelector('iframe').contentDocument?.querySelector('#b')")
        });
        let point = |event, x, y| chrome.input("a", vec![Input::Grab { event, x, y }]);
        let grabs = || -> Vec<Value> {
            let told = lock(&chrome.told);
            let hints = told.iter().filter(|(event, _)| event == "browser-hint");
            hints
                .filter_map(|(_, p)| p["hint"].get("grab").cloned())
                .collect()
        };
        let take = |x: f64, y: f64| {
            let had = grabs().len();
            point(Pointing::Take, x, y);
            until("taken", || grabs().len() > had);
            grabs().pop().unwrap()
        };

        point(Pointing::Over, 500.0, 20.0);
        until("a ring", || is("!!document.querySelector('logit-grab')"));
        assert!(grabs().is_empty(), "pointing takes nothing");

        // The button, from the icon in it.
        let pay = take(530.0, 20.0);
        assert_eq!(
            (&pay["kind"], &pay["name"]),
            (&json!("button"), &json!("Pay $48"))
        );
        assert_eq!(pay["selector"], "button[data-testid=\"pay\"]");
        assert!(pay["ref"].as_str().unwrap().starts_with('e'));
        assert!(pay["look"].as_str().unwrap().starts_with("240 \u{d7} 40px"));
        assert!(pay["html"].as_str().unwrap().contains("class=\"x cta\""));
        assert_eq!(pay["code"], json!([]), "not React: nothing guessed");

        let mail = take(500.0, 90.0);
        assert_eq!(
            (&mail["kind"], &mail["name"]),
            (&json!("field"), &json!("Email"))
        );
        assert_eq!(mail["selector"], "#mail");
        let pass = take(500.0, 140.0);
        assert_eq!(pass["name"], "Password");
        // The page repeats the password in its own words.
        let form = take(630.0, 265.0);
        assert_eq!(form["kind"], "form");
        let note = take(500.0, 670.0);
        assert_eq!(
            (&note["kind"], &note["name"]),
            (&json!("field"), &json!("Note"))
        );
        for told in [&mail, &pass, &form, &note] {
            let told = told.to_string();
            for kept in ["hunter22", "old@site", "secret note"] {
                assert!(!told.contains(kept), "{kept} in {told}");
            }
        }
        assert!(!mail.to_string().contains("typed@site"));

        assert_eq!(take(450.0, 300.0)["name"], "Shady");
        let inside = take(550.0, 450.0);
        assert_eq!(
            (&inside["name"], &inside["selector"]),
            (&json!("Pay"), &json!("#b"))
        );
        assert!(inside["frame"].as_str().unwrap().ends_with("/in"));
        assert_eq!(take(500.0, 600.0)["kind"], "frame", "another site's");

        point(Pointing::Off, 0.0, 0.0);
        until("no ring", || is("!document.querySelector('logit-grab')"));
        assert!(is("heard === 0"), "the page heard the pointer");
        // Without it, a click works the page as before.
        click(&chrome, 500.0, 20.0);
        until("a click", || is("heard > 0"));
        chrome.leave();
        let _ = std::fs::remove_dir_all(&profile);
    }

    /// A JPEG's size, from its frame header.
    fn jpeg(bytes: &[u8]) -> Option<(u32, u32)> {
        let mut at = 2;
        while at + 9 < bytes.len() {
            let two = |i: usize| u32::from(bytes[i]) << 8 | u32::from(bytes[i + 1]);
            if (0xC0..=0xC2).contains(&bytes[at + 1]) {
                return Some((two(at + 7), two(at + 5)));
            }
            at += 2 + two(at + 2) as usize;
        }
        None
    }
}
