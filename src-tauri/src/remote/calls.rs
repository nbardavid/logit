//! What a paired phone may ask of the host, and nothing else. The same command names and
//! arguments as the window's `invoke`, so the phone's React tree runs unchanged; the answers
//! are what the Tauri command would return. Chat operations go to the host's own socket, like
//! any window's (never as a `window`: a phone does not read a chat for the user, so what is
//! unread stays unread).

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use super::{pictures, tail};
use crate::host::{ChatStart, HostList, Request, EXIT, HOST_PROTOCOL, LIVE, SLEEP};
use crate::host_client::{answer, send};
use crate::store;

pub const REFUSED: &str = "not available on the phone";

/// Catalog writes the window's tree makes along the way: answered, and left undone. The
/// catalog stays the window's to change.
const CATALOG_WRITES: &[&str] = &[
    "artifact_add",
    "artifact_close",
    "artifact_seen",
    "catalog_reorder",
    "chat_forget",
    "chat_save",
    "project_open",
    "workspace_pause",
    "workspace_rename",
];

/// What the phone may have the Mac's window do (it owns the catalog): the sidebar's and the
/// composer's actions, with the same checks the window makes.
const WINDOW_ASKS: &[&str] = &[
    "ask_for_pr",
    "chat_new",
    "workspace_create",
    "workspace_pause",
    "workspace_remove",
    "workspace_rename",
];

/// A one-line answer from the host never takes this long.
const ANSWER_WAIT: Duration = Duration::from_secs(10);

/// Sends a sealed message to the phone this belongs to.
pub type Out = Arc<dyn Fn(Value) + Send + Sync>;

/// One phone connection's live chat streams, by the channel id the phone chose. Cheap to
/// clone: clones share the streams.
#[derive(Clone)]
pub struct Chans {
    sock: PathBuf,
    out: Out,
    open: Arc<Mutex<HashMap<String, (u64, UnixStream)>>>,
    serial: Arc<AtomicU64>,
}

impl Chans {
    pub fn new(sock: PathBuf, out: Out) -> Self {
        Self {
            sock,
            out,
            open: Arc::default(),
            serial: Arc::default(),
        }
    }

    /// Ends every stream, for a phone that went away: the host drops it as a subscriber.
    pub fn close_all(&self) {
        let open = std::mem::take(&mut *self.open.lock().unwrap_or_else(|e| e.into_inner()));
        for (_, (_, s)) in open {
            let _ = s.shutdown(std::net::Shutdown::Both);
        }
    }

