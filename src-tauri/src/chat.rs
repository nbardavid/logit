//! Claude Code run headless over stream-json. The background host runs the chats; the webview
//! owns the protocol. Here: its flags, its models, and the transcripts it keeps.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};

use crate::git::tool_path;

/// The flags Claude Code's own SDK passes; `resume` picks a transcript back up.
pub fn claude_args(resume: Option<&str>, model: Option<&str>, effort: Option<&str>) -> Vec<String> {
    let mut args: Vec<String> = [
        "--output-format",
        "stream-json",
        "--input-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-prompt-tool",
        "stdio",
        "--thinking-display",
        "summarized",
    ]
    .map(String::from)
    .to_vec();
    for (flag, value) in [("--model", model), ("--effort", effort)] {
        if let Some(value) = value.filter(|v| !v.is_empty()) {
            args.push(flag.into());
            args.push(value.into());
        }
    }
    if let Some(id) = resume.filter(|id| !id.is_empty()) {
        args.push("--resume".into());
        args.push(id.into());
    }
    args
}

/// `claude` in `cwd` with every stdio piped.
/// Claude Code's `Artifact` tool, always on. Claude Code would also open each new artifact in
/// the default browser: the app's panel shows it instead.
const ARTIFACT_ENV: [(&str, &str); 2] = [
    ("CLAUDE_CODE_ARTIFACT", "1"),
    ("CLAUDE_CODE_ARTIFACT_AUTO_OPEN", "0"),
];

/// logit's own MCP server (`logit --mcp <chat>`, this binary) for chat `chat`, its tools
/// allowed without asking: what they do (workspaces, prompts) shows in the window.
fn logit_mcp(chat: Option<&str>) -> Vec<String> {
    let (Ok(exe), Some(chat)) = (std::env::current_exe(), chat) else {
        return Vec::new();
    };
    let config = serde_json::json!({
        "mcpServers": { "logit": { "command": exe, "args": ["--mcp", chat] } }
    });
    vec![
        "--mcp-config".into(),
        config.to_string(),
        "--allowedTools".into(),
        "mcp__logit".into(),
    ]
}

