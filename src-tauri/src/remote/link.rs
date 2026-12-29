//! The host's line to the user's relay. While a relay is set, the host keeps one WebSocket
//! to it, proves its room, and answers each phone
//! connection on it: a handshake per connection, then sealed calls (`calls.rs`).
//!
//! Wire, inside the relay's `{"conn","d"}` frames (`d` is base64):
//! - phone's first frame, clear: `{"hello":{"phone":<b64 static point>,"eph":<b64 point>}}`;
//!   the host's answer, clear: `{"hello":{"eph":<b64 point>}}`. Every frame after is sealed
//!   (`crypto.rs`), phone to host with `to_host`, host to phone with `to_phone`.
//! - phone's first sealed frame: `{"pair":{"token","name"}}` for a new phone; a known phone
//!   may send anything. A phone whose hello also says `"z":1` reads compressed messages: a
//!   sealed plaintext that starts with gzip's first byte is one. Pairing answers `{"paired":{"id"}}`; an unknown phone without a valid
//!   token gets `{"event":"unpaired"}` and the connection is closed.
//! - then `{"id","cmd","args"}` from the phone; `{"id","ok"}` / `{"id","err"}`, chat lines
//!   `{"chan","line"}` from the host, `{"event":"host_list","list"}` when it changes and at
//!   least every 2 s (the phone takes a quiet line for a dead one), and `{"event":"changed"}`
//!   when the catalog or a task page was written: the phone reads them again. What does not
//!   fit in one relay frame goes in parts: `{"id","part"}`… then `{"id","parts":n}` (the
//!   answer is the parts joined, parsed as JSON), or `{"chan","part"}`… then the line's last
//!   piece as `{"chan","line"}`. A phone's call too long for one frame comes the same way:
//!   `{"id","part"}`… then `{"id","parts":n}`, the parts joined being the call's JSON.
//!
//! Nothing here listens: the host only dials out.

use std::collections::HashMap;
use std::io::ErrorKind;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use hmac::{Hmac, KeyInit, Mac};
use p256::SecretKey;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tungstenite::protocol::CloseFrame;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};

use super::calls::{self, Chans};
use super::crypto::{Opener, Sealer};
use super::current;
use super::devices::{self, now_ms, Mobile};
use super::phone::{
    device_name, hello, host_key, known, open_json, pair, refuse, Conn, ConnOut, Stage,
};
use super::{awake, push};
use crate::store;

const MIN_BACKOFF: Duration = Duration::from_secs(1);
const MAX_BACKOFF: Duration = Duration::from_secs(30);
/// How often an idle host looks whether a phone was paired.
const IDLE_CHECK: Duration = Duration::from_millis(500);
const CONNECT_WAIT: Duration = Duration::from_secs(10);
const AUTH_WAIT: Duration = Duration::from_secs(15);
const WRITE_WAIT: Duration = Duration::from_secs(10);
/// How long a read waits before the loop sends what is queued: the latency of an answer.
const TICK: Duration = Duration::from_millis(40);
const WATCH_EVERY: Duration = Duration::from_secs(1);
const LIST_EVERY: Duration = Duration::from_secs(2);
/// How often what the phones show (what runs, the catalog, the task pages) is looked at.
const LOOK_EVERY: Duration = Duration::from_millis(500);
const PING_EVERY: Duration = Duration::from_secs(25);
/// Nothing from the relay (not even a pong) this long: the line is dead.
const SILENT_FOR: Duration = Duration::from_secs(75);
const SEEN_EVERY: Duration = Duration::from_secs(60);
/// Calls one phone may have running at once.
const MAX_INFLIGHT: usize = 32;
/// The longest call a phone may send in parts.
const MAX_CALL: usize = 32 * 1024 * 1024;

type Ws = WebSocket<MaybeTlsStream<TcpStream>>;

/// Starts the host's line to the relay, once per process. Not in tests: a test's `serve`
/// must never dial out.
pub fn start(sock: PathBuf) {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if cfg!(test) || STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    awake::start();
    push::start(sock.clone());
    std::thread::spawn(move || run(&sock));
}

