//! An agent at work in a page of the Browser: the steps of its `browser` calls, run in the real
//! page (`page/*.js`), one after the other, each once the page has settled from the last. Only
//! pages served by this Mac: the Browser holds the user's own sessions, so anywhere else an
//! agent may only point at something, never read or act.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Url, Webview};

use crate::browser::{self, Size};
use crate::chrome;
use crate::film::{self, Film, Filmed};

/// Under the host's own wait for the window's answer (`ASK_WAIT`): what is left is said.
const BUDGET: Duration = Duration::from_secs(50);
const LOAD: Duration = Duration::from_secs(20);
const SETTLE: Duration = Duration::from_millis(2500);
const QUIET_MS: f64 = 150.0;
const POLL: Duration = Duration::from_millis(50);
const MAX_WAIT_MS: u64 = 30_000;
/// The widest picture an agent looks at, and one it keeps, in pixels.
const LOOKED_AT: f64 = 1024.0;
const KEPT: f64 = 2560.0;

const NOT_HERE: &str = "only pages served by this Mac (localhost) can be worked in here";

/// The page's own errors, the console's first lines only.
const ERRORS: usize = 6;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Step {
    #[serde(rename = "do")]
    pub kind: String,
    pub target: String,
    pub text: String,
    pub ms: u64,
    /// Where a screenshot is kept, or what an upload sends: a full path, checked by the caller.
    pub path: String,
    /// What the film under way says from this step on.
    pub note: Option<String>,
    /// The step as it came: the page reads its own options from it.
    #[serde(flatten)]
    pub rest: serde_json::Map<String, Value>,
}

/// A page served by this Mac.
pub fn is_local(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|h| {
            h == "localhost"
                || h.ends_with(".localhost")
                || h == "0.0.0.0"
                || h == "[::1]"
                || h.parse::<std::net::Ipv4Addr>()
                    .is_ok_and(|ip| ip.is_loopback())
        })
}

/// Nothing listens there: said at once, instead of a blank page after a long wait.
fn answers(url: &Url) -> bool {
    use std::net::{TcpStream, ToSocketAddrs};
    let host = match url.host_str() {
        // Browsers send every *.localhost to this Mac, resolvers may not.
        Some(h) if h.ends_with(".localhost") => "localhost",
        Some(h) => h.trim_matches(|c| c == '[' || c == ']'),
        None => return false,
    };
    let Some(port) = url.port_or_known_default() else {
        return false;
    };
    (host, port).to_socket_addrs().is_ok_and(|mut all| {
        all.any(|a| TcpStream::connect_timeout(&a, Duration::from_millis(800)).is_ok())
    })
}

/// The page's scripts around one call, its arguments as JSON: nothing of them runs as code.
fn script(zoom: f64, call: &str) -> String {
    let (find, point, act) = (
        include_str!("page/find.js"),
        include_str!("page/point.js"),
        include_str!("page/act.js"),
    );
    format!("(() => {{\n{find}\n{point}\n{act}\npage.zoom = {zoom}\nreturn {call}\n}})()")
}

/// Where the page runs: Chrome, or WebKit on a Mac without it.
enum Surface {
    Chrome(chrome::Work),
    Web(browser::Work, String),
}

impl Surface {
    fn eval(&self, js: String) -> Option<Value> {
        let webview = match self {
            Surface::Chrome(work) => return work.chrome.eval(&work.label, &js),
            Surface::Web(work, _) => &work.webview,
        };
        let (tx, rx) = mpsc::channel();
        webview
            .eval_with_callback(js, move |answer| {
                let _ = tx.send(answer);
            })
            .ok()?;
        let answer = rx.recv_timeout(Duration::from_secs(5)).ok()?;
        serde_json::from_str::<Value>(&answer)
            .ok()
            .filter(|v| !v.is_null())
    }

    fn fresh(&self) -> bool {
        match self {
            Surface::Chrome(work) => work.fresh,
            Surface::Web(work, _) => work.fresh,
        }
    }