/// `chat`: the logit chat it runs, which then gets logit's MCP server.
/// `account`: the Claude account it runs as (`accounts.rs`); none is the default one.
/// `boat`: the workspace, when it runs on Boat: Claude then runs in its sandbox, signed in
/// there, through `logit --boat-chat` (`boat.rs`), with the same stdio.
pub fn spawn_claude(
    cwd: &str,
    args: Vec<String>,
    chat: Option<&str>,
    account: Option<&str>,
    boat: Option<&str>,
) -> Result<Child, String> {
    if let (Some(workspace), Some(chat)) = (boat, chat) {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        return Command::new(exe)
            .args(["--boat-chat", workspace, chat, "--"])
            .args(args)
            .current_dir(cwd)
            .env("PATH", tool_path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("logit --boat-chat: {e}"));
    }
    let mut cmd = Command::new("claude");
    cmd.args(args)
        .args(logit_mcp(chat))
        .current_dir(cwd)
        .env("PATH", tool_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Launched from inside a Claude Code session, the child would take itself for a sub-session.
    for (key, _) in std::env::vars() {
        if key == "CLAUDECODE" || key.starts_with("CLAUDE_CODE_") {
            cmd.env_remove(key);
        }
    }
    cmd.envs(ARTIFACT_ENV);
    // Name logit as the client instead of the headless default `sdk-cli`, which drains the 5h
    // window ~2x faster for the same tokens (anthropics/claude-code#97074; Orca does the same).
    // Set after the CLAUDE_CODE_* scrub above so it sticks.
    cmd.env("CLAUDE_CODE_ENTRYPOINT", "logit");
    if let Some(dir) = account.and_then(crate::accounts::config_dir) {
        crate::accounts::link_shared(&dir);
        cmd.env("CLAUDE_CONFIG_DIR", dir);
    }
    // Compacts by itself past the size Settings picked, instead of filling the 1M window.
    if let Some(tokens) = crate::store::compact_window() {
        cmd.env("CLAUDE_CODE_AUTO_COMPACT_WINDOW", tokens.to_string());
    }
    cmd.spawn().map_err(|e| format!("claude: {e}"))
}

/// Claude Code's `initialize` answer (JSON): the models it offers and its `/` commands. A
/// headless Claude starts, answers, and is stopped: no turn is run, nothing reaches the API.
#[tauri::command(async)]
pub fn claude_models() -> Result<String, String> {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    // Its stderr pipe is never read: the little it prints before the answer fits the buffer.
    let mut child = spawn_claude(&home, claude_args(None, None, None), None, None, None)?;
    let mut stdin = child.stdin.take().ok_or("claude: no stdin")?;
    let stdout = child.stdout.take().ok_or("claude: no stdout")?;
    let asked = writeln!(
        stdin,
        r#"{{"type":"control_request","request_id":"models","request":{{"subtype":"initialize"}}}}"#
    );
    let mut found = None;
    if asked.is_ok() {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(message) = serde_json::from_str::<serde_json::Value>(&line) else {
                continue;
            };
            if message["type"] == "control_response" {
                found = Some(message["response"]["response"].to_string());
                break;
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    found.ok_or_else(|| "Claude Code did not answer initialize.".into())
}

/// The transcript Claude Code keeps for `session_id`, one JSON object per line, so a chat
/// reopened after a restart shows what was said: the lines joined by `\n`, as raw bytes (a
/// long chat is tens of megabytes; JSON would escape every quote of every line).
#[tauri::command(async)]
pub fn chat_history(
    session_id: String,
    workspace_id: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let lines = history_lines(session_id, workspace_id)?;
    Ok(tauri::ipc::Response::new(lines.join("\n").into_bytes()))
}

/// The most recent chats' transcripts slimmed and kept ahead, once the window is up: even their
/// first opening reads the kept lines.
pub fn warm_histories() {
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(8));
        let mut chats = crate::store::saved_catalog().chats;
        chats.sort_by_key(|c| std::cmp::Reverse(c.active_at));
        for c in chats.into_iter().take(WARM_CHATS) {
            // A Codex chat's is read from Codex itself, at its opening only.
            let session = c.session_id.filter(|s| !s.is_empty());
            if let Some(session) = session.filter(|s| !s.starts_with(crate::codex::SESSION_PREFIX))
            {
                let _ = history_lines(session, None);
            }
        }
    });
}

const WARM_CHATS: usize = 30;

/// `chat_history`'s lines. Claude names the transcript's folder after the cwd.
pub fn history_lines(
    session_id: String,
    workspace_id: Option<String>,
) -> Result<Vec<String>, String> {
    if session_id.starts_with(crate::codex::SESSION_PREFIX) {
        return crate::codex::history_lines(&session_id);
    }
    let file = match transcript_file(&session_id) {
        Ok(file) => file,
        // A chat on Boat keeps its transcript in its sandbox.
        Err(e) => {
            let on_boat = workspace_id.as_deref().and_then(crate::boat::load);
            let (Some(_), Some(workspace)) = (on_boat, workspace_id.as_deref()) else {
                return Err(e);
            };
            let raw = crate::boat::transcript(workspace, &session_id)?;
            return Ok(raw.lines().filter_map(read_line).collect());
        }
    };
    let mut lines = slimmed(&file)?;
    lines.extend(agent_lines(&file.with_extension("").join("subagents")));
    Ok(lines)
}

/// What a transcript's slimmed lines were, kept beside them: how far into the source they go,
/// how long the kept file is, and the source's first bytes (another file under that name
/// starts over).
#[derive(serde::Serialize, serde::Deserialize, Default)]
struct Kept {
    /// What `read_line` made of the lines when they were kept (`KEPT_AS`).
    #[serde(default)]
    kept_as: u32,
    offset: u64,
    slim_len: u64,
    head: String,
}

pub const KEPT_DAYS: u64 = 30;
/// Bumped when `read_line` keeps other lines: those kept before are read again.
const KEPT_AS: u32 = 1;

