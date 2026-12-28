//! Codex in a chat tab. `logit --codex-chat <chat> -- <args>` drives `codex app-server`
//! (JSON-RPC over stdio) and speaks Claude Code's stream-json on its own stdio, so the host
//! runs it as it runs `claude` and the window draws it with the same chat: prompts, tool
//! cards, permissions, stop, queue. A Codex chat's model is `codex:<id>`, its session
//! `codex-<thread id>`: both say which assistant runs it, nothing else in the catalog changes.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::git::tool_path;

/// A model the picker lists for Codex: `codex:` then Codex's own id.
pub const MODEL_PREFIX: &str = "codex:";
/// A Codex chat's session id: `codex-` then its thread id.
pub const SESSION_PREFIX: &str = "codex-";

pub fn is_codex_model(model: Option<&str>) -> bool {
    model.is_some_and(|m| m.starts_with(MODEL_PREFIX))
}

/// The bridge's arguments, as the host passes them.
pub fn codex_args(resume: Option<&str>, model: Option<&str>, effort: Option<&str>) -> Vec<String> {
    let mut args = Vec::new();
    let model = model.and_then(|m| m.strip_prefix(MODEL_PREFIX));
    let resume = resume.and_then(|r| r.strip_prefix(SESSION_PREFIX));
    for (flag, value) in [
        ("--model", model),
        ("--effort", effort),
        ("--resume", resume),
    ] {
        if let Some(value) = value.filter(|v| !v.is_empty()) {
            args.push(flag.into());
            args.push(value.into());
        }
    }
    args
}

/// The bridge, this binary, in `cwd`, every stdio piped (as `spawn_claude`).
pub fn spawn_bridge(cwd: &str, args: Vec<String>, chat: &str) -> Result<Child, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Command::new(exe)
        .args(["--codex-chat", chat, "--"])
        .args(args)
        .current_dir(cwd)
        .env("PATH", tool_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("logit --codex-chat: {e}"))
}

// ---- Talking to `codex app-server` -------------------------------------------------------

type Waiters = Arc<Mutex<HashMap<u64, Sender<Result<Value, String>>>>>;

/// One `codex app-server`: requests by id, answers routed back to whoever waits.
pub(crate) struct Rpc {
    child: Child,
    stdin: Mutex<ChildStdin>,
    next: Mutex<u64>,
    waiters: Waiters,
}

impl Rpc {
    /// Starts Codex and says hello; `on_message` gets every notification and server request.
    pub(crate) fn start(
        cwd: &str,
        on_message: impl Fn(Value) + Send + 'static,
    ) -> Result<Arc<Rpc>, String> {
        let mut child = Command::new("codex")
            .arg("app-server")
            .current_dir(cwd)
            .env("PATH", tool_path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("codex: {e}. Is the Codex CLI installed?"))?;
        let stdin = child.stdin.take().ok_or("codex: no stdin")?;
        let stdout = child.stdout.take().ok_or("codex: no stdout")?;
        let waiters: Waiters = Arc::default();
        let rpc = Arc::new(Rpc {
            child,
            stdin: Mutex::new(stdin),
            next: Mutex::new(1),
            waiters: waiters.clone(),
        });
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let Ok(m) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let answer = m.get("method").is_none();
                if let (true, Some(id)) = (answer, m["id"].as_u64()) {
                    let waiter = waiters
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(&id);
                    if let Some(tx) = waiter {
                        let result = match m.get("error") {
                            Some(e) => Err(e["message"].as_str().unwrap_or("Codex failed").into()),
                            None => Ok(m["result"].clone()),
                        };
                        let _ = tx.send(result);
                    }
                } else {
                    on_message(m);
                }
            }
            // Codex is gone: nobody will answer what still waits.
            waiters.lock().unwrap_or_else(|e| e.into_inner()).clear();
        });
        let version = env!("CARGO_PKG_VERSION");
        rpc.call(
            "initialize",
            json!({ "clientInfo": { "name": "logit", "title": "logit", "version": version } }),
        )?;
        rpc.send(&json!({ "method": "initialized" }));
        Ok(rpc)
    }

    fn send(&self, message: &Value) {
        let mut stdin = self.stdin.lock().unwrap_or_else(|e| e.into_inner());
        let _ = writeln!(stdin, "{message}");
        let _ = stdin.flush();
    }

    /// A request, and Codex's answer to it.
    pub(crate) fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = {
            let mut next = self.next.lock().unwrap_or_else(|e| e.into_inner());
            *next += 1;
            *next
        };
        let (tx, rx) = channel();
        self.waiters
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, tx);
        self.send(&json!({ "id": id, "method": method, "params": params }));
        rx.recv_timeout(Duration::from_secs(120))
            .map_err(|_| format!("Codex did not answer {method}."))?
    }

    fn answer(&self, id: &Value, result: Value) {
        self.send(&json!({ "id": id, "result": result }));
    }
}