    fn zoom(&self) -> f64 {
        match self {
            Surface::Chrome(work) => work.chrome.zoom(&work.label),
            Surface::Web(work, label) => browser::zoom_of(&work.app, label),
        }
    }

    fn resize(&self, size: Size) {
        match self {
            Surface::Chrome(work) => work.chrome.resize(&work.label, size),
            Surface::Web(work, label) => browser::resize(&work.app, label, size),
        }
    }

    fn navigate(&self, url: Url) -> Result<(), String> {
        match self {
            Surface::Chrome(work) => work.chrome.navigate(&work.label, &url),
            Surface::Web(work, _) => work.webview.navigate(url).map_err(|e| e.to_string()),
        }
    }

    /// `area` of the page (its own pixels) drawn `width` pixels wide into `file`: a PNG by its
    /// name, else a JPEG.
    fn picture(&self, area: (f64, f64, f64, f64), width: f64, file: &str) -> Result<(), String> {
        match self {
            Surface::Chrome(work) => {
                let png = file.to_lowercase().ends_with(".png");
                let bytes = work.chrome.picture(&work.label, area, width, png)?;
                std::fs::write(file, bytes).map_err(|e| format!("{file}: {e}"))
            }
            Surface::Web(work, label) => {
                snapshot(&work.app, &work.webview, label, area, width, file)
            }
        }
    }
}

impl Surface {
    /// The page's film under way.
    fn film(&self) -> Option<Arc<Film>> {
        match self {
            Surface::Chrome(work) => work.chrome.filming(&work.label),
            Surface::Web(..) => None,
        }
    }

    fn record(&self) -> Result<(), String> {
        match self {
            Surface::Chrome(work) => {
                let file = shot_file("mp4")?;
                work.chrome.film(&work.label, file.into())
            }
            Surface::Web(..) => Err("filming a page needs Chrome on this Mac".into()),
        }
    }

    /// Ends the film under way.
    fn stop(&self) -> Result<Filmed, String> {
        let film = match self {
            Surface::Chrome(work) => work.chrome.filmed(&work.label),
            Surface::Web(..) => None,
        };
        film.ok_or(NO_FILM)?.stop()
    }
}

/// A film as the agent hears of it: how long, how heavy, and the step that shows it.
fn told(filmed: &Filmed, to: &str) -> Result<String, String> {
    let moved = std::fs::copy(&filmed.file, to);
    let _ = std::fs::remove_file(&filmed.file);
    let bytes = moved.map_err(|e| format!("{to}: {e}"))?;
    let mut said = format!("{:.1} s, {} KB.", filmed.seconds, bytes / 1024);
    if filmed.cut {
        said += &format!(
            " It is full at {} s: what came after is not in it.",
            film::LONGEST
        );
    }
    if filmed.lost > 0 {
        said += &format!(
            " It holds no more notes: the last {} are left out.",
            filmed.lost
        );
    }
    let step = json!({ "caption": "…", "after": to, "notes": filmed.notes });
    said += &format!(" Show it as this step of a screens block, its caption written: {step}");
    Ok(said)
}

const NO_FILM: &str = "nothing is being filmed here: start with {do: record}";

struct Page {
    on: Surface,
    /// The last console line reported, so each error is told once.
    said: u64,
    /// What the page asked (`confirm`) and the errors it met, since the last answer.
    asked: Vec<Value>,
    errors: Vec<String>,
}

impl Page {
    /// `call`'s value in the page; None when it could not answer (it is loading, or leaving).
    fn eval(&self, call: &str) -> Option<Value> {
        self.on.eval(script(self.on.zoom(), call))
    }