/// A transcript's shown lines, slimmed (`shown`, `slim`). Claude Code only appends to it, so
/// they are kept in the data folder (`history/`) and a reopen slims only what was added since:
/// a 200 MB chat read in tens of milliseconds instead of half a second each time.
fn slimmed(file: &std::path::Path) -> Result<Vec<String>, String> {
    // One at a time: the warm-up and an opening chat may read the same transcript.
    static KEEPING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = KEEPING.lock().unwrap_or_else(|e| e.into_inner());
    slimmed_with(file, kept_paths(file))
}

fn slimmed_with(
    file: &std::path::Path,
    paths: Option<(std::path::PathBuf, std::path::PathBuf)>,
) -> Result<Vec<String>, String> {
    use std::io::{Read, Seek, SeekFrom};
    let fresh_of = |bytes: &[u8]| -> Vec<String> {
        String::from_utf8_lossy(bytes)
            .lines()
            .filter_map(read_line)
            .collect()
    };
    let mut src = std::fs::File::open(file).map_err(|e| e.to_string())?;
    let len = src.metadata().map_err(|e| e.to_string())?.len();
    let mut head = vec![0u8; len.min(128) as usize];
    src.read_exact(&mut head).map_err(|e| e.to_string())?;
    let head = String::from_utf8_lossy(&head).into_owned();
    let Some((meta_path, slim_path)) = paths else {
        let mut raw = Vec::new();
        src.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
        src.read_to_end(&mut raw).map_err(|e| e.to_string())?;
        return Ok(fresh_of(&raw));
    };
    let mut kept = std::fs::read_to_string(&meta_path)
        .ok()
        .and_then(|m| serde_json::from_str::<Kept>(&m).ok())
        .filter(|k| k.kept_as == KEPT_AS && k.head == head && k.offset <= len)
        .unwrap_or_default();
    let mut lines: Vec<String> = Vec::new();
    if kept.offset > 0 {
        match std::fs::read(&slim_path) {
            Ok(bytes) if bytes.len() as u64 >= kept.slim_len => lines.extend(
                String::from_utf8_lossy(&bytes[..kept.slim_len as usize])
                    .lines()
                    .map(String::from),
            ),
            _ => kept = Kept::default(),
        }
    }
    let mut rest = Vec::new();
    src.seek(SeekFrom::Start(kept.offset))
        .map_err(|e| e.to_string())?;
    src.read_to_end(&mut rest).map_err(|e| e.to_string())?;
    // Only whole lines are kept; one still being written shows, and is read again next time.
    let whole = rest.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1);
    let fresh = fresh_of(&rest[..whole]);
    if whole > 0 {
        let start = kept.offset == 0;
        if keep(&slim_path, &fresh, if start { 0 } else { kept.slim_len }).is_ok() {
            let added: u64 = fresh.iter().map(|l| l.len() as u64 + 1).sum();
            let next = Kept {
                kept_as: KEPT_AS,
                offset: kept.offset + whole as u64,
                slim_len: if start { 0 } else { kept.slim_len } + added,
                head,
            };
            if let Ok(json) = serde_json::to_string(&next) {
                let _ = crate::store::write_atomic(&meta_path, &json);
            }
        }
    }
    lines.extend(fresh);
    lines.extend(fresh_of(&rest[whole..]));
    Ok(lines)
}

/// Appends `lines` to the kept file, cut first to `at` bytes (what its meta vouches for).
fn keep(path: &std::path::Path, lines: &[String], at: u64) -> std::io::Result<()> {
    use std::io::{Seek, SeekFrom};
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path)?;
    f.set_len(at)?;
    f.seek(SeekFrom::End(0))?;
    let mut out = std::io::BufWriter::new(f);
    for l in lines {
        out.write_all(l.as_bytes())?;
        out.write_all(b"\n")?;
    }
    out.flush()
}

/// Where a transcript's slimmed lines are kept, named after its path; None without a data
/// folder. Kept files not touched for a month are dropped, once per launch.
fn kept_paths(file: &std::path::Path) -> Option<(std::path::PathBuf, std::path::PathBuf)> {
    use std::hash::{Hash, Hasher};
    // Tests never write to the real data folder.
    if cfg!(test) && std::env::var_os("LOGIT_HOME").is_none() {
        return None;
    }
    let dir = crate::store::data_dir().join("history");
    std::fs::create_dir_all(&dir).ok()?;
    static PRUNED: std::sync::Once = std::sync::Once::new();
    PRUNED.call_once(|| prune(&dir));
    let mut h = std::collections::hash_map::DefaultHasher::new();
    file.hash(&mut h);
    let name = format!("{:016x}", h.finish());
    Some((
        dir.join(format!("{name}.json")),
        dir.join(format!("{name}.jsonl")),
    ))
}