impl Drop for Rpc {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Codex's models, as Claude Code's `initialize` lists its own (`parseModels` reads both):
/// value `codex:<id>`, the default one first.
#[tauri::command(async)]
pub fn codex_models() -> Result<String, String> {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let rpc = Rpc::start(&home, |_| {})?;
    let list = rpc.call("model/list", json!({}))?;
    let mut models: Vec<&Value> = list["data"]
        .as_array()
        .map(|d| d.iter().filter(|m| m["hidden"] != true).collect())
        .unwrap_or_default();
    models.sort_by_key(|m| m["isDefault"] != true);
    let models: Vec<Value> = models
        .into_iter()
        .map(|m| {
            let efforts: Vec<&Value> = m["supportedReasoningEfforts"]
                .as_array()
                .map(|e| e.iter().map(|e| &e["reasoningEffort"]).collect())
                .unwrap_or_default();
            json!({
                "value": format!("{MODEL_PREFIX}{}", m["id"].as_str().unwrap_or_default()),
                "displayName": m["displayName"],
                "description": m["description"],
                "supportedEffortLevels": efforts,
            })
        })
        .collect();
    Ok(json!({ "models": models }).to_string())
}

// ---- Codex's items as Claude Code's messages ----------------------------------------------

/// What a command reads as: Codex runs `/bin/zsh -lc '<it>'`.
fn command_of(item: &Value) -> String {
    let actions = item["commandActions"].as_array();
    if let Some([one]) = actions.map(Vec::as_slice) {
        if let Some(c) = one["command"].as_str() {
            return c.to_string();
        }
    }
    let raw = item["command"].as_str().unwrap_or_default();
    let inner = ["/bin/zsh -lc ", "/bin/bash -lc ", "bash -lc ", "zsh -lc "]
        .iter()
        .find_map(|p| raw.strip_prefix(p))
        .unwrap_or(raw);
    match inner.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        Some(quoted) => quoted.replace("'\\''", "'"),
        None => inner.to_string(),
    }
}

/// A unified diff's removed and added lines, as an edit's before and after.
fn diff_sides(diff: &str) -> (String, String) {
    let (mut before, mut after) = (Vec::new(), Vec::new());
    for line in diff.lines() {
        if line.starts_with("---") || line.starts_with("+++") {
            continue;
        }
        if let Some(l) = line.strip_prefix('-') {
            before.push(l);
        } else if let Some(l) = line.strip_prefix('+') {
            after.push(l);
        }
    }
    (before.join("\n"), after.join("\n"))
}

/// The tool calls an item stands for, as Claude Code's `tool_use` blocks (Bash, Edit, Write…).
fn tool_uses(item: &Value) -> Vec<Value> {
    let id = item["id"].as_str().unwrap_or_default();
    let tool = |name: &str, input: Value| json!({ "type": "tool_use", "id": id, "name": name, "input": input });
    match item["type"].as_str().unwrap_or_default() {
        "commandExecution" => vec![tool("Bash", json!({ "command": command_of(item) }))],
        "fileChange" => item["changes"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(i, change)| {
                let path = change["path"].as_str().unwrap_or_default();
                let diff = change["diff"].as_str().unwrap_or_default();
                let (before, after) = diff_sides(diff);
                // A new file's diff is its content; a deleted one's, what it held.
                let whole = diff.strip_suffix('\n').unwrap_or(diff);
                let (name, input) = match change["kind"]["type"].as_str() {
                    Some("add") => ("Write", json!({ "file_path": path, "content": whole })),
                    Some("delete") => (
                        "Edit",
                        json!({ "file_path": path, "old_string": whole, "new_string": "" }),
                    ),
                    _ => (
                        "Edit",
                        json!({ "file_path": path, "old_string": before, "new_string": after }),
                    ),
                };
                json!({ "type": "tool_use", "id": format!("{id}:{i}"), "name": name, "input": input })
            })
            .collect(),
        "mcpToolCall" => {
            let name = format!(
                "mcp__{}__{}",
                item["server"].as_str().unwrap_or_default(),
                item["tool"].as_str().unwrap_or_default()
            );
            vec![tool(&name, item["arguments"].clone())]
        }
        "dynamicToolCall" => vec![tool(
            item["tool"].as_str().unwrap_or("Tool"),
            item["arguments"].clone(),
        )],
        "webSearch" => vec![tool("WebSearch", json!({ "query": item["query"] }))],
        "imageView" => vec![tool("Read", json!({ "file_path": item["path"] }))],
        _ => Vec::new(),
    }
}

/// An image, as Claude Code's tool results carry one (`seen.rs` then moves it to a file).
fn image(mime: &Value, data: &Value) -> Value {
    json!({ "type": "image", "source": { "type": "base64", "media_type": mime, "data": data } })
}

/// The picture Codex looked at, read from its path; None once it is gone.
fn picture(path: &str) -> Option<Value> {
    use base64::Engine;
    let path = std::path::Path::new(path);
    let mime = crate::report::mime(path).filter(|m| m.starts_with("image/"))?;
    if std::fs::metadata(path).ok()?.len() > 20 * 1024 * 1024 {
        return None;
    }
    let data = base64::engine::general_purpose::STANDARD.encode(std::fs::read(path).ok()?);
    Some(image(&mime.into(), &data.into()))
}

/// `result` with `images` after its words.
fn with_images(mut result: Value, images: Vec<Value>) -> Value {
    if !images.is_empty() {
        let mut content = vec![json!({ "type": "text", "text": result["content"] })];
        content.extend(images);
        result["content"] = content.into();
    }
    result
}