/// The line is kept while a relay is set, even with no phone left: a phone removed in
/// Settings must still hear `unpaired`. Whether the host stays up follows `paired()`.
fn wanted() -> Option<Arc<Mobile>> {
    current().filter(|m| m.relay.is_some())
}

fn run(sock: &Path) {
    let mut backoff = MIN_BACKOFF;
    loop {
        let Some(m) = wanted() else {
            std::thread::sleep(IDLE_CHECK);
            continue;
        };
        let (ready, why) = session(sock, &m);
        eprintln!("logit remote: disconnected from the relay ({why})");
        if ready {
            backoff = MIN_BACKOFF;
        }
        // Cut short when the settings change (a new relay, a first pairing).
        let until = Instant::now() + backoff;
        while Instant::now() < until && current().is_some_and(|c| Arc::ptr_eq(&c, &m)) {
            std::thread::sleep(IDLE_CHECK.min(backoff));
        }
        backoff = (backoff * 2).min(MAX_BACKOFF);
    }
}

/// One connection to the relay, until it ends: whether it got as far as `ready`, and why
/// it ended.
fn session(sock: &Path, m: &Arc<Mobile>) -> (bool, String) {
    let (mut ws, tcp) = match dial(m) {
        Ok(c) => c,
        Err(e) => return (false, e),
    };
    if let Err(e) = authenticate(&mut ws, &tcp, m) {
        let _ = ws.close(None);
        let _ = ws.flush();
        return (false, e);
    }
    eprintln!("logit remote: connected to the relay");
    let why = match Link::new(sock, m) {
        Ok((mut link, rx)) => link.run(&mut ws, &tcp, &rx, m),
        Err(e) => e,
    };
    let _ = ws.close(None);
    let _ = ws.flush();
    (true, why)
}

/// `wss://<relay>/r/<room>?role=host` and where to dial it; `ws://` only for a local relay.
fn ws_url(relay: &str, room: &str) -> Result<(String, String, u16), String> {
    let relay = devices::clean_relay(relay)?;
    let (scheme, rest, port) = match relay.strip_prefix("https://") {
        Some(rest) => ("wss", rest, 443),
        None => ("ws", relay.strip_prefix("http://").ok_or("bad relay")?, 80),
    };
    let (host, port) = match rest.rsplit_once(':') {
        Some((h, p)) if !h.contains(']') || h.ends_with(']') => {
            (h, p.parse().map_err(|_| "bad relay port")?)
        }
        _ => (rest, port),
    };
    Ok((
        format!("{scheme}://{rest}/r/{room}?role=host"),
        host.trim_matches(['[', ']']).to_string(),
        port,
    ))
}

fn dial(m: &Mobile) -> Result<(Ws, TcpStream), String> {
    let relay = m.relay.as_deref().ok_or("no relay")?;
    let (url, host, port) = ws_url(relay, &m.room)?;
    let unreachable = || "the relay is unreachable".to_string();
    let addrs = (host.as_str(), port)
        .to_socket_addrs()
        .map_err(|_| unreachable())?;
    let tcp = addrs
        .into_iter()
        .find_map(|a| TcpStream::connect_timeout(&a, CONNECT_WAIT).ok())
        .ok_or_else(unreachable)?;
    let _ = tcp.set_nodelay(true);
    tcp.set_read_timeout(Some(AUTH_WAIT))
        .and_then(|()| tcp.set_write_timeout(Some(WRITE_WAIT)))
        .map_err(|e| e.to_string())?;
    // The same socket, kept to change its read timeout under TLS.
    let handle = tcp.try_clone().map_err(|e| e.to_string())?;
    let (ws, _) = tungstenite::client_tls_with_config(url, tcp, None, None)
        .map_err(|e| format!("the relay refused the connection: {}", short_error(&e)))?;
    Ok((ws, handle))
}