pub fn prune(dir: &std::path::Path) {
    let month = std::time::Duration::from_secs(KEPT_DAYS * 24 * 3600);
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > month);
        if old {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// A transcript line as the window reads it; None for one it never shows.
fn read_line(line: &str) -> Option<String> {
    if shown(line) {
        return Some(slim(line));
    }
    taken_midway(line)
}

/// A prompt Claude took in the middle of a turn: Claude Code keeps it as an attachment
/// (`queued_command`), not as a user line. Read as one, or a message would be gone from the
/// chat once it is reopened. What Claude Code queues for itself is plain text: left out.
fn taken_midway(line: &str) -> Option<String> {
    if !line.contains("\"queued_command\"") {
        return None;
    }
    let mut m: serde_json::Value = serde_json::from_str(line).ok()?;
    let a = m["attachment"].take();
    if m["type"] != "attachment"
        || a["type"] != "queued_command"
        || a["commandMode"] != "prompt"
        || !a["prompt"].is_array()
    {
        return None;
    }
    let line = serde_json::json!({
        "type": "user",
        "uuid": a["source_uuid"],
        "timestamp": m["timestamp"],
        "isSidechain": m["isSidechain"],
        "message": { "role": "user", "content": a["prompt"] },
    });
    Some(line.to_string())
}

/// Whether the window reads this transcript line: Claude Code also keeps its own records there
/// (attachments, API request shapes, queue operations…), often half the file, never shown.
fn shown(line: &str) -> bool {
    #[derive(serde::Deserialize)]
    struct Kind<'a> {
        #[serde(rename = "type", borrow)]
        kind: Option<&'a str>,
    }
    serde_json::from_str::<Kind>(line)
        .is_ok_and(|k| matches!(k.kind, Some("user" | "assistant" | "system")))
}

/// What a tool's result keeps in the window (`RESULT_CHARS` in `chat/model.ts`), in UTF-16 units.
const RESULT_CHARS: usize = 20_000;

/// A transcript line cut to what the window reads: Claude Code also keeps each tool's raw
/// result (`toolUseResult`: whole files, whole logs) and the full output the window cuts at
/// `RESULT_CHARS` anyway, often nine tenths of a long chat. A result cut here says how much
/// it left out (`logitMore`), so the window says so as it does for one it cut itself.
fn slim(line: &str) -> String {
    if !line.contains("\"toolUseResult\"")
        && !line.contains("\"wireToolInputs\"")
        && !line.contains("\"tool_result\"")
    {
        return line.to_string();
    }
    let Ok(serde_json::Value::Object(mut m)) = serde_json::from_str(line) else {
        return line.to_string();
    };
    m.remove("toolUseResult");
    m.remove("wireToolInputs");
    // Its images become files it names (`logitSeen`); the flattening below keeps the words.
    crate::seen::offload_line(&mut m);
    if let Some(parts) = m
        .get_mut("message")
        .and_then(|message| message.get_mut("content"))
        .and_then(|content| content.as_array_mut())
    {
        for part in parts.iter_mut().filter(|p| p["type"] == "tool_result") {
            let text = match &part["content"] {
                serde_json::Value::String(s) => s.clone(),
                serde_json::Value::Array(items) => items
                    .iter()
                    .filter_map(|i| i["text"].as_str())
                    .filter(|t| !t.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n"),
                _ => String::new(),
            };
            let (kept, more) = cut_utf16(&text, RESULT_CHARS);
            part["content"] = kept.into();
            if more > 0 {
                part["logitMore"] = more.into();
            }
        }
    }
    serde_json::Value::Object(m).to_string()
}

/// `text`'s first `max` UTF-16 units (never half a character), and how many units it left out.
pub fn cut_utf16(text: &str, max: usize) -> (&str, usize) {
    let mut units = 0;
    for (at, c) in text.char_indices() {
        if units + c.len_utf16() > max {
            let total = units + text[at..].encode_utf16().count();
            return (&text[..at], total - units);
        }
        units += c.len_utf16();
    }
    (text, 0)
}

/// Where Claude Code keeps session `session_id`'s transcript.
pub fn transcript_file(session_id: &str) -> Result<std::path::PathBuf, String> {
    if session_id.is_empty()
        || !session_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err("bad session id".into());
    }
    let home = std::env::var("HOME").unwrap_or_default();
    let root = std::env::var("CLAUDE_CONFIG_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::Path::new(&home).join(".claude"))
        .join("projects");
    std::fs::read_dir(&root)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|dir| dir.path().join(format!("{session_id}.jsonl")))
        .find(|f| f.exists())
        .ok_or_else(|| "no transcript for this chat".into())
}