    /// Waits until the page is loaded and still, `longest` at most, and answers how it is.
    fn settle(&mut self, longest: Duration) -> Option<Value> {
        let end = Instant::now() + longest;
        let mut last = None;
        loop {
            if let Some(mut now) = self.eval(&format!("look({})", self.said)) {
                if let Some(asked) = now["asked"].as_array_mut() {
                    self.asked.append(asked);
                }
                let still = now["ready"] == true
                    && now["leaving"] == false
                    && now["pending"].as_i64().unwrap_or(0) <= 0
                    && now["quiet"].as_f64().unwrap_or(0.0) >= QUIET_MS;
                last = Some(now);
                if still {
                    break;
                }
            }
            if Instant::now() >= end {
                break;
            }
            std::thread::sleep(POLL);
        }
        if let Some(now) = &last {
            for line in now["errors"].as_array().into_iter().flatten() {
                let line = line.as_str().unwrap_or_default().to_string();
                if !self.errors.contains(&line) {
                    self.errors.push(line);
                }
            }
            // A new document counts its lines from one again.
            self.said = now["said"].as_u64().unwrap_or(0);
        }
        last
    }

    /// The page after a load it was sent on.
    fn landed(&mut self, end: Instant) -> Result<(), String> {
        self.said = 0;
        let longest = LOAD.min(end.saturating_duration_since(Instant::now()));
        match self.settle(longest) {
            Some(now) if now["ready"] == true && now["leaving"] == false => Ok(()),
            _ => Err("the page did not finish loading".into()),
        }
    }

    fn open(&mut self, to: &str, end: Instant) -> Result<(), String> {
        let url: Url = to.parse().map_err(|_| format!("bad address: {to}"))?;
        if is_local(&url) && !answers(&url) {
            return Err(format!(
                "nothing answers at {}: start the server first",
                url.origin().ascii_serialization()
            ));
        }
        match self.eval(&format!("leave({})", json!(url.as_str()))) {
            Some(v) if v["stays"] == true => {
                self.settle(SETTLE);
                Ok(())
            }
            Some(_) => self.landed(end),
            // Nothing loaded yet to leave from.
            None => {
                self.on.navigate(url)?;
                self.landed(end)
            }
        }
    }

    fn local(&self) -> Result<(), Value> {
        let at = self.eval("({ url: location.href })");
        let at = at.as_ref().and_then(|v| v["url"].as_str());
        match at.map(|u| (u, u.parse::<Url>())) {
            Some((_, Ok(url))) if is_local(&url) => Ok(()),
            Some((u, _)) => Err(json!({ "ok": false, "away": u })),
            None => Err(failed("the page did not answer")),
        }
    }

    /// Rings something, given a few seconds to be drawn (a list still loading).
    fn pointed(&self, call: &str) -> Option<Value> {
        let end = Instant::now() + Duration::from_secs(4);
        loop {
            let answer = self.eval(call);
            let found = answer.as_ref().is_some_and(|v| v["ok"] == true);
            if found || Instant::now() >= end {
                return answer;
            }
            std::thread::sleep(POLL * 5);
        }
    }

    /// Runs `step`, its place marked in the film under way.
    fn filmed(&mut self, step: &Step, raw: &Value, end: Instant) -> Value {
        if step.kind == "record" {
            return self.record(step, end);
        }
        let film = self.on.film();
        let note = step.note.clone().filter(|n| !n.is_empty());
        if film.is_none() && note.is_some() {
            return failed(NO_FILM);
        }
        if let Some(film) = film.filter(|_| step.kind != "stop") {
            let for_words = !step.target.is_empty() || !step.text.is_empty();
            film.step(film::budget(&step.kind, note.is_some(), for_words), note);
            let result = self.step(step, raw, end);
            if result["ok"] != true {
                film.unsaid();
            }
            return result;
        }
        self.step(step, raw, end)
    }

    /// Films from here on, its first picture there before anything else happens.
    fn record(&mut self, step: &Step, end: Instant) -> Value {
        if let Err(away) = self.local() {
            return away;
        }
        if let Err(e) = self.on.record() {
            return failed(&e);
        }
        if let Some(film) = self.on.film() {
            film.step(
                film::budget("record", step.note.is_some(), false),
                step.note.clone(),
            );
        }
        let until = (Instant::now() + SETTLE).min(end);
        while Instant::now() < until && !self.on.film().is_some_and(|f| f.rolls()) {
            std::thread::sleep(POLL);
        }
        ok("")
    }

