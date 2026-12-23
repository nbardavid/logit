//! The right panel's browser: native child webviews of the main window, one per open page,
//! laid over a placeholder the webview positions. Pages are the open web: no capability
//! names them, so Tauri refuses any command from them.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, State, Url, WebviewBuilder,
    WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;

/// Pages kept alive at once; past that, the least recently shown is closed (and made again
/// when its tab comes back).
const MAX_LIVE: usize = 6;
/// Safari has sent this frozen WebKit version in its user agent for years.
const FROZEN_WEBKIT: &str = "605.1.15";

/// Safari's own user agent for `safari_version` ("26.6.2"): Google refuses its sign-in to
/// anything that reads like an embedded webview.
pub fn safari_user_agent(safari_version: &str) -> String {
    let digits = |s: &&str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let mut parts = safari_version.split('.');
    let version = match parts.next().filter(digits) {
        Some(major) => format!("{major}.{}", parts.next().filter(digits).unwrap_or("0")),
        None => "18.0".to_string(),
    };
    format!(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/{FROZEN_WEBKIT} (KHTML, like Gecko) Version/{version} Safari/{FROZEN_WEBKIT}"
    )
}

/// The `<string>` right after `<key>{key}</key>` in an XML property list.
pub fn plist_string(xml: &str, key: &str) -> Option<String> {
    let tag = format!("<key>{key}</key>");
    let rest = &xml[xml.find(&tag)? + tag.len()..];
    let start = rest.find("<string>")? + "<string>".len();
    if rest[..start].contains("<key>") {
        return None;
    }
    let end = rest[start..].find("</string>")?;
    Some(rest[start..start + end].to_string())
}

pub(crate) fn user_agent() -> String {
    let xml =
        std::fs::read_to_string("/Applications/Safari.app/Contents/Info.plist").unwrap_or_default();
    safari_user_agent(&plist_string(&xml, "CFBundleShortVersionString").unwrap_or_default())
}

/// What a page may load: the web, and the `about:`, `blob:` and `data:` frames pages build
/// themselves. Never `file:`, `javascript:`, or the app itself (its own origins and the dev
/// server's), which Tauri would treat as local and let call the app's commands.
pub fn allowed(url: &Url) -> bool {
    let app = url.scheme() == "tauri"
        || url.host_str() == Some("tauri.localhost")
        || (url.host_str() == Some("localhost") && url.port() == Some(1420));
    !app && matches!(url.scheme(), "http" | "https" | "about" | "blob" | "data")
}

/// Sign-in flows that need a popup of their own (`window.opener`); every other new window
/// goes to the default browser.
pub fn opens_as_popup(url: &Url) -> bool {
    match url.host_str() {
        Some("accounts.google.com" | "appleid.apple.com") => true,
        Some("claude.ai") => ["/login", "/oauth", "/auth"]
            .iter()
            .any(|p| url.path().starts_with(p)),
        _ => false,
    }
}

/// Whether the pointer (`cursor`, desktop physical pixels) is over a page laid at `page`
/// (x, y, width, height in the window content's logical pixels), the content starting at
/// `origin` (desktop physical pixels) at `scale`.
pub fn pointer_in_page(
    cursor: (f64, f64),
    origin: (f64, f64),
    scale: f64,
    page: (f64, f64, f64, f64),
) -> bool {
    let x = (cursor.0 - origin.0) / scale;
    let y = (cursor.1 - origin.1) / scale;
    x >= page.0 && x < page.0 + page.2 && y >= page.1 && y < page.1 + page.3
}

/// A panel page's webview (not a sign-in popup's).
pub fn is_page(label: &str) -> bool {
    label.starts_with("browser-") && !label.starts_with("browser-popup-")
}

/// The webview label for a page id the app chose (`[a-z0-9-]`, 1 to 40 characters).
pub fn label_for(id: &str) -> Option<String> {
    let ok = !id.is_empty()
        && id.len() <= 40
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    ok.then(|| format!("browser-{id}"))
}