/// An error's first words, never a URL (the room's id is in it).
fn short_error(e: &dyn std::fmt::Display) -> String {
    let s = e.to_string();
    s.split(['\n', ':'])
        .next()
        .unwrap_or("")
        .chars()
        .take(80)
        .collect()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// The relay's challenge answered: an HMAC of its nonce keyed with the secret's digest,
/// which is all the relay keeps of the secret. The digest itself goes only to register a
/// room the relay does not know yet.
fn auth_message(room_secret: &str, nonce: &str, registered: bool) -> Value {
    let digest = Sha256::digest(room_secret.as_bytes());
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(&digest).expect("any key length");
    mac.update(nonce.as_bytes());
    let mut msg = json!({ "t": "auth", "proof": hex(&mac.finalize().into_bytes()) });
    if !registered {
        msg["secretHash"] = hex(&digest).into();
    }
    msg
}

fn close_reason(frame: Option<&CloseFrame>) -> String {
    match frame.map(|f| u16::from(f.code)) {
        Some(4401) => "the relay refused this Mac's room key".into(),
        Some(4000) => "another host took this room".into(),
        Some(4408) => "the relay timed out waiting for the room key".into(),
        Some(code) => format!("the relay closed the line ({code})"),
        None => "the relay closed the line".into(),
    }
}

fn authenticate(ws: &mut Ws, tcp: &TcpStream, m: &Mobile) -> Result<(), String> {
    let deadline = Instant::now() + AUTH_WAIT;
    let mut sent = false;
    loop {
        let wait = deadline.saturating_duration_since(Instant::now());
        if wait.is_zero() {
            return Err("the relay did not let this Mac in".into());
        }
        let _ = tcp.set_read_timeout(Some(wait));
        let msg = match ws.read() {
            Ok(Message::Text(t)) => serde_json::from_str::<Value>(t.as_str()).unwrap_or_default(),
            Ok(Message::Close(f)) => return Err(close_reason(f.as_ref())),
            Ok(_) => continue,
            Err(tungstenite::Error::Io(e)) if timed_out(&e) => continue,
            Err(e) => return Err(short_error(&e)),
        };
        match msg["t"].as_str() {
            Some("challenge") if !sent => {
                let nonce = msg["nonce"].as_str().ok_or("bad challenge")?;
                // A relay that does not say is an older one: it takes the hash every time.
                let registered = msg["registered"] == true;
                ws.send(Message::text(
                    auth_message(&m.room_secret, nonce, registered).to_string(),
                ))
                .map_err(|e| short_error(&e))?;
                sent = true;
            }
            Some("ready") if sent => return Ok(()),
            _ => {}
        }
    }
}

fn timed_out(e: &std::io::Error) -> bool {
    matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut)
}

struct Link {
    sock: PathBuf,
    room: String,
    host_key: SecretKey,
    tx: Sender<String>,
    conns: HashMap<String, Conn>,
    /// When each phone's `last_seen` was last written.
    seen: HashMap<String, Instant>,
    /// The last list sent, and when.
    listed: Option<(Instant, Value)>,
    /// When the catalog and the task pages were last written, as last looked at.
    saved: Option<Saved>,
}

/// Write times of the catalog and of each task page's folder.
type Saved = Vec<(PathBuf, SystemTime)>;

/// Files are replaced by a rename, which dates their folder: a page's folder speaks for it.
fn saved_at(data: &Path) -> Saved {
    let pages = std::fs::read_dir(data.join("reports"));
    let mut saved: Saved = pages
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .chain([data.join("catalog.json")])
        .filter_map(|p| Some((p.clone(), std::fs::metadata(p).ok()?.modified().ok()?)))
        .collect();
    saved.sort();
    saved
}

impl Drop for Link {
    fn drop(&mut self) {
        for conn in self.conns.values() {
            conn.chans.close_all();
        }
        // No `close` will come for these connections now: none of them is looking any more.
        push::clear_viewing();
    }
}