    /// Starts pumping `reader` (whose first line is `first`) to channel `chan`.
    fn pump(
        &self,
        chan: String,
        stream: UnixStream,
        first: Option<String>,
        reader: BufReader<UnixStream>,
    ) {
        let serial = self.serial.fetch_add(1, Ordering::SeqCst);
        let old = self
            .open
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(chan.clone(), (serial, stream));
        // The phone reopened that channel: the old stream ends quietly.
        if let Some((_, old)) = old {
            let _ = old.shutdown(std::net::Shutdown::Both);
        }
        let this = self.clone();
        std::thread::spawn(move || {
            let mut exited = false;
            for line in first
                .into_iter()
                .map(Ok)
                .chain(reader.lines())
                .map_while(Result::ok)
            {
                if !this.is_current(&chan, serial) {
                    return;
                }
                let line = line.trim_end();
                exited = line == EXIT || line == SLEEP;
                let Some(line) = tail::lean(line, true) else {
                    continue;
                };
                (this.out)(json!({ "chan": chan, "line": line }));
            }
            // Closed by the phone (or replaced): nothing more to say on it.
            let mut open = this.open.lock().unwrap_or_else(|e| e.into_inner());
            if open.get(&chan).is_some_and(|(s, _)| *s == serial) {
                open.remove(&chan);
                drop(open);
                // The host went away with it.
                if !exited {
                    (this.out)(json!({ "chan": chan, "line": r#"{"type":"logit_exit"}"# }));
                }
            }
        });
    }

    fn is_current(&self, chan: &str, serial: u64) -> bool {
        self.open
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(chan)
            .is_some_and(|(s, _)| *s == serial)
    }
}

fn connect(sock: &Path) -> Result<UnixStream, String> {
    let s = UnixStream::connect(sock).map_err(|_| "logit's background process is not there")?;
    let _ = s.set_write_timeout(Some(ANSWER_WAIT));
    Ok(s)
}

/// The host's one-line answer to `request`.
pub fn host_call(sock: &Path, request: &Request) -> Result<Value, String> {
    let s = connect(sock)?;
    let _ = s.set_read_timeout(Some(ANSWER_WAIT));
    answer(s, request)
}

/// What runs, as the window's `list` has it, without taking the unread flags from the
/// window (`peek`). The phone has no terminals.
pub fn host_list(sock: &Path) -> Result<HostList, String> {
    let chats = host_call(sock, &Request::Peek)?["chats"].take();
    Ok(HostList {
        chats: serde_json::from_value(chats).map_err(|e| e.to_string())?,
        terms: Vec::new(),
    })
}

fn arg(args: &Value, name: &str) -> Result<String, String> {
    args[name]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| format!("missing {name}"))
}

/// A folder the phone names must be one of the app's workspaces or projects: the phone runs
/// `gh` and Claude only where the window could.
fn known_dir(dir: &str) -> Result<(), String> {
    let catalog = store::saved_catalog();
    let known = store::workspace_at(&catalog, dir).is_some()
        || catalog.projects.iter().any(|p| p.path == dir);
    if known {
        Ok(())
    } else {
        Err(REFUSED.into())
    }
}

/// What goes to `claude` as a flag's value must not read as a flag itself, nor carry
/// whitespace or control characters.
fn safe_values(start: &ChatStart) -> Result<(), String> {
    for v in [&start.resume, &start.model, &start.effort]
        .into_iter()
        .flatten()
    {
        if v.starts_with('-') || v.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err("bad chat start".into());
        }
    }
    Ok(())
}

fn to_value<T: serde::Serialize>(v: T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

/// `to_value`, its pictures made to the phone's size.
fn light<T: serde::Serialize>(v: T) -> Result<Value, String> {
    let mut v = to_value(v)?;
    pictures::shrink(&mut v);
    Ok(v)
}

/// Answers the phone's `cmd` with `args`, as the Tauri command of that name would.
pub fn call(cmd: &str, args: &Value, chans: &mut Chans) -> Result<Value, String> {
    if CATALOG_WRITES.contains(&cmd) {
        return Ok(Value::Null);
    }
    match cmd {
        "catalog" => to_value(store::saved_catalog()),
        "report_get" => light(crate::report::load_inline(
            &store::data_dir(),
            &arg(args, "workspace")?,
        )),
        "report_list" => to_value(crate::report::list(&store::data_dir())),
        "chat_history" => to_value(crate::chat::history_lines(
            arg(args, "sessionId")?,
            args["workspaceId"].as_str().map(str::to_string),
        )?),
        "host_status" => {
            let protocol = host_call(&chans.sock, &Request::Hello)?["protocol"].take();
            Ok(json!({
                "protocolOk": protocol == HOST_PROTOCOL,
                "list": host_list(&chans.sock)?,
            }))
        }
        "claude_models" => to_value(crate::chat::claude_models()?),
        "shown_image" => light(crate::blocks::shown_image(
            arg(args, "cwd")?,
            arg(args, "path")?,
        )?),
        "pr_view" => {
            let path = arg(args, "path")?;
            known_dir(&path)?;
            to_value(crate::git::pr_view(path)?)
        }
        "pr_view_url" => {
            let path = arg(args, "path")?;
            known_dir(&path)?;
            to_value(crate::git::pr_view_url(path, arg(args, "url")?)?)
        }
        "pr_merge" => {
            let path = arg(args, "path")?;
            known_dir(&path)?;
            crate::git_write::pr_merge(path).map(|()| Value::Null)
        }
        "pr_merge_url" => {
            let path = arg(args, "path")?;
            known_dir(&path)?;
            let head = args["head"].as_str().map(str::to_string);
            crate::git_write::pr_merge_url(path, arg(args, "url")?, head).map(|()| Value::Null)
        }
        "git_branches" => {
            let path = arg(args, "path")?;
            known_dir(&path)?;
            to_value(crate::git::git_branches(path)?)
        }
        "phone_ask" => phone_ask(args, &chans.sock),
        "phone_chat" => phone_chat(args, chans),
        "chat_open" => chat_open(args, chans).map(|()| Value::Null),
        "chat_send" => host_call(
            &chans.sock,
            &Request::ChatSend {
                id: arg(args, "id")?,
                line: arg(args, "line")?,
            },
        )
        .map(|_| Value::Null),
        "chat_stop" => host_call(
            &chans.sock,
            &Request::ChatStop {
                id: arg(args, "id")?,
            },
        )
        .map(|_| Value::Null),
        _ => Err(REFUSED.into()),
    }
}

/// One of the window's actions, handed to it through the host as an agent's ask is (the
/// window answers, or the host says it is closed). Never as an agent: no parent chat.
fn phone_ask(args: &Value, sock: &Path) -> Result<Value, String> {
    let mut ask = args["ask"].clone();
    let op = ask["op"].as_str().unwrap_or_default();
    if !WINDOW_ASKS.contains(&op) {
        return Err(REFUSED.into());
    }
    ask["parentChat"] = Value::Null;
    ask["fromPhone"] = true.into();
    let mut answer = host_call(sock, &Request::Ask { ask })?;
    match answer["error"].as_str() {
        Some(e) => Err(e.to_string()),
        None => Ok(answer.take()),
    }
}

/// The chat's lines since its Claude started, `logit_live`, then live, on the phone's
/// channel `onLine`; started from `start` unless the host runs it already.
fn chat_open(args: &Value, chans: &Chans) -> Result<(), String> {
    let chan = arg(args, "onLine")?;
    let start: Option<ChatStart> = match &args["start"] {
        Value::Null => None,
        v => Some(serde_json::from_value(v.clone()).map_err(|e| e.to_string())?),
    };
    if let Some(start) = &start {
        safe_values(start)?;
        known_dir(&start.cwd)?;
    }
    let request = Request::ChatOpen {
        id: arg(args, "id")?,
        start,
    };
    let stream = send(connect(&chans.sock)?, &request)?;
    let held = stream.try_clone().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    // Bounded while the host handles the open (starting a Claude takes a moment); a live
    // stream may then stay quiet for as long as it likes.
    let _ = held.set_read_timeout(Some(Duration::from_secs(30)));
    reader.read_line(&mut first).map_err(|e| e.to_string())?;
    let _ = held.set_read_timeout(None);
    if let Ok(v) = serde_json::from_str::<Value>(&first) {
        if let Some(e) = v["error"].as_str() {
            return Err(e.into());
        }
    }
    chans.pump(chan, held, Some(first), reader);
    Ok(())
}

/// A chat's end, all a phone needs to draw it, in one answer: `before` (its transcript as it was
/// when its Claude started, `earlier` sessions first), then `replay` (what that Claude said
/// since), in about `room` characters. With `onLine` its stream goes on there; `live` says it
/// does. `more`: there is more before; `historyLen`: how long the session's own transcript is.
fn phone_chat(args: &Value, chans: &Chans) -> Result<Value, String> {
    let id = arg(args, "id")?;
    let room = args["room"].as_u64().ok_or("missing room")? as usize;
    let workspace = args["workspaceId"].as_str().map(str::to_string);
    let chan = args["onLine"].as_str();
    let hosted = host_list(&chans.sock)?
        .chats
        .into_iter()
        .find(|c| c.id == id && c.alive);

    let mut replay = tail::Tail::default();
    let mut live = false;
    // How much of its transcript came before its Claude, when what it said since is known.
    let mut before_it = None;
    if let Some(hosted) = hosted {
        let request = Request::ChatOpen { id, start: None };
        let stream = send(connect(&chans.sock)?, &request)?;
        let held = stream.try_clone().map_err(|e| e.to_string())?;
        let _ = held.set_read_timeout(Some(Duration::from_secs(30)));
        let mut reader = BufReader::new(stream);
        let mut lines = Vec::new();
        for line in reader.by_ref().lines() {
            let line = line.map_err(|e| e.to_string())?;
            live = line == LIVE;
            if live || line == EXIT || line == SLEEP {
                break;
            }
            lines.push(line);
        }
        // Gone between the list and now: its transcript has it all.
        if live {
            let _ = held.set_read_timeout(None);
            replay = tail::replay(&lines, room);
            before_it = Some(hosted.history_len);
            if let Some(chan) = chan {
                chans.pump(chan.to_string(), held, None, reader);
            }
        }
    }

    let mut left = room.saturating_sub(replay.cost);
    let (mut before, mut more, mut history_len) = (Vec::new(), replay.more, 0);
    if let Some(session) = args["sessionId"].as_str() {
        // One not there yet (a new chat's) is an empty one.
        let mut own =
            crate::chat::history_lines(session.to_string(), workspace.clone()).unwrap_or_default();
        own.retain(|l| !l.starts_with("{\"logitAgent\""));
        own.truncate(before_it.unwrap_or(usize::MAX));
        history_len = own.len();
        if !more {
            let end = tail::history(&own, left);
            left = left.saturating_sub(end.cost);
            (before, more) = (end.lines, end.more);
        }
    }
    for past in args["earlier"].as_array().into_iter().flatten().rev() {
        if more {
            break;
        }
        let session = past["session"].as_str().unwrap_or("").to_string();
        let own = crate::chat::history_lines(session, workspace.clone()).unwrap_or_default();
        let end = tail::history(&own, left);
        left = left.saturating_sub(end.cost);
        more = end.more;
        let note = json!({ "type": "logit_note", "text": past["note"] }).to_string();
        before = [end.lines, vec![note], before].concat();
    }
    Ok(json!({
        "before": before,
        "replay": replay.lines,
        "live": live && chan.is_some(),
        "historyLen": history_len,
        "more": more,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::os::unix::net::UnixListener;
    use std::sync::mpsc;

    use crate::remote::{test_home, TEST_ENV};

    fn chans(sock: &Path) -> (Chans, mpsc::Receiver<Value>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let out: Out = Arc::new(move |v| {
            let _ = tx.lock().unwrap().send(v);
        });
        (Chans::new(sock.to_path_buf(), out), rx)
    }

    /// A short socket path under /tmp (the limit is 104 bytes).
    fn sock_path(name: &str) -> PathBuf {
        let dir = PathBuf::from(format!("/tmp/lrc-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("h.sock")
    }

    #[test]
    fn whitelist_refuses_terminals() {
        let (mut c, _rx) = chans(Path::new("/nonexistent/h.sock"));
        for cmd in [
            "term_open",
            "term_write",
            "workspace_create",
            "host_answer",
            "git_push",
        ] {
            assert_eq!(call(cmd, &json!({}), &mut c), Err(REFUSED.into()), "{cmd}");
        }
    }

    #[test]
    fn phone_asks_are_only_the_windows_actions() {
        let (mut c, _rx) = chans(Path::new("/nonexistent/h.sock"));
        for op in ["chat_send", "servers_start", "", "term_open"] {
            let args = json!({ "ask": { "op": op } });
            assert_eq!(
                call("phone_ask", &args, &mut c),
                Err(REFUSED.into()),
                "{op}"
            );
        }
    }

    #[test]
    fn catalog_writes_are_ignored() {
        let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let home = test_home("writes");
        let (mut c, _rx) = chans(Path::new("/nonexistent/h.sock"));
        let args = json!({ "chat": { "id": "x" }, "id": "w", "name": "n", "paused": true });
        for cmd in CATALOG_WRITES {
            assert_eq!(call(cmd, &args, &mut c), Ok(Value::Null), "{cmd}");
        }
        assert!(!home.join("catalog.json").exists() && !home.exists());
    }

    #[test]
    fn unknown_folders_are_refused() {
        let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        test_home("folders");
        let (mut c, _rx) = chans(Path::new("/nonexistent/h.sock"));
        let args = json!({ "path": "/", "url": "https://github.com/a/b/pull/1" });
        for cmd in ["pr_view", "pr_view_url", "pr_merge", "pr_merge_url"] {
            assert_eq!(call(cmd, &args, &mut c), Err(REFUSED.into()), "{cmd}");
        }
        let start =
            json!({ "cwd": "/", "resume": null, "model": null, "effort": null, "historyLen": 0 });
        let args = json!({ "id": "c", "start": start, "onLine": "1" });
        assert_eq!(call("chat_open", &args, &mut c), Err(REFUSED.into()));
    }

    #[test]
    fn chat_start_values_are_never_flags() {
        let (mut c, _rx) = chans(Path::new("/nonexistent/h.sock"));
        for (key, bad) in [
            ("resume", "--dangerously-skip-permissions"),
            ("model", "-x"),
            ("effort", "high --mcp-config x"),
            ("model", "opus\n"),
        ] {
            let mut start = json!({ "cwd": "/", "resume": null, "model": null, "effort": null,
                "historyLen": 0 });
            start[key] = json!(bad);
            let args = json!({ "id": "c", "start": start, "onLine": "1" });
            assert_eq!(
                call("chat_open", &args, &mut c),
                Err("bad chat start".into()),
                "{key}={bad}"
            );
        }
    }

    /// A host socket that answers one `chat_open` with `lines`, then hangs up.
    fn fake_host(sock: &Path, lines: &'static [&'static str]) -> mpsc::Receiver<String> {
        let listener = UnixListener::bind(sock).unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut req = String::new();
            BufReader::new(&s).read_line(&mut req).unwrap();
            tx.send(req).unwrap();
            for l in lines {
                writeln!(s, "{l}").unwrap();
            }
        });
        rx
    }

    #[test]
    fn chat_lines_reach_the_phone() {
        let sock = sock_path("lines");
        let asked = fake_host(&sock, &[r#"{"type":"system"}"#, r#"{"type":"logit_live"}"#]);
        let (mut c, rx) = chans(&sock);
        let args = json!({ "id": "chat1", "start": null, "onLine": "7" });
        assert_eq!(call("chat_open", &args, &mut c), Ok(Value::Null));
        let req: Value = serde_json::from_str(&asked.recv().unwrap()).unwrap();
        assert_eq!(
            req,
            json!({ "op": "chat_open", "id": "chat1", "start": null })
        );
        let got: Vec<Value> = (0..3)
            .map(|_| rx.recv_timeout(Duration::from_secs(5)).unwrap())
            .collect();
        assert_eq!(
            got,
            vec![
                json!({ "chan": "7", "line": r#"{"type":"system"}"# }),
                json!({ "chan": "7", "line": r#"{"type":"logit_live"}"# }),
                // The host hung up without one.
                json!({ "chan": "7", "line": r#"{"type":"logit_exit"}"# }),
            ]
        );
        let _ = std::fs::remove_dir_all(sock.parent().unwrap());
    }

    #[test]
    fn a_chats_end_comes_in_one_answer_then_its_stream() {
        let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        test_home("end");
        let sock = sock_path("end");
        let listener = UnixListener::bind(&sock).unwrap();
        std::thread::spawn(move || {
            let answer = |lines: &[&str]| {
                let (mut s, _) = listener.accept().unwrap();
                BufReader::new(&s).read_line(&mut String::new()).unwrap();
                for l in lines {
                    writeln!(s, "{l}").unwrap();
                }
            };
            answer(&[
                r#"{"chats":[{"id":"c1","alive":true,"working":true,"waiting":false,"unread":false,"historyLen":0}],"terms":[]}"#,
            ]);
            answer(&[
                r#"{"type":"system","subtype":"init"}"#,
                r#"{"type":"result"}"#,
                LIVE,
                r#"{"type":"assistant","parent_tool_use_id":"t1"}"#,
                r#"{"type":"result","after":1}"#,
            ]);
        });
        let (mut c, rx) = chans(&sock);
        let args = json!({ "id": "c1", "sessionId": null, "workspaceId": "w", "earlier": [],
            "room": 1000, "onLine": "7" });
        let end = call("phone_chat", &args, &mut c).unwrap();
        assert_eq!(end["replay"].as_array().unwrap().len(), 2);
        assert_eq!((&end["live"], &end["more"]), (&json!(true), &json!(false)));
        assert_eq!(end["before"], json!([]));
        // A sub-agent's line stays on the Mac.
        let next = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(next["line"].as_str().unwrap().contains("after"), "{next}");
        let _ = std::fs::remove_dir_all(sock.parent().unwrap());
    }

    #[test]
    fn a_closed_phone_hears_nothing_more() {
        let sock = sock_path("closed");
        let listener = UnixListener::bind(&sock).unwrap();
        let (mut c, rx) = chans(&sock);
        let host = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            BufReader::new(&s).read_line(&mut String::new()).unwrap();
            writeln!(s, r#"{{"type":"logit_live"}}"#).unwrap();
            // Until the phone's side hangs up.
            let mut rest = String::new();
            let _ = BufReader::new(&s).read_line(&mut rest);
            rest
        });
        let args = json!({ "id": "chat1", "start": null, "onLine": "7" });
        call("chat_open", &args, &mut c).unwrap();
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap()["line"],
            r#"{"type":"logit_live"}"#
        );
        c.close_all();
        assert_eq!(host.join().unwrap(), "", "the host saw the stream end");
        assert!(
            rx.recv_timeout(Duration::from_millis(300)).is_err(),
            "no logit_exit after a close"
        );
        let _ = std::fs::remove_dir_all(sock.parent().unwrap());
    }
}