/// Where a page sits, in logical pixels from the window content's top left.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// How a page is drawn in the panel.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Size {
    /// A laptop's screen beside a browser's sidebar, whole, scaled down to the panel.
    Desktop,
    /// The laptop's whole screen.
    Wide,
    /// A large monitor's.
    Large,
    Tablet,
    Phone,
    /// As wide as the panel, at its real size.
    Fit,
}

/// Room kept around a tablet or a phone.
const AROUND: f64 = 16.0;

impl Size {
    pub fn named(name: &str) -> Option<Size> {
        match name {
            "desktop" => Some(Size::Desktop),
            "wide" => Some(Size::Wide),
            "large" => Some(Size::Large),
            "tablet" => Some(Size::Tablet),
            "phone" => Some(Size::Phone),
            "fit" => Some(Size::Fit),
            _ => None,
        }
    }

    /// A page of this Mac's servers is work in progress, seen whole; the web reads at its size.
    fn first(url: &Url) -> Size {
        match crate::drive::is_local(url) {
            true => Size::Desktop,
            false => Size::Fit,
        }
    }

    /// The screen the page believes it is on; None: the panel itself.
    pub fn screen(self) -> Option<(f64, f64)> {
        match self {
            Size::Desktop => Some((1240.0, 1000.0)),
            Size::Wide => Some((1440.0, 900.0)),
            Size::Large => Some((1920.0, 1080.0)),
            Size::Tablet => Some((820.0, 1180.0)),
            Size::Phone => Some((390.0, 844.0)),
            Size::Fit => None,
        }
    }

    pub fn is_mobile(self) -> bool {
        matches!(self, Size::Tablet | Size::Phone)
    }

    /// Where the page goes in the panel's `space`, and its zoom: whole, never enlarged, in
    /// the middle.
    pub fn laid(self, space: Bounds) -> (Bounds, f64) {
        let Some(screen) = self.screen() else {
            return (space, 1.0);
        };
        let around = if self.is_mobile() { AROUND } else { 0.0 };
        let room = (space.width - around * 2.0, space.height - around * 2.0);
        let zoom = (room.0 / screen.0).min(room.1 / screen.1).clamp(0.1, 1.0);
        let (width, height) = ((screen.0 * zoom).round(), (screen.1 * zoom).round());
        let at = Bounds {
            x: space.x + ((space.width - width) / 2.0).round(),
            y: space.y + ((space.height - height) / 2.0).round(),
            width,
            height,
        };
        (at, zoom)
    }

    /// Out of sight, for a page an agent works in while it is not on screen: beside the window,
    /// not hidden, or WebKit would stop drawing it.
    pub fn aside(self) -> Bounds {
        let (width, height) = self.screen().unwrap_or((1240.0, 1000.0));
        Bounds {
            x: -20_000.0,
            y: 0.0,
            width,
            height,
        }
    }
}

impl Bounds {
    fn rect(self) -> Rect {
        Rect {
            position: LogicalPosition::new(self.x, self.y).into(),
            size: LogicalSize::new(self.width.max(1.0), self.height.max(1.0)).into(),
        }
    }
}

/// The live pages (label and the URL each was opened on, least recently shown first), and a
/// lock held across a whole show or hide-all so one never lands in the middle of the other.
#[derive(Default)]
pub struct Browsers {
    live: Mutex<Vec<(String, String)>>,
    order: Mutex<()>,
    /// The page on screen, if any: the pointer watch looks at that one.
    shown: Mutex<Option<String>>,
    /// How each page is drawn, by label.
    views: Mutex<HashMap<String, View>>,
}

struct View {
    size: Size,
    /// The panel's space, once the page was on screen.
    space: Option<Bounds>,
    zoom: f64,
    /// Agents at work in it now.
    working: u32,
}

/// The zoom page `label` is drawn at.
pub fn zoom_of(app: &AppHandle, label: &str) -> f64 {
    let browsers = app.state::<Browsers>();
    let views = views(&browsers);
    views.get(label).map_or(1.0, |v| v.zoom)
}

fn views(browsers: &Browsers) -> std::sync::MutexGuard<'_, HashMap<String, View>> {
    browsers.views.lock().unwrap_or_else(|e| e.into_inner())
}

