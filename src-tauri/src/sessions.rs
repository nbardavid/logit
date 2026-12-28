//! The project's earlier Claude sessions, for `/resume`: Claude Code keeps one transcript per
//! session under `projects/<cwd as a slug>/<id>.jsonl`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::State;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub cwd: String,
    pub title: String,
    pub first_prompt: String,
    pub updated_at: u64,
    pub size_bytes: u64,
}

/// Claude names a transcript folder after the cwd, every non-alphanumeric char as `-`.
fn slug(path: &Path) -> String {
    path.to_string_lossy()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

pub fn sessions_in(root: &Path, roots: &[PathBuf]) -> Vec<Session> {
    let slugs: Vec<String> = roots.iter().map(|r| slug(r)).collect();
    let files = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|d| {
            let name = d.file_name().to_string_lossy().into_owned();
            slugs.iter().any(|s| name.starts_with(s.as_str()))
        })
        .flat_map(|d| std::fs::read_dir(d.path()).into_iter().flatten().flatten())
        .map(|f| f.path())
        .collect::<Vec<_>>();
    // Transcripts are read side by side, a few workers sharing the list: a project with
    // hundreds of them opens at once.
    let next = std::sync::atomic::AtomicUsize::new(0);
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get().min(8));
    let mut out: Vec<Session> = std::thread::scope(|s| {
        let handles: Vec<_> = (0..workers)
            .map(|_| {
                s.spawn(|| {
                    let mut found = Vec::new();
                    loop {
                        let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        let Some(file) = files.get(i) else { break };
                        found.extend(session(file, roots));
                    }
                    found
                })
            })
            .collect();
        handles
            .into_iter()
            .flat_map(|h| h.join().unwrap_or_default())
            .collect()
    });
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out
}

const HARNESS: [&str; 4] = ["<command-", "<local-command-", "<system-reminder", "<bash-"];

/// What a transcript says of itself, read once per version of the file: a session row
/// without its cwd filter, or `None` for a transcript that is not one.
type Parsed = Option<Session>;

/// Transcripts already read, by path, with the modification time and size they were read at:
/// `/resume` opened again reads only what changed since.
type Seen = Mutex<HashMap<PathBuf, (u64, u64, Parsed)>>;

fn cache() -> &'static Seen {
    static CACHE: OnceLock<Seen> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// One transcript as a row, if it is a main session whose cwd lies in one of `roots`.
fn session(file: &Path, roots: &[PathBuf]) -> Option<Session> {
    let name = file.file_name()?.to_str()?;
    let id = name.strip_suffix(".jsonl")?;
    if id.starts_with("agent-") {
        return None;
    }
    let meta = std::fs::metadata(file).ok()?;
    let updated_at = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_millis() as u64;
    let hit = cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(file)
        .filter(|(at, len, _)| *at == updated_at && *len == meta.len())
        .map(|(_, _, parsed)| parsed.clone());
    let parsed = hit.unwrap_or_else(|| {
        let parsed = parse(file, id, updated_at, meta.len());
        cache()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(file.to_path_buf(), (updated_at, meta.len(), parsed.clone()));
        parsed
    })?;
    roots
        .iter()
        .any(|r| Path::new(&parsed.cwd).starts_with(r))
        .then_some(parsed)
}