impl Link {
    fn new(sock: &Path, m: &Mobile) -> Result<(Self, Receiver<String>), String> {
        let (tx, rx) = mpsc::channel();
        let link = Self {
            sock: sock.to_path_buf(),
            room: m.room.clone(),
            host_key: host_key(m)?,
            tx,
            conns: HashMap::new(),
            seen: HashMap::new(),
            listed: None,
            saved: None,
        };
        Ok((link, rx))
    }

    /// Serves the relay until the line drops or the pairing settings change: why it ended.
    fn run(&mut self, ws: &mut Ws, tcp: &TcpStream, rx: &Receiver<String>, m: &Mobile) -> String {
        let _ = tcp.set_read_timeout(Some(TICK));
        let (mut heard, mut pinged) = (Instant::now(), Instant::now());
        let (mut watched, mut looked) = (Instant::now(), Instant::now());
        loop {
            match ws.read() {
                Ok(msg) => {
                    heard = Instant::now();
                    match msg {
                        Message::Text(t) => self.relay_message(t.as_str()),
                        Message::Close(f) => return close_reason(f.as_ref()),
                        _ => {}
                    }
                }
                Err(tungstenite::Error::Io(e)) if timed_out(&e) => {}
                Err(e) => return short_error(&e),
            }
            while let Ok(text) = rx.try_recv() {
                if let Err(e) = ws.write(Message::text(text)) {
                    return short_error(&e);
                }
            }
            if pinged.elapsed() >= PING_EVERY {
                pinged = Instant::now();
                if let Err(e) = ws.write(Message::Ping(Default::default())) {
                    return short_error(&e);
                }
            }
            match ws.flush() {
                Err(tungstenite::Error::Io(e)) if timed_out(&e) => {
                    return "the relay stopped reading".into()
                }
                Err(e) => return short_error(&e),
                Ok(()) => {}
            }
            if heard.elapsed() >= SILENT_FOR {
                return "the relay went silent".into();
            }
            if watched.elapsed() >= WATCH_EVERY {
                watched = Instant::now();
                if let Err(why) = self.watch(m) {
                    return why;
                }
            }
            if looked.elapsed() >= LOOK_EVERY {
                looked = Instant::now();
                self.look();
            }
        }
    }

    /// Refuses the phones removed meanwhile, then ends the line when the pairing settings
    /// changed.
    fn watch(&mut self, m: &Mobile) -> Result<(), String> {
        let removed: Vec<String> = self
            .conns
            .iter()
            .filter(|(_, c)| c.phone().is_some_and(|p| known(p).is_none()))
            .map(|(id, _)| id.clone())
            .collect();
        for id in removed {
            if let Some(conn) = self.conns.remove(&id) {
                refuse(conn, "unpaired");
            }
        }
        let Some(now) = current() else {
            return Err("mobile.json is gone".into());
        };
        let same = now.relay == m.relay
            && now.room == m.room
            && now.room_secret == m.room_secret
            && now.host_key == m.host_key;
        if !same {
            return Err("the relay settings changed".into());
        }
        Ok(())
    }

    /// Tells every phone past its handshake what runs and whether the catalog or a page moved.
    fn look(&mut self) {
        let open: Vec<&Conn> = self
            .conns
            .values()
            .filter(|c| c.phone().is_some())
            .collect();
        if open.is_empty() {
            return;
        }
        let saved = saved_at(&store::data_dir());
        // The first look only learns where things stand: a phone reads all on its way in.
        if self.saved.as_ref().is_some_and(|s| *s != saved) {
            for conn in &open {
                conn.out.send(json!({ "event": "changed" }));
            }
        }
        self.saved = Some(saved);
        let Ok(mut list) = calls::host_list(&self.sock) else {
            return;
        };
        // The host keeps them in no order: the same list must read the same.
        list.chats.sort_by(|a, b| a.id.cmp(&b.id));
        let msg = json!({ "event": "host_list", "list": list });
        let due = self
            .listed
            .as_ref()
            .is_none_or(|(at, last)| at.elapsed() >= LIST_EVERY || *last != msg);
        if !due {
            return;
        }
        for conn in open {
            conn.out.send(msg.clone());
        }
        self.listed = Some((Instant::now(), msg));
    }