/// What a finished item's tool calls gave back, as `tool_result` blocks.
fn tool_results(item: &Value) -> Vec<Value> {
    let status = item["status"].as_str().unwrap_or_default();
    let failed = matches!(status, "failed" | "declined");
    let result = |id: String, text: String, is_error: bool| json!({ "type": "tool_result", "tool_use_id": id, "content": text, "is_error": is_error });
    let id = item["id"].as_str().unwrap_or_default().to_string();
    match item["type"].as_str().unwrap_or_default() {
        "commandExecution" => {
            let code = item["exitCode"].as_i64();
            let mut text = item["aggregatedOutput"]
                .as_str()
                .unwrap_or_default()
                .to_string();
            let error = failed || code.is_some_and(|c| c != 0);
            if let (true, Some(code)) = (error, code) {
                text = format!("Exit code {code}\n{text}");
            } else if status == "declined" {
                text = "The user declined this command.".into();
            }
            vec![result(id, text, error)]
        }
        "fileChange" => {
            let n = item["changes"].as_array().map_or(0, Vec::len);
            let text = if status == "declined" {
                "The user declined this change."
            } else {
                ""
            };
            (0..n)
                .map(|i| result(format!("{id}:{i}"), text.into(), failed))
                .collect()
        }
        "mcpToolCall" => {
            let text = match item["error"]["message"].as_str() {
                Some(e) => e.to_string(),
                None => item["result"]["content"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|c| c["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
            };
            let images = item["result"]["content"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|c| c["type"] == "image")
                .map(|c| image(&c["mimeType"], &c["data"]))
                .collect();
            let r = result(id, text, failed || item["error"].is_object());
            vec![with_images(r, images)]
        }
        "dynamicToolCall" => {
            let text = item["contentItems"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|c| c["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n");
            vec![result(id, text, item["success"] == false)]
        }
        "imageView" => {
            let images = picture(item["path"].as_str().unwrap_or_default());
            let r = result(id, String::new(), failed);
            vec![with_images(r, images.into_iter().collect())]
        }
        "webSearch" => vec![result(id, String::new(), failed)],
        _ => Vec::new(),
    }
}

/// An item's words: the answer, or the reasoning's summary.
fn words_of(item: &Value) -> Option<(&'static str, String)> {
    let join = |v: &Value| {
        v.as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    match item["type"].as_str()? {
        "agentMessage" | "plan" => Some(("text", item["text"].as_str()?.to_string())),
        "reasoning" => Some(("thinking", join(&item["summary"]))),
        _ => None,
    }
}

fn block(kind: &str, text: &str) -> Value {
    if kind == "thinking" {
        json!({ "type": "thinking", "thinking": text })
    } else {
        json!({ "type": "text", "text": text })
    }
}

fn assistant(id: &str, content: Vec<Value>) -> Value {
    json!({ "type": "assistant", "message": { "id": id, "role": "assistant", "content": content } })
}

fn user_results(content: Vec<Value>) -> Value {
    json!({ "type": "user", "message": { "role": "user", "content": content } })
}

/// A user message's text, as Claude Code's content.
fn user_content(item: &Value) -> Vec<Value> {
    item["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| c["text"].as_str())
        .map(|t| json!({ "type": "text", "text": t }))
        .collect()
}

/// A thread read back (`thread/read`), as the lines of a Claude Code transcript.
fn transcript_of(thread: &Value) -> Vec<String> {
    let mut lines = Vec::new();
    for turn in thread["turns"].as_array().into_iter().flatten() {
        for item in turn["items"].as_array().into_iter().flatten() {
            let id = item["id"].as_str().unwrap_or_default();
            let at = item["startedAtMs"].as_i64().unwrap_or_default();
            let stamp = chrono_iso(at);
            if item["type"] == "userMessage" {
                lines.push(json!({
                    "type": "user", "uuid": id, "timestamp": stamp,
                    "message": { "role": "user", "content": user_content(item) },
                }));
            } else if item["type"] == "contextCompaction" {
                lines.push(json!({ "type": "system", "subtype": "compact_boundary" }));
            } else if let Some((kind, text)) = words_of(item).filter(|(_, t)| !t.is_empty()) {
                let mut line = assistant(id, vec![block(kind, &text)]);
                line["timestamp"] = stamp.into();
                lines.push(line);
            } else {
                let uses = tool_uses(item);
                if uses.is_empty() {
                    continue;
                }
                let mut line = assistant(id, uses);
                line["timestamp"] = stamp.clone().into();
                lines.push(line);
                let results = tool_results(item);
                if !results.is_empty() {
                    let mut line = user_results(results);
                    line["timestamp"] = stamp.into();
                    lines.push(line);
                }
            }
        }
        if turn["status"] == "interrupted" {
            lines.push(json!({
                "type": "user",
                "message": { "role": "user", "content": "[Request interrupted by user]" },
            }));
        }
    }
    lines.into_iter().map(|l| l.to_string()).collect()
}

/// Milliseconds since the epoch as an RFC 3339 time (what `replayTranscript` parses).
fn chrono_iso(ms: i64) -> String {
    if ms <= 0 {
        return String::new();
    }
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60,
        ms.rem_euclid(1000)
    )
}

/// A Codex chat's transcript, for `chat_history`: its thread read back from Codex.
pub fn history_lines(session_id: &str) -> Result<Vec<String>, String> {
    let thread = session_id
        .strip_prefix(SESSION_PREFIX)
        .ok_or("not a Codex chat")?;
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let rpc = Rpc::start(&home, |_| {})?;
    let read = rpc.call(
        "thread/read",
        json!({ "threadId": thread, "includeTurns": true }),
    )?;
    Ok(transcript_of(&read["thread"])
        .into_iter()
        .map(crate::seen::offload)
        .collect())
}

// ---- The bridge ---------------------------------------------------------------------------

/// A permission Codex asked for: its JSON-RPC id, and whether it was about files.
struct Ask {
    rpc_id: Value,
}

#[derive(Default)]
struct Bridge {
    chat: String,
    cwd: String,
    thread: Option<String>,
    resume: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    /// The turn running, once Codex named it; `busy` from the prompt on.
    turn: Option<String>,
    busy: bool,
    started: Option<Instant>,
    stop_asked: bool,
    /// Prompts sent while a turn runs: Codex's next turn, all together.
    queued: Vec<(String, Vec<Value>)>,
    /// What the window told without a turn, read with the next prompt.
    context: Vec<String>,
    asks: HashMap<String, Ask>,
    /// Items seen start, kept for the permission asked about them.
    items: HashMap<String, Value>,
    /// How much of each item's words were streamed.
    streamed: HashMap<String, usize>,
    usage: Option<Value>,
    window: u64,
    /// The last thing it wrote this turn: its answer, once the turn ends.
    said: String,
}

type Shared = Arc<Mutex<Bridge>>;

fn lock(b: &Shared) -> std::sync::MutexGuard<'_, Bridge> {
    b.lock().unwrap_or_else(|e| e.into_inner())
}

fn out(line: Value) {
    let mut stdout = std::io::stdout().lock();
    let _ = writeln!(stdout, "{line}");
    let _ = stdout.flush();
}

/// `logit --codex-chat <chat> -- [--model m] [--effort e] [--resume thread]`.
pub fn run(chat: &str, args: Vec<String>) -> i32 {
    let flag = |name: &str| {
        args.iter()
            .position(|a| a == name)
            .and_then(|i| args.get(i + 1))
            .cloned()
    };
    let cwd = std::env::current_dir()
        .map(|d| d.to_string_lossy().into_owned())
        .unwrap_or_default();
    let bridge: Shared = Arc::new(Mutex::new(Bridge {
        chat: chat.into(),
        cwd: cwd.clone(),
        resume: flag("--resume").map(|r| r.trim_start_matches(SESSION_PREFIX).to_string()),
        model: flag("--model"),
        effort: flag("--effort"),
        ..Bridge::default()
    }));
    let rpc_slot: Arc<Mutex<Option<Arc<Rpc>>>> = Arc::default();
    let (b, slot) = (bridge.clone(), rpc_slot.clone());
    let rpc = match Rpc::start(&cwd, move |m| {
        let rpc = slot.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(rpc) = rpc {
            on_codex(&b, &rpc, m);
        }
    }) {
        Ok(rpc) => rpc,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    *rpc_slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(rpc.clone());
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(m) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        on_window(&bridge, &rpc, m);
    }
    0
}

fn control_ok(request_id: &Value, response: Value) {
    out(json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id, "response": response },
    }));
}