fn on_screen(browsers: &Browsers, label: &str) -> bool {
    let shown = browsers.shown.lock().unwrap_or_else(|e| e.into_inner());
    shown.as_deref() == Some(label)
}

/// Lays `webview` where its view says: in the panel's space while on screen, else aside.
fn lay(browsers: &Browsers, webview: &tauri::Webview) -> Result<(), String> {
    let label = webview.label();
    let shown = on_screen(browsers, label);
    let (bounds, zoom) = {
        let mut views = views(browsers);
        let Some(view) = views.get_mut(label) else {
            return Ok(());
        };
        let (bounds, zoom) = match view.space.filter(|_| shown) {
            Some(space) => view.size.laid(space),
            None => (view.size.aside(), 1.0),
        };
        view.zoom = zoom;
        (bounds, zoom)
    };
    webview
        .set_bounds(bounds.rect())
        .map_err(|e| e.to_string())?;
    webview.set_zoom(zoom).map_err(|e| e.to_string())
}

#[derive(Clone, Serialize)]
struct Sized {
    id: String,
    size: Size,
}

/// Draws page `label` at `size`, and tells the window (its bar shows it).
pub fn resize(app: &AppHandle, label: &str, size: Size) {
    let browsers = app.state::<Browsers>();
    if let Some(view) = views(&browsers).get_mut(label) {
        view.size = size;
    }
    if let Some(webview) = app.get_webview(label) {
        let _ = lay(&browsers, &webview);
    }
    let id = id_of(label);
    let _ = app.emit_to("main", "browser-size", Sized { id, size });
}

#[tauri::command(async)]
pub fn browser_size(app: AppHandle, id: String, size: Size) -> Result<(), String> {
    let label = label_for(&id).ok_or("bad page id")?;
    let chrome = crate::chrome::of(&app);
    match chrome.has(&label) {
        true => chrome.resize(&label, size),
        false => resize(&app, &label, size),
    }
    Ok(())
}

/// An agent at work in a page: made if needed, and drawn even while it is not on screen. Once
/// the last one is done, a page not on screen hides again.
pub struct Work {
    pub app: AppHandle,
    pub webview: tauri::Webview,
    /// The page was made for it.
    pub fresh: bool,
}

impl Work {
    pub fn begin(app: &AppHandle, label: &str, url: &str) -> Result<Work, String> {
        let parsed = page_url(url)?;
        let browsers = app.state::<Browsers>();
        let _order = browsers.order.lock().unwrap_or_else(|e| e.into_inner());
        let fresh = app.get_webview(label).is_none();
        if fresh {
            let size = Size::first(&parsed);
            create(app, label, parsed, size.aside())?;
        }
        let webview = app.get_webview(label).ok_or("the page did not open")?;
        if let Some(view) = views(&browsers).get_mut(label) {
            view.working += 1;
        }
        if !on_screen(&browsers, label) {
            lay(&browsers, &webview)?;
            webview.show().map_err(|e| e.to_string())?;
        }
        keep(app, &browsers, label, url);
        Ok(Work {
            app: app.clone(),
            webview,
            fresh,
        })
    }
}

impl Drop for Work {
    fn drop(&mut self) {
        let browsers = self.app.state::<Browsers>();
        let _order = browsers.order.lock().unwrap_or_else(|e| e.into_inner());
        let label = self.webview.label();
        let still = views(&browsers).get_mut(label).is_some_and(|v| {
            v.working = v.working.saturating_sub(1);
            v.working > 0
        });
        if !still && !on_screen(&browsers, label) {
            let _ = hide_page(&self.webview);
        }
    }
}

/// Off the screen: hidden, or aside while an agent works in it.
fn put_away(browsers: &Browsers, webview: &tauri::Webview) -> Result<(), String> {
    let working = views(browsers)
        .get(webview.label())
        .is_some_and(|v| v.working > 0);
    if !working {
        return hide_page(webview);
    }
    resign(webview)?;
    lay(browsers, webview)
}