    fn step(&mut self, step: &Step, raw: &Value, end: Instant) -> Value {
        match step.kind.as_str() {
            "stop" => match self.on.stop().and_then(|f| told(&f, &step.path)) {
                Ok(said) => ok(&said),
                Err(e) => failed(&e),
            },
            "point" => match self.pointed(&format!(
                "point({}, {})",
                // No target puts the page back.
                json!(Some(&step.target).filter(|t| !t.is_empty())),
                json!(step.text)
            )) {
                Some(v) if v["ok"] == true => ok(""),
                Some(v) => {
                    let mut error = format!("\"{}\" is not on the page", step.target);
                    // The words of a site the user is signed in to stay there.
                    if self.local().is_ok() {
                        let seen: Vec<&str> = v["seen"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|w| w.as_str())
                            .collect();
                        error = format!("{error}. It shows: {}", seen.join(" · "));
                    }
                    failed(&error)
                }
                None => failed("the page did not answer"),
            },
            "open" => match step.text.parse::<Url>() {
                Ok(url) if is_local(&url) => from(self.open(&step.text, end)),
                _ => failed(NOT_HERE),
            },
            "size" => {
                let Some(size) = Size::named(&step.text) else {
                    return failed("size is desktop, wide, large, tablet, phone or fit");
                };
                self.on.resize(size);
                self.settle(SETTLE);
                ok("")
            }
            "wait" => self.wait(step, end),
            other => {
                if let Err(away) = self.local() {
                    return away;
                }
                match other {
                    "back" => {
                        self.eval("(history.back(), {})");
                        std::thread::sleep(POLL * 4);
                        from(self.landed(end))
                    }
                    "reload" => {
                        self.eval("leave(null)");
                        from(self.landed(end))
                    }
                    "screenshot" => self.shot(step),
                    "click" | "type" | "press" | "select" | "hover" | "scroll" | "read"
                    | "eval" | "logs" | "upload" => self.act(raw, end),
                    _ => failed(&format!("no step \"{other}\"")),
                }
            }
        }
    }

    fn act(&mut self, raw: &Value, end: Instant) -> Value {
        let answer = self
            .eval(&format!("act({raw})"))
            .unwrap_or_else(|| failed("the page did not answer"));
        if answer["wait"] != true {
            return answer;
        }
        let longest = (Instant::now() + Duration::from_secs(20)).min(end);
        while Instant::now() < longest {
            if let Some(v) =
                self.eval("({ answer: page.answer?.ready ? page.answer.result : null })")
            {
                if !v["answer"].is_null() {
                    return v["answer"].clone();
                }
            }
            std::thread::sleep(POLL);
        }
        failed("it was still running after 20 s")
    }

    fn wait(&mut self, step: &Step, end: Instant) -> Value {
        let words = if step.target.is_empty() {
            &step.text
        } else {
            &step.target
        };
        if words.is_empty() {
            let ms = Duration::from_millis(step.ms.clamp(50, MAX_WAIT_MS));
            std::thread::sleep(ms.min(end.saturating_duration_since(Instant::now())));
            return ok("");
        }
        if let Err(away) = self.local() {
            return away;
        }
        let ms = if step.ms == 0 {
            10_000
        } else {
            step.ms.min(MAX_WAIT_MS)
        };
        let until = (Instant::now() + Duration::from_millis(ms)).min(end);
        loop {
            if self
                .eval(&format!("({{ has: has({}) }})", json!(words)))
                .is_some_and(|v| v["has"] == true)
            {
                return ok("");
            }
            if Instant::now() >= until {
                return failed(&format!("\"{words}\" did not show within {} s", ms / 1000));
            }
            std::thread::sleep(POLL * 3);
        }
    }