/// Reads a transcript to its end (a title can come anywhere): its cwd, title and first prompt.
fn parse(file: &Path, id: &str, updated_at: u64, size_bytes: u64) -> Parsed {
    use std::io::BufRead;
    let reader = std::io::BufReader::new(std::fs::File::open(file).ok()?);
    let (mut cwd, mut prompt) = (None::<String>, None::<String>);
    let (mut custom, mut ai) = (None::<String>, None::<String>);
    for line in reader.lines() {
        let Ok(line) = line else { break };
        let title_line =
            line.contains(r#""type":"custom-title""#) || line.contains(r#""type":"ai-title""#);
        let wants_cwd = cwd.is_none() && line.contains(r#""cwd":"#);
        let wants_prompt = prompt.is_none() && line.contains(r#""type":"user""#);
        if !(title_line || wants_cwd || wants_prompt) {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        if let Some(t) = v["customTitle"].as_str() {
            custom = Some(t.into());
        }
        if let Some(t) = v["aiTitle"].as_str() {
            ai = Some(t.into());
        }
        if wants_cwd {
            if let Some(c) = v["cwd"].as_str() {
                cwd = Some(c.into());
            }
        }
        if wants_prompt && v["type"] == "user" && v["isMeta"] != true {
            let content = &v["message"]["content"];
            let text = content.as_str().or_else(|| {
                content.as_array()?.iter().find(|b| b["type"] == "text")?["text"].as_str()
            });
            // Its own words: what the user pointed at comes after them (src/chat/grab.ts).
            let text = text.unwrap_or("").split("<grabbed>").next();
            // Another agent's message (exchange.rs) is its text, not the block's head.
            let text = text.unwrap_or("").trim();
            let text = match text.strip_prefix("<relay>") {
                Some(block) => block.split_once("\n\n").map_or("", |(_, said)| said),
                None => text,
            };
            let text = text.trim_end().trim_end_matches("</relay>").trim();
            if !text.is_empty() && !HARNESS.iter().any(|h| text.starts_with(h)) {
                prompt = Some(text.chars().take(200).collect());
            }
        }
    }
    Some(Session {
        id: id.into(),
        cwd: cwd?,
        title: custom.or(ai).unwrap_or_default(),
        first_prompt: prompt.unwrap_or_default(),
        updated_at,
        size_bytes,
    })
}

/// Every session of a project: its main checkout, its git worktrees, and the app's worktrees
/// folder for it (so deleted workspaces' sessions still show).
#[tauri::command(async)]
pub fn claude_sessions(
    store: State<'_, crate::store::Store>,
    project_id: String,
) -> Result<Vec<Session>, String> {
    let data = crate::store::data_dir();
    let project = store.project(&project_id).ok_or("unknown project")?;
    let mut roots = vec![
        PathBuf::from(&project.path),
        data.join("worktrees").join(&project.id),
    ];
    // The previous app's workspaces of this project keep their sessions listed.
    if let Some(legacy) = crate::store::legacy_data_dir() {
        let legacy = legacy.join("worktrees").join(&project.id);
        if legacy.exists() {
            roots.push(legacy);
        }
    }
    let listed = std::process::Command::new("git")
        .args(["worktree", "list", "--porcelain"])
        .current_dir(&project.path)
        .env("PATH", crate::git::tool_path())
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    roots.extend(
        listed
            .lines()
            .filter_map(|l| l.strip_prefix("worktree "))
            .map(PathBuf::from),
    );
    let home = std::env::var("HOME").unwrap_or_default();
    let root = std::env::var("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| Path::new(&home).join(".claude"))
        .join("projects");
    Ok(sessions_in(&root, &roots))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, UNIX_EPOCH};

    fn transcript(root: &Path, cwd: &str, id: &str, lines: &[serde_json::Value], at: u64) {
        let dir = root.join(slug(Path::new(cwd)));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join(format!("{id}.jsonl"));
        let body: Vec<String> = lines.iter().map(|l| l.to_string()).collect();
        std::fs::write(&file, body.join("\n")).unwrap();
        std::fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_modified(UNIX_EPOCH + Duration::from_secs(at))
            .unwrap();
    }

    #[test]
    fn lists_the_projects_sessions_newest_first() {
        use serde_json::json;
        let root = std::env::temp_dir().join(format!("logit-sessions-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let user = |cwd: &str, text: &str| json!({ "cwd": cwd, "type": "user", "message": { "role": "user", "content": text } });
        transcript(
            &root,
            "/p/app",
            "a",
            &[
                json!({ "type": "custom-title", "customTitle": "Mine" }),
                user("/p/app", "<command-name>/clear</command-name>"),
                user("/p/app", "<grabbed>\n1. button \"Pay\"\n</grabbed>"),
                user("/p/app", "<relay>\nnote\nfrom: codex\n\n</relay>"),
                user(
                    "/p/app",
                    "fix the tests\n\n<grabbed>\n1. link \"Tests\"\n</grabbed>",
                ),
                json!({ "type": "ai-title", "aiTitle": "Auto" }),
            ],
            1_000,
        );
        transcript(
            &root,
            "/p/app/sub",
            "b",
            &[
                json!({ "cwd": "/p/app/sub", "type": "user", "isMeta": true, "message": { "content": "meta" } }),
                json!({ "cwd": "/p/app/sub", "type": "user", "message": { "content": [{ "type": "text", "text": "  hello  " }] } }),
            ],
            2_000,
        );
        transcript(
            &root,
            "/p/app-old",
            "c",
            &[user("/p/app-old", "elsewhere")],
            3_000,
        );
        transcript(&root, "/p/app", "agent-x", &[user("/p/app", "side")], 4_000);

        let got = sessions_in(&root, &[PathBuf::from("/p/app")]);
        let rows: Vec<_> = got
            .iter()
            .map(|s| {
                (
                    s.id.as_str(),
                    s.cwd.as_str(),
                    s.title.as_str(),
                    s.first_prompt.as_str(),
                    s.updated_at,
                )
            })
            .collect();
        assert_eq!(
            rows,
            [
                ("b", "/p/app/sub", "", "hello", 2_000_000),
                ("a", "/p/app", "Mine", "fix the tests", 1_000_000),
            ]
        );
        assert!(got[0].size_bytes > 0);
        let _ = std::fs::remove_dir_all(root);
    }
}