    fn relay_message(&mut self, text: &str) {
        let Ok(v) = serde_json::from_str::<Value>(text) else {
            return;
        };
        let Some(id) = v["conn"].as_str() else {
            return;
        };
        match v["t"].as_str() {
            Some("open") => {
                let out = Arc::new(ConnOut {
                    conn: id.to_string(),
                    sealer: Mutex::new(None),
                    zips: AtomicBool::new(false),
                    tx: self.tx.clone(),
                });
                let sink = out.clone();
                let chans = Chans::new(self.sock.clone(), Arc::new(move |v| sink.send(v)));
                let conn = Conn {
                    out,
                    chans,
                    stage: Stage::Hello,
                    inflight: Arc::default(),
                    parts: String::new(),
                };
                if let Some(old) = self.conns.insert(id.to_string(), conn) {
                    old.chans.close_all();
                }
            }
            Some("close") => {
                push::set_viewing(id, None);
                if let Some(conn) = self.conns.remove(id) {
                    conn.chans.close_all();
                    *conn.out.sealer.lock().unwrap_or_else(|e| e.into_inner()) = None;
                }
            }
            _ => {
                if let Some(d) = v["d"].as_str() {
                    self.frame(id, d);
                }
            }
        }
    }

    fn frame(&mut self, id: &str, d: &str) {
        let Some(mut conn) = self.conns.remove(id) else {
            return;
        };
        let Ok(bytes) = STANDARD.decode(d) else {
            return refuse(conn, "bad frame");
        };
        match std::mem::replace(&mut conn.stage, Stage::Hello) {
            Stage::Hello => match hello(&self.host_key, &self.room, &bytes) {
                Ok((keys, reply, phone, zips)) => {
                    conn.out.zips.store(zips, Ordering::Relaxed);
                    conn.out.clear(&reply);
                    *conn.out.sealer.lock().unwrap_or_else(|e| e.into_inner()) =
                        Some(Sealer::new(keys.to_phone));
                    conn.stage = Stage::First {
                        opener: Opener::new(keys.to_host),
                        phone,
                    };
                }
                Err(e) => return refuse(conn, &e),
            },
            Stage::First { mut opener, phone } => {
                let Ok(msg) = open_json(&mut opener, &bytes) else {
                    return refuse(conn, "bad frame");
                };
                if let Some(p) = msg.get("pair") {
                    let token = p["token"].as_str().unwrap_or("");
                    match known(&phone)
                        .map_or_else(|| pair(&phone, token, device_name(&p["name"])), Ok)
                    {
                        Ok(device) => {
                            eprintln!("logit remote: a phone is paired");
                            conn.out.send(json!({ "paired": { "id": device } }));
                        }
                        Err(_) => return refuse(conn, "unpaired"),
                    }
                } else if known(&phone).is_none() {
                    return refuse(conn, "unpaired");
                }
                self.touch(&phone);
                conn.stage = Stage::Open { opener, phone };
                self.take(&mut conn, msg);
            }
            Stage::Open { mut opener, phone } => {
                let Ok(msg) = open_json(&mut opener, &bytes) else {
                    return refuse(conn, "bad frame");
                };
                // Removed in Settings: its next frame is refused.
                if known(&phone).is_none() {
                    return refuse(conn, "unpaired");
                }
                self.touch(&phone);
                conn.stage = Stage::Open { opener, phone };
                self.take(&mut conn, msg);
            }
        }
        self.conns.insert(id.to_string(), conn);
    }

    /// A message from a known phone: handled, or kept when it is one part of a long call.
    fn take(&self, conn: &mut Conn, msg: Value) {
        match assemble(&mut conn.parts, msg) {
            Ok(Some(msg)) => self.handle(conn, &msg),
            Ok(None) => {}
            Err(id) => conn.out.send(json!({ "id": id, "err": "too long" })),
        }
    }