/// Page `label` is the last used; the ones used longest ago go past `MAX_LIVE`, never one an
/// agent works in.
fn keep(app: &AppHandle, browsers: &Browsers, label: &str, url: &str) {
    let busy: Vec<String> = views(browsers)
        .iter()
        .filter(|(_, v)| v.working > 0)
        .map(|(l, _)| l.clone())
        .collect();
    let evicted = {
        let mut list = live(browsers);
        list.retain(|(l, _)| l != label);
        list.push((label.to_string(), url.to_string()));
        evict(&mut list, &busy)
    };
    for label in evicted {
        views(browsers).remove(&label);
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.close();
        }
    }
}

/// Takes the pages to close out of `list` (least recent first).
fn evict(list: &mut Vec<(String, String)>, busy: &[String]) -> Vec<String> {
    let mut out = vec![];
    let mut at = 0;
    while list.len() > MAX_LIVE && at + 1 < list.len() {
        if busy.contains(&list[at].0) {
            at += 1;
        } else {
            out.push(list.remove(at).0);
        }
    }
    out
}

/// A web page's address, never the app itself.
fn page_url(url: &str) -> Result<Url, String> {
    let parsed: Url = url.parse().map_err(|_| "bad url")?;
    if !matches!(parsed.scheme(), "http" | "https") || !allowed(&parsed) {
        return Err("only web pages open here".into());
    }
    Ok(parsed)
}

fn set_shown(browsers: &Browsers, label: Option<String>) {
    *browsers.shown.lock().unwrap_or_else(|e| e.into_inner()) = label;
}

/// Where the pointer is, against the page on screen. None when there is no page to be over.
fn over_page(app: &AppHandle) -> Option<bool> {
    let label = app
        .state::<Browsers>()
        .shown
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()?;
    let page = app.get_webview(&label)?;
    let window = app.get_window("main")?;
    let scale = window.scale_factor().ok()?;
    let origin = window.inner_position().ok()?;
    let cursor = window.cursor_position().ok()?;
    let bounds = page.bounds().ok()?;
    let at = bounds.position.to_logical::<f64>(scale);
    let size = bounds.size.to_logical::<f64>(scale);
    Some(pointer_in_page(
        (cursor.x, cursor.y),
        (f64::from(origin.x), f64::from(origin.y)),
        scale,
        (at.x, at.y, size.width, size.height),
    ))
}