/// The sub-agents' transcripts Claude Code keeps beside a session's (`subagents/agent-*.jsonl`,
/// each with a `.meta.json` naming the call that started it): every line tagged with that
/// call's id as `logitAgent`.
fn agent_lines(dir: &std::path::Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut lines = Vec::new();
    for path in entries.flatten().map(|e| e.path()) {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Some(agent) = name.strip_suffix(".meta.json") else {
            continue;
        };
        let meta: serde_json::Value = std::fs::read_to_string(&path)
            .ok()
            .and_then(|m| serde_json::from_str(&m).ok())
            .unwrap_or_default();
        let Some(call) = meta["toolUseId"].as_str() else {
            continue;
        };
        let Ok(kept) = slimmed(&dir.join(format!("{agent}.jsonl"))) else {
            continue;
        };
        // Tagged in place: each line is one JSON object, read again only by the window.
        let tag = serde_json::to_string(call).unwrap_or_default();
        for line in kept {
            match line.strip_prefix('{').map(str::trim_start) {
                Some("}") => lines.push(format!("{{\"logitAgent\":{tag}}}")),
                Some(rest) => lines.push(format!("{{\"logitAgent\":{tag},{rest}")),
                None => {}
            }
        }
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_keeps_only_the_lines_the_window_reads() {
        assert!(shown(r#"{"parentUuid":null,"type":"user","message":{}}"#));
        assert!(shown(r#"{"type":"assistant","message":{}}"#));
        assert!(shown(r#"{"type":"system","subtype":"compact_boundary"}"#));
        assert!(!shown(
            r#"{"type":"attachment","attachment":{"type":"file"}}"#
        ));
        assert!(!shown(r#"{"type":"api-request-blob","data":"…"}"#));
        assert!(!shown("not json"));
        assert!(!shown(""));
    }

    #[test]
    fn a_prompt_taken_midway_reads_as_a_prompt() {
        let line = |prompt: serde_json::Value, mode: &str| {
            serde_json::json!({
                "type": "attachment", "timestamp": "t", "uuid": "own",
                "attachment": { "type": "queued_command", "prompt": prompt, "source_uuid": "u1", "commandMode": mode },
            })
            .to_string()
        };
        let said = serde_json::json!([{ "type": "text", "text": "<relay>…" }]);
        let read = read_line(&line(said.clone(), "prompt")).unwrap();
        let m: serde_json::Value = serde_json::from_str(&read).unwrap();
        assert_eq!((&m["type"], &m["uuid"]), (&"user".into(), &"u1".into()));
        assert_eq!(m["message"]["content"], said);
        assert!(read_line(&line("<agent-message>".into(), "prompt")).is_none());
        assert!(read_line(&line(said, "task-notification")).is_none());
        assert!(read_line(r#"{"type":"attachment","attachment":{"type":"file"}}"#).is_none());
    }

    #[test]
    fn slim_drops_what_the_window_never_reads() {
        let plain = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}"#;
        assert_eq!(slim(plain), plain);
        let long = "é".repeat(RESULT_CHARS + 5);
        let line = serde_json::json!({
            "type": "user",
            "toolUseResult": {"file": "huge"},
            "message": {"content": [
                {"type": "tool_result", "tool_use_id": "t1", "content": [
                    {"type": "text", "text": "a"},
                    {"type": "image", "source": {"data": "xxx"}},
                    {"type": "text", "text": "b"},
                ]},
                {"type": "tool_result", "tool_use_id": "t2", "content": long},
            ]},
        })
        .to_string();
        let m: serde_json::Value = serde_json::from_str(&slim(&line)).unwrap();
        assert!(m.get("toolUseResult").is_none());
        let parts = &m["message"]["content"];
        assert_eq!(parts[0]["content"], "a\nb");
        assert!(parts[0].get("logitMore").is_none());
        assert_eq!(
            parts[1]["content"].as_str().unwrap().chars().count(),
            RESULT_CHARS
        );
        assert_eq!(parts[1]["logitMore"], 5);
        assert_eq!(parts[1]["tool_use_id"], "t2");
    }

    #[test]
    fn cut_never_splits_a_character() {
        assert_eq!(cut_utf16("abc", 2), ("ab", 1));
        assert_eq!(cut_utf16("a😀b", 2), ("a", 3));
        assert_eq!(cut_utf16("ab", 5), ("ab", 0));
    }

    #[test]
    fn agent_lines_tag_each_line_with_its_call() {
        let dir = std::env::temp_dir().join(format!("logit-agents-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("agent-a1.meta.json"), r#"{"toolUseId":"toolu_1"}"#).unwrap();
        std::fs::write(
            dir.join("agent-a1.jsonl"),
            "{\"type\":\"user\"}\nnot json\n",
        )
        .unwrap();
        std::fs::write(dir.join("agent-a2.jsonl"), "{\"type\":\"user\"}\n").unwrap();
        let lines = agent_lines(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(lines, [r#"{"logitAgent":"toolu_1","type":"user"}"#]);
        assert!(agent_lines(std::path::Path::new("/nope")).is_empty());
    }

    #[test]
    fn kept_transcripts_read_what_was_added_and_start_over_on_another_file() {
        let dir = std::env::temp_dir().join(format!("logit-kept-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("s.jsonl");
        let paths = || Some((dir.join("k.json"), dir.join("k.jsonl")));
        let fresh = |f: &std::path::Path| slimmed_with(f, None).unwrap();
        let big = "x".repeat(RESULT_CHARS + 10);
        let tool = format!(
            r#"{{"type":"user","toolUseResult":"raw","message":{{"content":[{{"type":"tool_result","content":"{big}"}}]}}}}"#
        );
        std::fs::write(
            &src,
            format!("{{\"type\":\"user\"}}\n{{\"type\":\"queue\"}}\n{tool}\n"),
        )
        .unwrap();
        assert_eq!(slimmed_with(&src, paths()).unwrap(), fresh(&src));
        // Claude appends, one line still half written.
        let mut more = std::fs::read_to_string(&src).unwrap();
        more.push_str("{\"type\":\"assistant\"}\n{\"type\":\"system\"");
        std::fs::write(&src, &more).unwrap();
        let read = slimmed_with(&src, paths()).unwrap();
        assert_eq!(read, fresh(&src));
        assert_eq!(read.len(), 3, "{read:?}");
        more.push_str(",\"x\":1}\n");
        std::fs::write(&src, &more).unwrap();
        assert_eq!(slimmed_with(&src, paths()).unwrap(), fresh(&src));
        // Another file under the same name starts over.
        std::fs::write(&src, "{\"type\":\"system\",\"other\":true}\n").unwrap();
        assert_eq!(slimmed_with(&src, paths()).unwrap(), fresh(&src));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn resume_only_with_an_id() {
        assert!(!claude_args(None, None, None).contains(&"--resume".to_string()));
        assert!(!claude_args(Some(""), None, None).contains(&"--resume".to_string()));
        let args = claude_args(Some("abc"), None, None);
        assert_eq!(&args[args.len() - 2..], ["--resume", "abc"]);
    }

    #[test]
    fn model_and_effort_only_when_chosen() {
        let args = claude_args(None, Some("opus"), Some(""));
        assert!(args.windows(2).any(|w| w == ["--model", "opus"]));
        assert!(!args.contains(&"--effort".to_string()));
    }
}