    fn shot(&self, step: &Step) -> Value {
        // What just opened finishes arriving.
        std::thread::sleep(Duration::from_millis(250));
        let area = self
            .eval(&format!("boxOf({})", json!(step.target)))
            .unwrap_or_else(|| failed("the page did not answer"));
        if area["ok"] != true {
            return area;
        }
        let at = |key: &str| area[key].as_f64().unwrap_or(0.0);
        let area = (
            at("x"),
            at("y"),
            at("width").max(1.0),
            at("height").max(1.0),
        );
        let taken = (|| {
            let looked = shot_file("jpg")?;
            let width = LOOKED_AT.min(area.2 * 2.0);
            self.on.picture(area, width, &looked)?;
            if !step.path.is_empty() {
                let width = KEPT.min(area.2 * 2.0);
                self.on.picture(area, width, &step.path)?;
            }
            Ok::<_, String>(looked)
        })();
        match taken {
            Ok(file) => json!({ "ok": true, "image": file }),
            Err(e) => failed(&e),
        }
    }
}

fn ok(text: &str) -> Value {
    json!({ "ok": true, "text": text })
}
fn failed(error: &str) -> Value {
    json!({ "ok": false, "error": error })
}
fn from(result: Result<(), String>) -> Value {
    result.map_or_else(|e| failed(&e), |()| ok(""))
}

/// A picture on its way to the agent, in a folder of the user's own; whoever reads it removes it.
fn shot_file(ext: &str) -> Result<String, String> {
    use std::os::unix::fs::DirBuilderExt;
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = crate::store::data_dir().join("shots");
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir)
        .map_err(|e| e.to_string())?;
    let n = N.fetch_add(1, Ordering::Relaxed);
    let file = dir.join(format!("{}-{n}.{ext}", std::process::id()));
    Ok(file.to_string_lossy().into_owned())
}

/// What `Surface::picture` is in WebKit, which draws it anew at that size, even with the page out of sight.
#[cfg(target_os = "macos")]
fn snapshot(
    app: &AppHandle,
    webview: &Webview,
    label: &str,
    area: (f64, f64, f64, f64),
    width: f64,
    file: &str,
) -> Result<(), String> {
    use block2::RcBlock;
    use objc2::encode::{Encode, Encoding};
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use tauri::Manager;

    /// Core Graphics' rectangle, laid out as AppKit takes it.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Area([f64; 4]);
    // SAFETY: four doubles, as `CGRect { origin: { x, y }, size: { width, height } }`.
    unsafe impl Encode for Area {
        const ENCODING: Encoding = Encoding::Struct(
            "CGRect",
            &[
                Encoding::Struct("CGPoint", &[Encoding::Double, Encoding::Double]),
                Encoding::Struct("CGSize", &[Encoding::Double, Encoding::Double]),
            ],
        );
    }

    let zoom = browser::zoom_of(app, label);
    let scale = app
        .get_window("main")
        .and_then(|w| w.scale_factor().ok())
        .unwrap_or(2.0);
    let png = file.to_lowercase().ends_with(".png");
    let (tx, rx) = mpsc::channel::<Option<Vec<u8>>>();
    webview
        .with_webview(move |platform| {
            let view = platform.inner().cast::<AnyObject>();
            let handler = RcBlock::new(move |image: *mut AnyObject, _: *mut AnyObject| {
                // SAFETY: AppKit's own image, read in its callback on the main thread.
                let _ = tx.send(unsafe { encoded(image, png) });
            });
            // SAFETY: `inner` is the page's live WKWebView, used on the main thread.
            unsafe {
                let Some(view) = view.as_ref() else { return };
                let config: Retained<AnyObject> = msg_send![class!(WKSnapshotConfiguration), new];
                let rect = Area([area.0, area.1, area.2, area.3].map(|v| v * zoom));
                let _: () = msg_send![&config, setRect: rect];
                let points: Retained<AnyObject> =
                    msg_send![class!(NSNumber), numberWithDouble: (width / scale).round()];
                let _: () = msg_send![&config, setSnapshotWidth: &*points];
                let _: () = msg_send![
                    view,
                    takeSnapshotWithConfiguration: &*config,
                    completionHandler: &*handler
                ];
            }
        })
        .map_err(|e| e.to_string())?;
    let bytes = rx
        .recv_timeout(Duration::from_secs(6))
        .ok()
        .flatten()
        .ok_or("the page could not be pictured")?;
    std::fs::write(file, bytes).map_err(|e| format!("{file}: {e}"))
}