    /// Writes the phone's `last_seen`, at most once a minute.
    fn touch(&mut self, phone: &str) {
        if self
            .seen
            .get(phone)
            .is_some_and(|t| t.elapsed() < SEEN_EVERY)
        {
            return;
        }
        self.seen.insert(phone.to_string(), Instant::now());
        let phone = phone.to_string();
        std::thread::spawn(move || {
            let _ = devices::update(|m| {
                let d = m.devices.iter_mut().find(|d| d.public_key == phone);
                // Removed meanwhile: nothing to write.
                d.ok_or("gone")?.last_seen = Some(now_ms());
                Ok(())
            });
        });
    }

    /// What a phone says that is not a call: its push subscription, a request for the VAPID
    /// key, the workspace it has open. Whether `msg` was one of these.
    fn side(&self, conn: &Conn, msg: &Value) -> bool {
        if let Some(sub) = msg.get("push") {
            if let (Some(phone), true) = (conn.phone(), push::Subscription::parse(sub).is_some()) {
                let (phone, sub) = (phone.to_string(), sub.clone());
                let _ = devices::update(|m| {
                    let d = m.devices.iter_mut().find(|d| d.public_key == phone);
                    d.ok_or("gone")?.push = Some(sub);
                    Ok(())
                });
            }
        } else if msg["vapid"] == true {
            let key = current().and_then(|m| push::vapid_key(&m.vapid_key));
            if let Some(key) = key {
                conn.out.send(json!({ "vapid": push::public_b64(&key) }));
            }
        } else if let Some(v) = msg.get("viewing") {
            push::set_viewing(&conn.out.conn, v.as_str().map(str::to_string));
        } else {
            return false;
        }
        true
    }

    /// A call, answered on its own thread: a slow one (gh) holds up nothing else.
    fn handle(&self, conn: &Conn, msg: &Value) {
        if self.side(conn, msg) {
            return;
        }
        let (Some(id), Some(cmd)) = (msg.get("id"), msg["cmd"].as_str()) else {
            return;
        };
        let (id, cmd, args) = (id.clone(), cmd.to_string(), msg["args"].clone());
        if conn.inflight.fetch_add(1, Ordering::SeqCst) >= MAX_INFLIGHT {
            conn.inflight.fetch_sub(1, Ordering::SeqCst);
            return conn.out.send(json!({ "id": id, "err": "busy" }));
        }
        let (out, mut chans, inflight) =
            (conn.out.clone(), conn.chans.clone(), conn.inflight.clone());
        std::thread::spawn(move || {
            let answer = match calls::call(&cmd, &args, &mut chans) {
                Ok(ok) => json!({ "id": id, "ok": ok }),
                Err(err) => json!({ "id": id, "err": err }),
            };
            out.send(answer);
            inflight.fetch_sub(1, Ordering::SeqCst);
        });
    }
}

/// A phone's call in parts (`{"id","part"}`… then `{"id","parts"}`): None while parts come,
/// then the call they make. Anything else is itself. Err(id) when the parts run past
/// `MAX_CALL` or do not make a call.
fn assemble(parts: &mut String, msg: Value) -> Result<Option<Value>, Value> {
    if msg.get("cmd").is_some() {
        return Ok(Some(msg));
    }
    let id = msg.get("id").cloned().unwrap_or_default();
    if let Some(part) = msg["part"].as_str() {
        if parts.len() + part.len() > MAX_CALL {
            *parts = String::new();
            return Err(id);
        }
        parts.push_str(part);
        return Ok(None);
    }
    if msg.get("parts").is_some() {
        let whole = std::mem::take(parts);
        return serde_json::from_str(&whole).map(Some).map_err(|_| id);
    }
    Ok(Some(msg))
}

#[cfg(test)]
#[path = "link_tests.rs"]
mod tests;