/// Tells the app's own webview to ignore mouse moves (WebKit's `_setIgnoresMouseMoveEvents:`,
/// guarded). Under a page it still gets them and sets its own cursor, so the two webviews
/// fight over it and the cursor flickers (wry#1763; WebKit fixed it upstream in 2026).
#[cfg(target_os = "macos")]
fn ignore_mouse_moves(app: &AppHandle, on: bool) {
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{msg_send, sel};
    let Some(main) = app.get_webview("main") else {
        return;
    };
    let _ = main.with_webview(move |platform| {
        let view = platform.inner().cast::<AnyObject>();
        if view.is_null() {
            return;
        }
        // SAFETY: `inner` is the main window's live WKWebView, used on the main thread.
        unsafe {
            let view = &*view;
            let known: Bool =
                msg_send![view, respondsToSelector: sel!(_setIgnoresMouseMoveEvents:)];
            if known.as_bool() {
                let _: () = msg_send![view, _setIgnoresMouseMoveEvents: Bool::new(on)];
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn ignore_mouse_moves(_app: &AppHandle, _on: bool) {}

/// Every 50ms while the app runs: the app's webview ignores mouse moves exactly while the
/// pointer is over the page on screen.
fn watch_pointer(app: AppHandle) {
    let mut ignoring = false;
    loop {
        std::thread::sleep(std::time::Duration::from_millis(50));
        let over = over_page(&app).unwrap_or(false);
        if over != ignoring {
            ignore_mouse_moves(&app, over);
            ignoring = over;
        }
    }
}

static WATCH: std::sync::Once = std::sync::Once::new();

#[derive(Clone, Serialize)]
struct Title {
    id: String,
    title: String,
}

#[derive(Clone, Serialize)]
struct Loaded {
    id: String,
}

/// Where a page is now, as it starts loading and once loaded (the address bar follows it).
#[derive(Clone, Serialize)]
struct At {
    id: String,
    url: String,
}

pub fn id_of(label: &str) -> String {
    label.strip_prefix("browser-").unwrap_or(label).to_string()
}

static POPUPS: AtomicU32 = AtomicU32::new(0);

/// What `window.close()` becomes in a popup: wry ignores the real one.
const CLOSE_SENTINEL: &str = "logit-close";

/// A new window a page asks for: sign-in gets a small popup of its own (so `window.opener`
/// works); any other web link opens in the default browser; anything else is refused.
fn new_window(
    app: &AppHandle,
    url: &Url,
    features: tauri::webview::NewWindowFeatures,
) -> NewWindowResponse<tauri::Wry> {
    if !matches!(url.scheme(), "http" | "https") || !allowed(url) {
        return NewWindowResponse::Deny;
    }
    if !opens_as_popup(url) {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
        return NewWindowResponse::Deny;
    }
    let label = format!("browser-popup-{}", POPUPS.fetch_add(1, Ordering::Relaxed));
    let blank = WebviewUrl::External("about:blank".parse().expect("about:blank"));
    let closer = app.clone();
    let own = label.clone();
    let built = WebviewWindowBuilder::new(app, label, blank)
        .window_features(features)
        .user_agent(&user_agent())
        .title(url.host_str().unwrap_or("Sign in"))
        .initialization_script(format!(
            "window.close = () => {{ location.href = '{CLOSE_SENTINEL}://now' }}"
        ))
        .on_navigation(move |to| {
            if to.scheme() != CLOSE_SENTINEL {
                return allowed(to);
            }
            if let Some(window) = closer.get_webview_window(&own) {
                let _ = window.close();
            }
            false
        })
        .build();
    match built {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => NewWindowResponse::Deny,
    }
}

fn create(app: &AppHandle, label: &str, url: Url, bounds: Bounds) -> Result<(), String> {
    let window = app.get_window("main").ok_or("no main window")?;
    let view = View {
        size: Size::first(&url),
        space: None,
        zoom: 1.0,
        working: 0,
    };
    views(&app.state::<Browsers>()).insert(label.to_string(), view);
    let titles = app.clone();
    let loads = app.clone();
    let popups = app.clone();
    let builder = WebviewBuilder::new(label, WebviewUrl::External(url))
        .user_agent(&user_agent())
        // A page out of sight keeps its timers: an agent may be at work in it.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .initialization_script(include_str!("page/watch.js"))
        .on_navigation(allowed)
        .on_document_title_changed(move |webview, title| {
            let id = id_of(webview.label());
            let _ = titles.emit_to("main", "browser-title", Title { id, title });
        })
        .on_page_load(move |webview, payload| {
            let id = id_of(webview.label());
            let url = payload.url().to_string();
            let _ = loads.emit_to(
                "main",
                "browser-url",
                At {
                    id: id.clone(),
                    url,
                },
            );
            if payload.event() == PageLoadEvent::Finished {
                let _ = loads.emit_to("main", "browser-loaded", Loaded { id });
            }
        })
        .on_new_window(move |url, features| new_window(&popups, &url, features))
        // Made while you work elsewhere: it must not bring the app forward.
        .focused(false);
    window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn live(browsers: &Browsers) -> std::sync::MutexGuard<'_, Vec<(String, String)>> {
    browsers.live.lock().unwrap_or_else(|e| e.into_inner())
}

/// Shows page `id` on `url` at `bounds`, making it if needed. Never takes the keyboard.
#[tauri::command(async)]
pub fn browser_show(
    app: AppHandle,
    browsers: State<'_, Browsers>,
    id: String,
    url: String,
    bounds: Bounds,
) -> Result<(), String> {
    let label = label_for(&id).ok_or("bad page id")?;
    let parsed = page_url(&url)?;
    let _order = browsers.order.lock().unwrap_or_else(|e| e.into_inner());
    let opened_on = live(&browsers)
        .iter()
        .find(|(l, _)| *l == label)
        .map(|(_, u)| u.clone());
    let webview = match app.get_webview(&label).zip(opened_on) {
        Some((webview, on)) => {
            if on != url {
                webview.navigate(parsed).map_err(|e| e.to_string())?;
            }
            webview
        }
        None => {
            create(&app, &label, parsed, bounds)?;
            app.get_webview(&label).ok_or("the page did not open")?
        }
    };
    set_shown(&browsers, Some(label.clone()));
    let size = views(&browsers).get_mut(&label).map(|view| {
        view.space = Some(bounds);
        view.size
    });
    lay(&browsers, &webview)?;
    webview.show().map_err(|e| e.to_string())?;
    if let Some(size) = size {
        let _ = app.emit_to("main", "browser-size", Sized { id, size });
    }
    let watcher = app.clone();
    WATCH.call_once(move || {
        std::thread::spawn(move || watch_pointer(watcher));
    });
    keep(&app, &browsers, &label, &url);
    Ok(())
}

#[tauri::command(async)]
pub fn browser_bounds(
    app: AppHandle,
    browsers: State<'_, Browsers>,
    id: String,
    bounds: Bounds,
) -> Result<(), String> {
    let label = label_for(&id).ok_or("bad page id")?;
    if let Some(view) = views(&browsers).get_mut(&label) {
        view.space = Some(bounds);
    }
    match app.get_webview(&label) {
        Some(webview) if on_screen(&browsers, &label) => lay(&browsers, &webview),
        _ => Ok(()),
    }
}

/// Let WebKit resign first responder before hiding a page. This balances its own
/// Secure Input request without interfering with password fields in other views.
fn hide_page(webview: &tauri::Webview) -> Result<(), String> {
    resign(webview)?;
    webview.hide().map_err(|e| e.to_string())
}

fn resign(webview: &tauri::Webview) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    webview
        .with_webview(|platform| {
            use objc2::runtime::{AnyObject, Bool};
            use objc2::{msg_send, sel};
            // SAFETY: Tauri provides a live WKWebView on the main thread. The window
            // and its current responder are borrowed only for this callback.
            unsafe {
                let Some(view) = platform.inner().cast::<AnyObject>().as_ref() else {
                    return;
                };
                let window: *mut AnyObject = msg_send![view, window];
                let Some(window) = window.as_ref() else {
                    return;
                };
                let responder: *mut AnyObject = msg_send![window, firstResponder];
                let Some(responder) = responder.as_ref() else {
                    return;
                };
                let is_view: Bool = msg_send![responder, respondsToSelector: sel!(isDescendantOf:)];
                if is_view.as_bool() {
                    let inside: Bool = msg_send![responder, isDescendantOf: view];
                    if inside.as_bool() {
                        let _: Bool = msg_send![window, makeFirstResponder: std::ptr::null_mut::<AnyObject>()];
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
    Ok(())
}

#[tauri::command(async)]
pub fn browser_hide(
    app: AppHandle,
    browsers: State<'_, Browsers>,
    id: String,
) -> Result<(), String> {
    let label = label_for(&id).ok_or("bad page id")?;
    let mut shown = browsers.shown.lock().unwrap_or_else(|e| e.into_inner());
    if shown.as_deref() == Some(label.as_str()) {
        *shown = None;
    }
    drop(shown);
    match app.get_webview(&label) {
        Some(webview) => put_away(&browsers, &webview),
        None => Ok(()),
    }
}

/// Hides every page, the one still being made included (Tauri knows it before `live` does).
#[tauri::command(async)]
pub fn browser_hide_all(app: AppHandle, browsers: State<'_, Browsers>) -> Result<(), String> {
    let _order = browsers.order.lock().unwrap_or_else(|e| e.into_inner());
    set_shown(&browsers, None);
    for (label, webview) in app.webviews() {
        if is_page(&label) {
            put_away(&browsers, &webview)?;
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn browser_back(app: AppHandle, id: String) -> Result<(), String> {
    let label = label_for(&id).ok_or("bad page id")?;
    let chrome = crate::chrome::of(&app);
    if chrome.has(&label) {
        chrome.step(&label, -1);
        return Ok(());
    }
    match app.get_webview(&label) {
        Some(webview) => webview.eval("history.back()").map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command(async)]
pub fn browser_forward(app: AppHandle, id: String) -> Result<(), String> {
    let label = label_for(&id).ok_or("bad page id")?;
    let chrome = crate::chrome::of(&app);
    if chrome.has(&label) {
        chrome.step(&label, 1);
        return Ok(());
    }
    match app.get_webview(&label) {
        Some(webview) => webview.eval("history.forward()").map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Takes page `id` to `url`, typed in its address bar: a web page only, never the app itself.
#[tauri::command(async)]
pub fn browser_navigate(app: AppHandle, id: String, url: String) -> Result<(), String> {
    let parsed = page_url(&url)?;
    let label = label_for(&id).ok_or("bad page id")?;
    let chrome = crate::chrome::of(&app);
    if chrome.has(&label) {
        return chrome.navigate(&label, &parsed);
    }
    match app.get_webview(&label) {
        Some(webview) => webview.navigate(parsed).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command(async)]
pub fn browser_reload(app: AppHandle, id: String) -> Result<(), String> {
    let label = label_for(&id).ok_or("bad page id")?;
    let chrome = crate::chrome::of(&app);
    if chrome.has(&label) {
        chrome.reload(&label);
        return Ok(());
    }
    match app.get_webview(&label) {
        Some(webview) => webview.reload().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command(async)]
pub fn browser_close(
    app: AppHandle,
    browsers: State<'_, Browsers>,
    id: String,
) -> Result<(), String> {
    browser_close_many(app, browsers, vec![id])
}

/// Closes pages for good (a closed tab, a removed workspace).
#[tauri::command(async)]
pub fn browser_close_many(
    app: AppHandle,
    browsers: State<'_, Browsers>,
    ids: Vec<String>,
) -> Result<(), String> {
    let labels: Vec<String> = ids.iter().filter_map(|id| label_for(id)).collect();
    live(&browsers).retain(|(l, _)| !labels.contains(l));
    views(&browsers).retain(|l, _| !labels.contains(l));
    let mut shown = browsers.shown.lock().unwrap_or_else(|e| e.into_inner());
    if shown.as_ref().is_some_and(|l| labels.contains(l)) {
        *shown = None;
    }
    drop(shown);
    let chrome = crate::chrome::of(&app);
    for label in labels {
        chrome.close(&label);
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.close();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_agent_reads_like_safari() {
        assert_eq!(
            safari_user_agent("26.6.2"),
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Safari/605.1.15"
        );
        assert!(safari_user_agent("").contains("Version/18.0 Safari/"));
    }

    #[test]
    fn plist_strings_are_read_by_key() {
        let xml = "<dict><key>CFBundleName</key><string>Safari</string>\n\t<key>CFBundleShortVersionString</key>\n\t<string>26.6.2</string></dict>";
        assert_eq!(
            plist_string(xml, "CFBundleShortVersionString").as_deref(),
            Some("26.6.2")
        );
        assert_eq!(plist_string(xml, "Missing"), None);
    }

    #[test]
    fn frames_may_use_about_blob_and_data() {
        for url in [
            "about:blank",
            "about:srcdoc",
            "blob:https://claude.ai/1-2",
            "data:text/html,x",
        ] {
            assert!(allowed(&url.parse().unwrap()), "{url}");
        }
    }

    #[test]
    fn the_app_itself_never_loads_in_a_page() {
        for url in [
            "tauri://localhost/",
            "http://tauri.localhost/",
            "http://localhost:1420/x",
        ] {
            assert!(!allowed(&url.parse().unwrap()), "{url}");
        }
        assert!(allowed(&"http://localhost:3000/".parse().unwrap()));
    }

    #[test]
    fn only_sign_in_opens_a_popup() {
        for (url, popup) in [
            ("https://accounts.google.com/o/oauth2/v2/auth?x=1", true),
            ("https://appleid.apple.com/auth/authorize", true),
            ("https://claude.ai/login?x", true),
            ("https://example.com/docs", false),
            ("https://claude.ai/artifact/abc", false),
        ] {
            assert_eq!(opens_as_popup(&url.parse().unwrap()), popup, "{url}");
        }
    }

    #[test]
    fn the_pointer_is_over_the_page_inside_its_bounds_only() {
        // A page at (800, 120), 600 by 780, in a window at (100, 50) on a 2x screen.
        let page = (800.0, 120.0, 600.0, 780.0);
        let at = |x: f64, y: f64| pointer_in_page((x, y), (100.0, 50.0), 2.0, page);
        assert!(at(100.0 + 2.0 * 900.0, 50.0 + 2.0 * 500.0));
        assert!(!at(100.0 + 2.0 * 700.0, 50.0 + 2.0 * 500.0));
        assert!(!at(100.0 + 2.0 * 900.0, 50.0 + 2.0 * 100.0));
        // The page's right and bottom edges are outside it.
        assert!(!at(100.0 + 2.0 * 1400.0, 50.0 + 2.0 * 500.0));
    }

    const SPACE: Bounds = Bounds {
        x: 700.0,
        y: 100.0,
        width: 640.0,
        height: 876.0,
    };

    #[test]
    fn a_page_shows_its_whole_screen_in_a_narrow_panel() {
        let (at, zoom) = Size::Desktop.laid(SPACE);
        assert_eq!(
            (at.x, at.y, at.width, at.height),
            (700.0, 280.0, 640.0, 516.0)
        );
        assert!((zoom - 640.0 / 1240.0).abs() < 1e-9);
        let wide = Bounds {
            width: 1640.0,
            height: 1000.0,
            ..SPACE
        };
        // Never enlarged, and in the middle.
        let (at, zoom) = Size::Desktop.laid(wide);
        assert_eq!((at.x, at.y, at.width, zoom), (900.0, 100.0, 1240.0, 1.0));
        assert_eq!(Size::Fit.laid(SPACE).1, 1.0);
    }

    #[test]
    fn a_phone_sits_in_the_middle_scaled_only_when_it_must() {
        let (at, zoom) = Size::Phone.laid(SPACE);
        assert_eq!((at.x, at.y), (825.0, 116.0));
        assert_eq!((at.width, at.height, zoom), (390.0, 844.0, 1.0));
        let low = Bounds {
            height: 454.0,
            ..SPACE
        };
        let (at, zoom) = Size::Phone.laid(low);
        assert_eq!((at.width, at.height, zoom), (195.0, 422.0, 0.5));
    }

    #[test]
    fn local_pages_open_whole_the_web_at_its_size() {
        let first = |u: &str| Size::first(&u.parse().unwrap());
        assert_eq!(first("http://localhost:3000/"), Size::Desktop);
        assert_eq!(first("https://claude.ai/artifact/x"), Size::Fit);
    }

    #[test]
    fn a_page_an_agent_works_in_is_never_closed_for_room() {
        let mut list: Vec<_> = (0..8).map(|n| (format!("p{n}"), String::new())).collect();
        assert_eq!(evict(&mut list, &["p0".into()]), ["p1", "p2"]);
        assert_eq!((list.len(), list[0].0.as_str()), (MAX_LIVE, "p0"));
    }

    #[test]
    fn page_labels_are_recognised() {
        assert!(is_page("browser-abc"));
        assert!(!is_page("browser-popup-3"));
        assert!(!is_page("main"));
    }

    #[test]
    fn only_web_urls_load() {
        for (url, ok) in [
            ("https://claude.ai/artifact/x", true),
            ("http://localhost:3000/", true),
            ("file:///etc/passwd", false),
            ("tauri://localhost/", false),
            ("javascript:alert(1)", false),
        ] {
            assert_eq!(allowed(&url.parse().unwrap()), ok, "{url}");
        }
    }

    #[test]
    fn labels_refuse_odd_ids() {
        assert_eq!(label_for("a1b2-c3").as_deref(), Some("browser-a1b2-c3"));
        for id in ["", "../x", "ABC", "a b", &"x".repeat(41)] {
            assert_eq!(label_for(id), None, "{id}");
        }
    }
}