/// An `NSImage` as a file's bytes.
///
/// # Safety
/// `image` is null or a live `NSImage`.
#[cfg(target_os = "macos")]
unsafe fn encoded(image: *mut objc2::runtime::AnyObject, png: bool) -> Option<Vec<u8>> {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    const JPEG: usize = 3;
    const PNG: usize = 4;
    let image = image.as_ref()?;
    let tiff: Option<Retained<AnyObject>> = msg_send![image, TIFFRepresentation];
    let bitmap: Option<Retained<AnyObject>> =
        msg_send![class!(NSBitmapImageRep), imageRepWithData: &*tiff?];
    let options: Retained<AnyObject> = msg_send![class!(NSDictionary), dictionary];
    let kind = if png { PNG } else { JPEG };
    let data: Option<Retained<AnyObject>> =
        msg_send![&*bitmap?, representationUsingType: kind, properties: &*options];
    let data = data?;
    let length: usize = msg_send![&data, length];
    let bytes: *const std::ffi::c_void = msg_send![&data, bytes];
    (!bytes.is_null()).then(|| std::slice::from_raw_parts(bytes.cast::<u8>(), length).to_vec())
}

#[cfg(not(target_os = "macos"))]
fn snapshot(
    _: &AppHandle,
    _: &Webview,
    _: &str,
    _: (f64, f64, f64, f64),
    _: f64,
    _: &str,
) -> Result<(), String> {
    Err("pictures of a page need macOS".into())
}

/// One agent at a time in a page.
fn turn(label: &str) -> Arc<Mutex<()>> {
    static TURNS: Mutex<Option<HashMap<String, Arc<Mutex<()>>>>> = Mutex::new(None);
    let mut all = TURNS.lock().unwrap_or_else(|e| e.into_inner());
    all.get_or_insert_default()
        .entry(label.to_string())
        .or_default()
        .clone()
}

/// Runs `steps` in page `id` (opened on `url`), first taking it to `to`. Stops at the first
/// step that fails: `{steps, url, title, errors, asked, left}`, `away` when the page is on a
/// site an agent may not work in.
#[tauri::command]
pub async fn browser_drive(
    app: AppHandle,
    id: String,
    url: String,
    to: Option<String>,
    steps: Vec<Value>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || drive(app, &id, &url, to, &steps))
        .await
        .map_err(|e| e.to_string())?
}

fn drive(
    app: AppHandle,
    id: &str,
    url: &str,
    to: Option<String>,
    steps: &[Value],
) -> Result<Value, String> {
    let end = Instant::now() + BUDGET;
    let label = browser::label_for(id).ok_or("bad page id")?;
    let far = |u: &str| !u.parse::<Url>().is_ok_and(|u| is_local(&u));
    if far(to.as_deref().unwrap_or(url)) && steps.iter().any(|s| s["do"] != "point") {
        return Err(NOT_HERE.into());
    }
    let turn = turn(&label);
    let _turn = turn.lock().unwrap_or_else(|e| e.into_inner());
    let on = match chrome::serves(url) {
        true => Surface::Chrome(chrome::Work::begin(
            chrome::of(&app),
            &chrome::profile(),
            &label,
            url,
        )?),
        false => Surface::Web(browser::Work::begin(&app, &label, url)?, label),
    };
    run(on, url, to, steps, end)
}