/// A line the window wrote, as Claude Code's stdin takes it.
fn on_window(b: &Shared, rpc: &Arc<Rpc>, m: Value) {
    match m["type"].as_str().unwrap_or_default() {
        "control_request" => {
            let id = &m["request_id"];
            match m["request"]["subtype"].as_str().unwrap_or_default() {
                "initialize" => control_ok(id, json!({ "commands": [] })),
                "interrupt" => {
                    interrupt(b, rpc);
                    control_ok(id, json!({}));
                }
                "cancel_async_message" => {
                    let uuid = m["request"]["message_uuid"].as_str().unwrap_or_default();
                    let mut s = lock(b);
                    let before = s.queued.len();
                    s.queued.retain(|(u, _)| u != uuid);
                    let cancelled = s.queued.len() < before;
                    drop(s);
                    control_ok(id, json!({ "cancelled": cancelled }));
                }
                other => out(json!({
                    "type": "control_response",
                    "response": {
                        "subtype": "error", "request_id": id,
                        "error": format!("Codex chats do not support {other}."),
                    },
                })),
            }
        }
        "control_response" => {
            let response = &m["response"];
            let key = response["request_id"].as_str().unwrap_or_default();
            let Some(ask) = lock(b).asks.remove(key) else {
                return;
            };
            let answer = &response["response"];
            let decision = match answer["behavior"].as_str() {
                Some("allow") if answer["updatedPermissions"].is_array() => "acceptForSession",
                Some("allow") => "accept",
                _ => "decline",
            };
            rpc.answer(&ask.rpc_id, json!({ "decision": decision }));
        }
        "user" => {
            let content = &m["message"]["content"];
            let text = match content {
                Value::String(s) => s.clone(),
                Value::Array(parts) => parts
                    .iter()
                    .filter_map(|p| p["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
                _ => String::new(),
            };
            // Told without a turn (a `!` command's output, an action in the app): Codex reads
            // it with the next prompt.
            if m["shouldQuery"] == false {
                lock(b).context.push(text);
                return;
            }
            let images = images_of(content);
            let uuid = m["uuid"].as_str().unwrap_or_default().to_string();
            if command(b, rpc, &text) {
                return;
            }
            let mut input = images;
            if !text.is_empty() {
                input.push(json!({ "type": "text", "text": text, "text_elements": [] }));
            }
            let mut s = lock(b);
            if s.busy {
                s.queued.push((uuid, input));
                return;
            }
            s.busy = true;
            drop(s);
            start_turn(b, rpc, vec![(uuid, input)]);
        }
        "bash_command" => {
            let command = m["command"].as_str().unwrap_or_default().to_string();
            let cwd = lock(b).cwd.clone();
            std::thread::spawn(move || out(shell(&cwd, &command)));
        }
        _ => {}
    }
}

/// A `!` command run in the worktree, answered as Claude Code's bash mode answers it.
fn shell(cwd: &str, command: &str) -> Value {
    let escape = |t: &str| {
        t.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    let ran = Command::new("/bin/zsh")
        .args(["-lc", command])
        .current_dir(cwd)
        .env("PATH", tool_path())
        .stdin(Stdio::null())
        .output();
    let text = match ran {
        Ok(o) => {
            let code = o.status.code().unwrap_or(-1);
            let code = if code == 0 { String::new() } else { format!("<bash-exit-code>{code}</bash-exit-code>") };
            format!(
                "<bash-stdout>{}</bash-stdout><bash-stderr>{}</bash-stderr>{code}",
                escape(&String::from_utf8_lossy(&o.stdout)),
                escape(&String::from_utf8_lossy(&o.stderr)),
            )
        }
        Err(e) => format!("<bash-stdout></bash-stdout><bash-stderr>{}</bash-stderr><bash-exit-code>127</bash-exit-code>", escape(&e.to_string())),
    };
    json!({ "type": "user", "message": { "role": "user", "content": text } })
}

/// Pasted images, written beside the chat for Codex to read (it takes paths).
fn images_of(content: &Value) -> Vec<Value> {
    use base64::Engine;
    let dir = std::env::temp_dir().join("logit-codex-images");
    let _ = std::fs::create_dir_all(&dir);
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter(|p| p["type"] == "image")
        .filter_map(|p| {
            let data = p["source"]["data"].as_str()?;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data)
                .ok()?;
            let ext = match p["source"]["media_type"].as_str() {
                Some("image/jpeg") => "jpg",
                Some("image/gif") => "gif",
                Some("image/webp") => "webp",
                _ => "png",
            };
            let path = dir.join(format!("{}.{ext}", uuid_like()));
            std::fs::write(&path, bytes).ok()?;
            Some(json!({ "type": "localImage", "path": path }))
        })
        .collect()
}

fn uuid_like() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    format!("{nanos:x}-{}", std::process::id())
}

/// `/model`, `/effort`, `/compact`: done here, answered as Claude Code answers them. False for
/// anything else, which goes to Codex as a prompt.
fn command(b: &Shared, rpc: &Arc<Rpc>, text: &str) -> bool {
    let text = text.trim();
    let (name, args) = text.split_once(' ').unwrap_or((text, ""));
    let args = args.trim();
    let said = match name {
        "/model" => {
            let model = args.strip_prefix(MODEL_PREFIX).unwrap_or(args);
            lock(b).model = Some(model.to_string()).filter(|m| !m.is_empty() && m != "default");
            format!("Set model to {MODEL_PREFIX}{model}")
        }
        "/effort" => {
            lock(b).effort = Some(args.to_string()).filter(|e| !e.is_empty() && e != "auto");
            format!("Set effort level to {args}")
        }
        "/compact" => {
            let thread = lock(b).thread.clone();
            match thread {
                Some(t) => match rpc.call("thread/compact/start", json!({ "threadId": t })) {
                    Ok(_) => "Compacting the conversation.".into(),
                    Err(e) => e,
                },
                None => "Nothing to compact yet.".into(),
            }
        }
        _ => return false,
    };
    let id = format!("synthetic-{}", uuid_like());
    let mut line = assistant(&id, vec![block("text", &said)]);
    line["message"]["model"] = "<synthetic>".into();
    out(line);
    out(
        json!({ "type": "result", "subtype": "success", "num_turns": 0, "duration_ms": 0, "total_cost_usd": 0 }),
    );
    true
}

/// The thread, started or resumed on the first prompt (an unused tab leaves nothing behind).
fn thread(b: &Shared, rpc: &Arc<Rpc>) -> Result<String, String> {
    let (known, resume, cwd, chat, model) = {
        let s = lock(b);
        (
            s.thread.clone(),
            s.resume.clone(),
            s.cwd.clone(),
            s.chat.clone(),
            s.model.clone(),
        )
    };
    if let Some(t) = known {
        return Ok(t);
    }
    // Signed out, Codex would retry its 401s for a minute: the window says so at once.
    let account = rpc.call("account/read", json!({ "refreshToken": false }))?;
    if account["account"].is_null() && account["requiresOpenaiAuth"] == true {
        return Err(SIGNED_OUT.into());
    }
    let mut params = json!({ "cwd": cwd, "config": logit_mcp(&chat) });
    if let Some(m) = &model {
        params["model"] = m.clone().into();
    }
    let answer = match &resume {
        Some(id) => {
            params["threadId"] = id.clone().into();
            rpc.call("thread/resume", params)?
        }
        None => rpc.call("thread/start", params)?,
    };
    let thread = answer["thread"]["id"]
        .as_str()
        .ok_or("Codex started no thread.")?
        .to_string();
    let model = answer["model"]
        .as_str()
        .or(answer["thread"]["model"].as_str())
        .unwrap_or_default();
    lock(b).thread = Some(thread.clone());
    out(json!({
        "type": "system", "subtype": "init", "cwd": cwd,
        "session_id": format!("{SESSION_PREFIX}{thread}"),
        "model": format!("{MODEL_PREFIX}{model}"),
    }));
    Ok(thread)
}

/// logit's own MCP server, as Codex's config takes it: its tools (report, workspaces) too,
/// allowed without asking as for Claude (`chat.rs`). Codex would ask in a form, always refused here.
/// Codex hides our variables from the servers it starts, unless named.
fn logit_mcp(chat: &str) -> Value {
    let Ok(exe) = std::env::current_exe() else {
        return json!({});
    };
    json!({ "mcp_servers": { "logit": {
        "command": exe,
        "args": ["--mcp", chat],
        "default_tools_approval_mode": "approve",
        "env_vars": ["LOGIT_HOME", "LOGIT_PROFILE"],
    } } })
}

/// Codex takes these prompts: said as Claude Code says it, by their uuids.
fn taken(prompts: &[(String, Vec<Value>)]) {
    for (uuid, _) in prompts.iter().filter(|(u, _)| !u.is_empty()) {
        out(json!({ "type": "command_lifecycle", "state": "started", "command_uuid": uuid }));
    }
}

fn start_turn(b: &Shared, rpc: &Arc<Rpc>, prompts: Vec<(String, Vec<Value>)>) {
    taken(&prompts);
    let mut input: Vec<Value> = prompts.into_iter().flat_map(|(_, i)| i).collect();
    let thread = match thread(b, rpc) {
        Ok(t) => t,
        Err(e) => return fail(b, &e),
    };
    let (model, effort) = {
        let mut s = lock(b);
        let told = std::mem::take(&mut s.context);
        if !told.is_empty() {
            let text = told.join("\n\n");
            input.insert(
                0,
                json!({ "type": "text", "text": text, "text_elements": [] }),
            );
        }
        s.started = Some(Instant::now());
        s.said.clear();
        s.stop_asked = false;
        (s.model.clone(), s.effort.clone())
    };
    let mut params = json!({ "threadId": thread, "input": input });
    if let Some(m) = model {
        params["model"] = m.into();
    }
    if let Some(e) = effort {
        params["effort"] = e.into();
    }
    let (b2, rpc2) = (b.clone(), rpc.clone());
    // Answered once the turn is under way; the stdin loop goes on meanwhile (a stop, a prompt).
    std::thread::spawn(move || match rpc2.call("turn/start", params) {
        Ok(answer) => {
            let turn = answer["turn"]["id"].as_str().map(String::from);
            let stop = {
                let mut s = lock(&b2);
                if s.turn.is_none() {
                    s.turn = turn;
                }
                s.stop_asked
            };
            if stop {
                interrupt(&b2, &rpc2);
            }
        }
        Err(e) => fail(&b2, &e),
    });
}

fn interrupt(b: &Shared, rpc: &Arc<Rpc>) {
    let (thread, turn) = {
        let mut s = lock(b);
        if !s.busy {
            return;
        }
        s.stop_asked = true;
        (s.thread.clone(), s.turn.clone())
    };
    if let (Some(thread), Some(turn)) = (thread, turn) {
        let _ = rpc.call(
            "turn/interrupt",
            json!({ "threadId": thread, "turnId": turn }),
        );
    }
}

/// What the window reads when Codex has nobody signed in (`chat/auth.ts` knows it).
pub const SIGNED_OUT: &str = "Codex is not signed in.";

/// A failed turn's words: a rejected login reads as signed out.
fn turn_error(error: &Value) -> String {
    let info = &error["codexErrorInfo"];
    let status = info
        .as_object()
        .and_then(|o| o.values().find_map(|v| v["httpStatusCode"].as_u64()));
    if info == "unauthorized" || status == Some(401) {
        return SIGNED_OUT.into();
    }
    error["message"].as_str().unwrap_or("Codex failed.").into()
}

/// A turn that could not start: it ends as failed, and what waited behind it with it.
fn fail(b: &Shared, error: &str) {
    let mut s = lock(b);
    s.busy = false;
    s.turn = None;
    let left = std::mem::take(&mut s.queued);
    drop(s);
    taken(&left);
    out(json!({
        "type": "result", "subtype": "error_during_execution", "is_error": true,
        "result": error, "num_turns": 1, "duration_ms": 0, "total_cost_usd": 0,
    }));
}

/// Streams an item's words up to `text`: what was not streamed yet goes out as one delta.
fn stream_rest(b: &Shared, id: &str, kind: &str, text: &str) {
    let sent = lock(b).streamed.get(id).copied().unwrap_or(0);
    let Some(rest) = text.get(sent..).filter(|r| !r.is_empty()) else {
        return;
    };
    lock(b).streamed.insert(id.into(), text.len());
    let delta = if kind == "thinking" {
        json!({ "type": "thinking_delta", "thinking": rest })
    } else {
        json!({ "type": "text_delta", "text": rest })
    };
    out(
        json!({ "type": "stream_event", "event": { "type": "content_block_delta", "index": 0, "delta": delta } }),
    );
}

/// A notification or request from Codex, as Claude Code's stdout says it.
fn on_codex(b: &Shared, rpc: &Arc<Rpc>, m: Value) {
    let p = &m["params"];
    let method = m["method"].as_str().unwrap_or_default();
    match method {
        "turn/started" => {
            lock(b).turn = p["turn"]["id"].as_str().map(String::from);
        }
        "item/started" => {
            let item = &p["item"];
            let id = item["id"].as_str().unwrap_or_default().to_string();
            lock(b).items.insert(id.clone(), item.clone());
            if let Some((kind, _)) = words_of(item) {
                lock(b).streamed.insert(id.clone(), 0);
                out(
                    json!({ "type": "stream_event", "event": { "type": "message_start", "message": { "id": id } } }),
                );
                out(json!({ "type": "stream_event", "event": {
                    "type": "content_block_start", "index": 0, "content_block": block(kind, ""),
                } }));
                return;
            }
            let uses = tool_uses(item);
            if !uses.is_empty() {
                out(assistant(&id, uses));
            }
        }
        "item/agentMessage/delta" | "item/plan/delta" | "item/reasoning/summaryTextDelta" => {
            let id = p["itemId"].as_str().unwrap_or_default();
            let kind = if method.contains("reasoning") {
                "thinking"
            } else {
                "text"
            };
            let delta = p["delta"].as_str().unwrap_or_default();
            let sent = lock(b).streamed.get(id).copied();
            let Some(sent) = sent else {
                return;
            };
            lock(b).streamed.insert(id.into(), sent + delta.len());
            let delta = if kind == "thinking" {
                json!({ "type": "thinking_delta", "thinking": delta })
            } else {
                json!({ "type": "text_delta", "text": delta })
            };
            out(
                json!({ "type": "stream_event", "event": { "type": "content_block_delta", "index": 0, "delta": delta } }),
            );
        }
        "item/completed" => {
            let item = &p["item"];
            let id = item["id"].as_str().unwrap_or_default().to_string();
            lock(b).items.remove(&id);
            if item["type"] == "contextCompaction" {
                out(json!({ "type": "system", "subtype": "compact_boundary" }));
                return;
            }
            if let Some((kind, text)) = words_of(item) {
                stream_rest(b, &id, kind, &text);
                if kind == "text" && !text.trim().is_empty() {
                    lock(b).said.clone_from(&text);
                }
                lock(b).streamed.remove(&id);
                // The context it measured, on the answer it belongs to.
                let usage = lock(b).usage.take();
                if let Some(usage) = usage {
                    let mut line = assistant(&id, Vec::new());
                    line["message"]["usage"] = usage;
                    out(line);
                }
                return;
            }
            // Tool items seen only at their end still show as a call.
            let uses = tool_uses(item);
            if !uses.is_empty() {
                out(assistant(&id, uses));
            }
            let results = tool_results(item);
            if !results.is_empty() {
                out(user_results(results));
            }
        }
        "thread/tokenUsage/updated" => {
            let usage = &p["tokenUsage"];
            let last = &usage["last"];
            let input = last["inputTokens"].as_u64().unwrap_or_default();
            let cached = last["cachedInputTokens"].as_u64().unwrap_or_default();
            let mut s = lock(b);
            s.window = usage["modelContextWindow"].as_u64().unwrap_or(s.window);
            s.usage = Some(json!({
                "input_tokens": input.saturating_sub(cached),
                "cache_read_input_tokens": cached,
                "output_tokens": last["outputTokens"],
            }));
        }
        "turn/completed" => {
            let turn = &p["turn"];
            let status = turn["status"].as_str().unwrap_or_default();
            let (duration, window, next, model, said) = {
                let mut s = lock(b);
                let duration = s.started.map_or(0, |t| t.elapsed().as_millis() as u64);
                s.turn = None;
                let next = std::mem::take(&mut s.queued);
                s.busy = !next.is_empty();
                (
                    duration,
                    s.window,
                    next,
                    s.model.clone().unwrap_or_default(),
                    std::mem::take(&mut s.said),
                )
            };
            let failed = status == "failed";
            let mut result = json!({
                "type": "result",
                "subtype": if failed { "error_during_execution" } else { "success" },
                "is_error": failed,
                "num_turns": 1,
                "duration_ms": turn["durationMs"].as_u64().unwrap_or(duration),
                "total_cost_usd": 0,
                "modelUsage": { model: { "contextWindow": window } },
            });
            result["result"] = if failed {
                turn_error(&turn["error"]).into()
            } else {
                said.into()
            };
            if status == "interrupted" {
                result["terminal_reason"] = "aborted_by_user".into();
            }
            out(result);
            if !next.is_empty() {
                start_turn(b, rpc, next);
            }
        }
        "item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => {
            let item_id = p["itemId"].as_str().unwrap_or_default().to_string();
            let item = lock(b).items.get(&item_id).cloned().unwrap_or_default();
            let files = method.contains("fileChange");
            let (name, input) = if files {
                tool_uses(&item)
                    .first()
                    .map(|u| {
                        (
                            u["name"].as_str().unwrap_or("Edit").to_string(),
                            u["input"].clone(),
                        )
                    })
                    .unwrap_or(("Edit".into(), json!({})))
            } else {
                let command = p["command"]
                    .as_str()
                    .map(String::from)
                    .unwrap_or_else(|| command_of(&item));
                ("Bash".into(), json!({ "command": command }))
            };
            let key = format!("codex-ask-{}", m["id"]);
            lock(b).asks.insert(
                key.clone(),
                Ask {
                    rpc_id: m["id"].clone(),
                },
            );
            out(json!({
                "type": "control_request",
                "request_id": key,
                "request": {
                    "subtype": "can_use_tool",
                    "tool_name": name,
                    "input": input,
                    "tool_use_id": if files { format!("{item_id}:0") } else { item_id },
                    "description": p["reason"],
                    "permission_suggestions": [{ "type": "codexSession" }],
                },
            }));
        }
        _ if m.get("id").is_some() => {
            // A request this chat cannot answer (a form, a login): said no, so Codex goes on.
            rpc.send(&json!({
                "id": m["id"],
                "error": { "code": -32601, "message": "logit cannot answer this." },
            }));
        }
        "error" if p["willRetry"] == false && !lock(b).busy => {
            out(json!({ "type": "logit_stderr", "text": p["error"]["message"] }));
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rejected_login_reads_as_signed_out() {
        let e = json!({ "message": "unexpected status 401", "codexErrorInfo": { "responseStreamDisconnected": { "httpStatusCode": 401 } } });
        assert_eq!(turn_error(&e), SIGNED_OUT);
        assert_eq!(
            turn_error(&json!({ "message": "x", "codexErrorInfo": "unauthorized" })),
            SIGNED_OUT
        );
        assert_eq!(
            turn_error(&json!({ "message": "Quota exceeded" })),
            "Quota exceeded"
        );
    }

    #[test]
    fn args_strip_the_prefixes() {
        let args = codex_args(Some("codex-t1"), Some("codex:gpt-x"), Some("high"));
        assert_eq!(
            args,
            ["--model", "gpt-x", "--effort", "high", "--resume", "t1"]
        );
        assert!(codex_args(None, Some("codex:"), Some("")).is_empty());
        assert!(is_codex_model(Some("codex:gpt-x")));
        assert!(!is_codex_model(Some("opus")));
        assert!(!is_codex_model(None));
    }

    #[test]
    fn commands_read_as_typed() {
        let item =
            json!({ "command": "/bin/zsh -lc 'printf hi > hello.txt'", "commandActions": [] });
        assert_eq!(command_of(&item), "printf hi > hello.txt");
        let item = json!({ "command": "/bin/zsh -lc ls", "commandActions": [{ "command": "ls" }] });
        assert_eq!(command_of(&item), "ls");
        let item = json!({ "command": "/bin/zsh -lc 'echo '\\''a'\\'''" });
        assert_eq!(command_of(&item), "echo 'a'");
    }

    #[test]
    fn file_changes_read_as_edits() {
        let item = json!({
            "type": "fileChange", "id": "f1", "status": "completed",
            "changes": [
                { "path": "/w/a.ts", "kind": { "type": "update", "move_path": null },
                  "diff": "--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n same" },
                { "path": "/w/b.ts", "kind": { "type": "add" }, "diff": "hello\nworld\n" },
            ],
        });
        let uses = tool_uses(&item);
        assert_eq!(uses[0]["name"], "Edit");
        assert_eq!(uses[0]["id"], "f1:0");
        assert_eq!(uses[0]["input"]["old_string"], "old");
        assert_eq!(uses[0]["input"]["new_string"], "new");
        assert_eq!(uses[1]["name"], "Write");
        assert_eq!(uses[1]["input"]["content"], "hello\nworld");
        let results = tool_results(&item);
        assert_eq!(results.len(), 2);
        assert_eq!(results[1]["tool_use_id"], "f1:1");
    }

    #[test]
    fn a_failed_command_says_its_exit_code() {
        let item = json!({
            "type": "commandExecution", "id": "c1", "command": "false",
            "status": "failed", "exitCode": 1, "aggregatedOutput": "nope",
        });
        let r = &tool_results(&item)[0];
        assert_eq!(r["is_error"], true);
        assert_eq!(r["content"], "Exit code 1\nnope");
    }

    #[test]
    fn a_thread_reads_back_as_a_transcript() {
        let thread = json!({ "turns": [{
            "status": "completed",
            "items": [
                { "type": "userMessage", "id": "u1", "startedAtMs": 1_797_535_436_859_i64,
                  "content": [{ "type": "text", "text": "hi" }] },
                { "type": "reasoning", "id": "r1", "summary": [], "content": [] },
                { "type": "commandExecution", "id": "c1", "command": "/bin/zsh -lc ls",
                  "commandActions": [{ "command": "ls" }], "status": "completed",
                  "exitCode": 0, "aggregatedOutput": "a\n" },
                { "type": "agentMessage", "id": "m1", "text": "done" },
            ],
        }] });
        let lines: Vec<Value> = transcript_of(&thread)
            .iter()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(lines.len(), 4, "{lines:?}");
        assert_eq!(lines[0]["type"], "user");
        assert_eq!(lines[0]["timestamp"], "2026-12-17T19:23:56.859Z");
        assert_eq!(lines[1]["message"]["content"][0]["name"], "Bash");
        assert_eq!(lines[2]["message"]["content"][0]["content"], "a\n");
        assert_eq!(lines[3]["message"]["content"][0]["text"], "done");
    }

    #[test]
    fn a_tools_images_come_with_its_words() {
        let item = json!({ "type": "mcpToolCall", "id": "c1", "result": { "content": [
            { "type": "text", "text": "Took it" },
            { "type": "image", "mimeType": "image/png", "data": "cG5nIQ==" },
        ] } });
        let content = &tool_results(&item)[0]["content"];
        assert_eq!(content[0]["text"], "Took it");
        assert_eq!(content[1]["source"]["media_type"], "image/png");
        let gone = json!({ "type": "imageView", "id": "c2", "path": "/nope.png" });
        assert_eq!(tool_results(&gone)[0]["content"], "");
    }
}