fn run(
    on: Surface,
    url: &str,
    to: Option<String>,
    steps: &[Value],
    end: Instant,
) -> Result<Value, String> {
    let fresh = on.fresh();
    let mut page = Page {
        on,
        said: 0,
        asked: vec![],
        errors: vec![],
    };
    let mut done: Vec<Value> = vec![];

    let first = page.settle(if fresh { LOAD } else { SETTLE });
    let on = first.as_ref().and_then(|v| v["url"].as_str());
    // A page just made is already on its way to its own address.
    let there = |to: &str| on.is_some_and(|on| same_page(on, to));
    let mut ran = true;
    if let Some(to) = to.filter(|to| !there(to)) {
        let result = from(page.open(&to, end));
        ran = result["ok"] == true;
        if !ran {
            done.push(result);
        }
    } else if on.is_none_or(|on| on == "about:blank") {
        let result = from(page.open(url, end));
        ran = result["ok"] == true;
        if !ran {
            done.push(result);
        }
    }

    let mut left = steps.len();
    if ran {
        for raw in steps {
            if Instant::now() >= end {
                break;
            }
            let step: Step = serde_json::from_value(raw.clone()).map_err(|e| e.to_string())?;
            let result = page.filmed(&step, raw, end);
            left -= 1;
            let fine = result["ok"] == true;
            done.push(result);
            if !fine {
                break;
            }
            if !matches!(step.kind.as_str(), "read" | "logs" | "screenshot" | "stop") {
                page.settle(SETTLE);
            }
        }
    }
    if let Some(film) = page.on.film() {
        film.rest();
    }
    let now = page.settle(Duration::ZERO).unwrap_or_default();
    let away = done.last().and_then(|r| r.get("away")).cloned();
    page.errors.truncate(ERRORS);
    let mut answer = json!({
        "asked": page.asked,
        "errors": page.errors,
        "left": left,
        "opened": ran,
        "steps": done,
        "title": now["title"],
        "url": now["url"],
    });
    // A site's own title and address are the user's, not the agent's to read.
    if let Some(away) = away {
        let host = away
            .as_str()
            .and_then(|u| u.parse::<Url>().ok())
            .map(|u| u.origin().ascii_serialization());
        answer["away"] = json!(host);
    }
    let here = answer["url"].as_str().and_then(|u| u.parse::<Url>().ok());
    if !here.is_some_and(|u| is_local(&u)) {
        for key in ["asked", "errors", "title", "url"] {
            answer[key] = Value::Null;
        }
    }
    if let Some(steps) = answer["steps"].as_array_mut() {
        for step in steps {
            if let Some(step) = step.as_object_mut() {
                step.remove("away");
            }
        }
    }
    Ok(answer)
}

/// The same address, written with or without its last slash.
fn same_page(a: &str, b: &str) -> bool {
    match (a.parse::<Url>(), b.parse::<Url>()) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_agent_works_in_this_macs_pages_only() {
        for (url, ok) in [
            ("http://localhost:5173/a", true),
            ("https://app.localhost/", true),
            ("http://127.0.0.1:80/", true),
            ("http://[::1]:3000/", true),
            ("http://0.0.0.0:3000/", true),
            ("https://localhost.evil.com/", false),
            ("http://127.0.0.1.evil.com/", false),
            ("http://10.0.0.2/", false),
            ("https://claude.ai/", false),
            ("about:blank", false),
        ] {
            assert_eq!(is_local(&url.parse().unwrap()), ok, "{url}");
        }
    }

    #[test]
    fn a_server_that_is_not_there_is_known_at_once() {
        assert!(!answers(&"http://localhost:1/".parse().unwrap()));
    }

    #[test]
    fn a_call_reaches_the_page_as_data() {
        let js = script(
            0.5,
            &format!("point({}, \"\")", json!("\"); alert(1); (\"")),
        );
        assert!(js.contains("page.zoom = 0.5"));
        assert!(js.ends_with("return point(\"\\\"); alert(1); (\\\"\", \"\")\n})()"));
    }

    #[test]
    fn an_address_is_the_same_with_its_slash() {
        assert!(same_page("http://localhost:3000/", "http://localhost:3000"));
        assert!(!same_page(
            "http://localhost:3000/a",
            "http://localhost:3000"
        ));
    }

    #[test]
    fn a_step_keeps_what_the_page_reads() {
        let raw = json!({ "do": "click", "target": "Save", "double": true });
        let step: Step = serde_json::from_value(raw).unwrap();
        assert_eq!(
            (step.kind.as_str(), step.target.as_str()),
            ("click", "Save")
        );
        assert_eq!(step.rest["double"], true);
    }

    /// The agent's own steps in this Mac's Chrome: `cargo test drive -- --ignored`.
    #[test]
    #[ignore = "starts Chrome"]
    fn an_agent_works_in_chrome() {
        let url = chrome::tests::serve();
        let profile = std::env::temp_dir().join("logit-drive-test");
        let _ = std::fs::remove_dir_all(&profile);
        let shot = std::env::temp_dir().join("logit-drive-test.png");
        let chrome = std::sync::Arc::new(chrome::Chrome::default());
        let work = chrome::Work::begin(chrome.clone(), &profile, "a", &url).unwrap();
        let steps = [
            json!({ "do": "read" }),
            json!({ "do": "click", "target": "Pay" }),
            json!({ "do": "type", "target": "input", "text": "Nathan" }),
            json!({ "do": "select", "target": "select", "text": "Two" }),
            json!({ "do": "screenshot", "path": shot }),
            json!({ "do": "size", "text": "tablet" }),
            json!({ "do": "point", "target": "hit", "text": "Here." }),
            json!({ "do": "read" }),
        ];
        let end = Instant::now() + Duration::from_secs(40);
        let said = run(Surface::Chrome(work), &url, None, &steps, end).unwrap();
        println!("{said:#}");
        assert_eq!(said["left"], 0);
        let steps = said["steps"].as_array().unwrap();
        assert!(steps.iter().all(|s| s["ok"] == true));
        let read = steps.last().unwrap().to_string();
        assert!(read.contains("hit") && read.contains("Nathan") && read.contains("Two"));
        let picture = std::fs::read(&shot).unwrap();
        let wide = u32::from_be_bytes(picture[16..20].try_into().unwrap());
        assert!(wide >= 1240, "{wide}");
        chrome.leave();
        let _ = std::fs::remove_dir_all(&profile);
        let _ = std::fs::remove_file(&shot);
    }

    /// A film of the same page, over two calls: `cargo test drive -- --ignored`.
    #[test]
    #[ignore = "starts Chrome"]
    fn an_agent_films_what_it_does() {
        let url = chrome::tests::serve();
        let profile = std::env::temp_dir().join("logit-film-test");
        let _ = std::fs::remove_dir_all(&profile);
        let clip = std::env::temp_dir().join("logit-film-test.mp4");
        let _ = std::fs::remove_file(&clip);
        let chrome = Arc::new(chrome::Chrome::default());
        let call = |steps: &[Value]| {
            let work = chrome::Work::begin(chrome.clone(), &profile, "a", &url).unwrap();
            let end = Instant::now() + Duration::from_secs(40);
            let said = run(Surface::Chrome(work), &url, None, steps, end).unwrap();
            println!("{said:#}");
            said
        };
        let early = call(&[json!({ "do": "click", "target": "Pay", "note": "You pay." })]);
        assert_eq!(early["steps"][0]["error"], NO_FILM);
        call(&[
            json!({ "do": "record", "note": "The form is empty." }),
            json!({ "do": "type", "target": "input", "text": "Ada", "note": "You write a name." }),
            json!({ "do": "click", "target": "Nowhere", "note": "This never happens." }),
        ]);
        // The agent thinks: none of it is in the film.
        std::thread::sleep(Duration::from_secs(5));
        let said = call(&[
            json!({ "do": "select", "target": "select", "text": "Two", "note": "You pick the second one." }),
            json!({ "do": "stop", "path": clip }),
        ]);
        let said = said["steps"][1]["text"].as_str().unwrap();
        let step: Value = serde_json::from_str(&said[said.find('{').unwrap()..]).unwrap();
        let notes: Vec<crate::blocks::ClipNote> =
            serde_json::from_value(step["notes"].clone()).unwrap();
        assert_eq!(notes.len(), 3, "{notes:?}");
        assert!(notes[0].at < 0.01 && notes.windows(2).all(|w| w[1].at > w[0].at));
        let length = film::length(&clip).unwrap();
        assert!(length > notes[2].at && length < 5.0, "{length}");
        chrome.leave();
        let _ = std::fs::remove_dir_all(&profile);
        let _ = std::fs::remove_file(&clip);
    }
}
