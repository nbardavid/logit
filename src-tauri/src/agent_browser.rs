//! The `browser` and `point` tools an agent has on the right panel's Browser: what they take,
//! the files they may touch, and how the window's answer reads. The work itself is `drive.rs`'s,
//! in the window.

use std::path::{Path, PathBuf};

use base64::Engine;
use serde_json::{json, Value};

use crate::blocks::MAX_NOTE;
use crate::store::Workspace;

pub const BROWSER: &str = "Works in logit's own Browser, beside this chat: a real page of a \
server on this Mac (localhost), whole, that the user can watch and use too. Use it, not another \
browser tool, to open, test, read or picture this workspace's app. Give `url` to open a page \
(leave it out to go on with the one you are on), and every step you already know in one call: \
they run in order, each once the page has settled from the last, and stop at the first that \
fails. `read` gives the page as text, each control with a ref (e12) good until it leaves the \
page; a `target` is a ref, the words the user sees, or a CSS selector. Prefer read to screenshot, \
which is for how it looks. To show the user something at work, film it: `record`, your steps, each that matters with a `note`, then `stop`; loading and waiting are cut out. The answer says where the page ended up and any error it logged.";

pub const POINT: &str = "Points at one thing for the user, in the Browser beside this chat: \
brings the page forward, dims the rest and says your sentence next to it. For when a place says \
it better than words: the button you changed, what looks wrong, where they must decide. One \
place per call, in the order they should look, and not at every change.";

const KINDS: [&str; 20] = [
    "read",
    "click",
    "type",
    "press",
    "select",
    "hover",
    "scroll",
    "wait",
    "screenshot",
    "upload",
    "logs",
    "eval",
    "open",
    "back",
    "reload",
    "size",
    "accept",
    "dismiss",
    "record",
    "stop",
];
const MAX_STEPS: usize = 30;
const MAX_UPLOAD: u64 = 5 * 1024 * 1024;

pub fn browser_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "url": { "type": "string", "description": "The page to work in, e.g. http://localhost:5173/orders. Its server must be running." },
            "steps": {
                "type": "array",
                "maxItems": MAX_STEPS,
                "description": "What to do there, in order. Default: read.",
                "items": {
                    "type": "object",
                    "properties": {
                        "do": {
                            "type": "string",
                            "enum": KINDS,
                            "description": "read: the page (or `target`) as text; `text` keeps only the lines that say it. \
    click. type: `text` replaces what the field holds. press: a key in `text` (Enter, Cmd+K). \
    select: `text` is the option of a native list. hover. scroll: to `target`, or `text` down, up, top, bottom. \
    wait: until `target` shows, or `ms`. screenshot: what is on screen, or `target`. upload: the file at `path` into `target`. \
    logs: console lines and requests; `text` filters. eval: JavaScript in `text`, its value comes back. \
    open: the address in `text`. back. reload. size: `text` desktop (1240 x 1000, the default), wide (1440), large, tablet, phone or fit. \
    accept, dismiss: how the page's confirm() is answered from here on in this call (accepted by default). \
    record: films the page from here on, across calls too; go to the right page first. \
    stop: ends the film, saved at `path` (.mp4); its answer is the clip ready for show or report, notes timed.",
                        },
                        "target": { "type": "string", "description": "A ref (e12), the words the user sees, or a CSS selector." },
                        "text": { "type": "string" },
                        "path": { "type": "string", "description": "In this worktree: where a screenshot is also saved (.png or .jpg), where a film is (.mp4), or the file to upload (5 MB)." },
                        "note": { "type": "string", "maxLength": MAX_NOTE, "description": "While filming: what the viewer sees happen at this step, one short plain sentence in the user's language." },
                        "ms": { "type": "integer", "description": "wait: how long, at most 30000." },
                        "submit": { "type": "boolean", "description": "type: then press Enter." },
                        "double": { "type": "boolean", "description": "click: twice." },
                        "max": { "type": "integer", "description": "read: characters at most (6000)." },
                    },
                    "required": ["do"],
                },
            },
        },
    })
}

pub fn point_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "url": { "type": "string", "description": "The page it is on; leave it out for the one you are on." },
            "target": { "type": "string", "description": "A ref (e12), the words the user sees, or a CSS selector." },
            "note": { "type": "string", "maxLength": 200, "description": "One short sentence, in the user's language, said next to it." },
        },
        "required": ["target"],
    })
}

/// The steps the window runs, their files checked: read here for an upload, a full path inside
/// the worktree for a screenshot kept.
pub fn steps(w: &Workspace, args: &Value) -> Result<Vec<Value>, String> {
    let given = match &args["steps"] {
        Value::Null => vec![],
        Value::Array(steps) => steps.clone(),
        _ => return Err("`steps` is a list of {do, …}".into()),
    };
    if given.is_empty() {
        return Ok(vec![json!({ "do": "read" })]);
    }
    if given.len() > MAX_STEPS {
        return Err(format!("{MAX_STEPS} steps at most in one call"));
    }
    let mut accept = true;
    let mut out = vec![];
    for (n, mut step) in given.into_iter().enumerate() {
        let kind = step["do"].as_str().unwrap_or_default().to_string();
        if !KINDS.contains(&kind.as_str()) {
            return Err(format!(
                "step {}: `do` is one of {}",
                n + 1,
                KINDS.join(", ")
            ));
        }
        if matches!(kind.as_str(), "accept" | "dismiss") {
            accept = kind == "accept";
            continue;
        }
        if let Some(path) = step["path"].as_str().map(String::from) {
            let at = |e: String| format!("step {}: {e}", n + 1);
            if w.boat.is_some() {
                return Err(at("`path` needs a workspace on this Mac".into()));
            }
            let tree = Path::new(&w.path);
            match kind.as_str() {
                "screenshot" => {
                    let kinds = ["png", "jpg", "jpeg"];
                    let to = kept_at(tree, &path, &kinds, "a screenshot is saved as .png or .jpg");
                    step["path"] = json!(to.map_err(at)?);
                }
                "stop" => {
                    let to = kept_at(tree, &path, &["mp4"], "a film is saved as .mp4");
                    step["path"] = json!(to.map_err(at)?);
                }
                "upload" => {
                    step["file"] = sent(tree, &path).map_err(at)?;
                    step["path"] = Value::Null;
                }
                _ => {}
            }
        } else if matches!(kind.as_str(), "upload" | "stop") {
            return Err(format!("step {}: {kind} needs a `path`", n + 1));
        }
        if let Some(note) = step["note"].as_str().map(|t| t.trim().to_string()) {
            if kind == "stop" {
                return Err(format!(
                    "step {}: stop takes no `note`: put it on the last step to see",
                    n + 1
                ));
            }
            let how = "one short sentence, read while the clip plays";
            crate::report::short(&note, &format!("step {}: note", n + 1), MAX_NOTE, how)?;
            step["note"] = json!(note);
        }
        if let Some(step) = step.as_object_mut() {
            step.retain(|_, v| !v.is_null());
            step.insert("accept".into(), json!(accept));
        }
        out.push(step);
    }
    Ok(out)
}

/// Where a screenshot or a film goes: a file of one of these `kinds`, in a folder of the worktree.
fn kept_at(tree: &Path, path: &str, kinds: &[&str], or: &str) -> Result<PathBuf, String> {
    let file = tree.join(path);
    let name = file.file_name().ok_or("`path` names no file")?;
    let ext = file
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !kinds.contains(&ext.as_str()) {
        return Err(or.into());
    }
    let folder = file.parent().unwrap_or(tree);
    if !folder.is_dir() {
        return Err(format!("{} does not exist", folder.display()));
    }
    let to = crate::blocks::inside(tree, folder, "path")?.join(name);
    // A link there would send the picture out of the worktree.
    if to.is_symlink() {
        return Err(format!("{path} is a link"));
    }
    Ok(to)
}

/// A file as the page receives it.
fn sent(tree: &Path, path: &str) -> Result<Value, String> {
    let file = crate::blocks::inside(tree, &tree.join(path), "path")?;
    let about = std::fs::metadata(&file).map_err(|e| format!("{path}: {e}"))?;
    if !about.is_file() || about.len() > MAX_UPLOAD {
        return Err(format!("{path} is not a file of 5 MB at most"));
    }
    let bytes = std::fs::read(&file).map_err(|e| format!("{path}: {e}"))?;
    let ext = file.extension().unwrap_or_default().to_string_lossy();
    Ok(json!({
        "name": file.file_name().unwrap_or_default().to_string_lossy(),
        "type": mime(&ext.to_lowercase()),
        "data": base64::engine::general_purpose::STANDARD.encode(bytes),
    }))
}

fn mime(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "csv" => "text/csv",
        "txt" | "md" => "text/plain",
        "json" => "application/json",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "zip" => "application/zip",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        _ => "application/octet-stream",
    }
}

const SIGN_IN: &str = "The page went to another site, where you may only point, not read or act: \
most likely a sign-in. Ask the user to sign in there, in the Browser on the right (the session \
is kept), then go on.";

/// The window's answer as the tool's result: words for each step, the pictures where they were
/// taken. A step that failed makes the call an error.
pub fn told(steps: &[Value], answer: &Value) -> Value {
    let mut content: Vec<Value> = vec![];
    let mut words = String::new();
    let mut say = |line: &str| {
        words.push_str(line);
        words.push('\n');
    };
    let done = answer["steps"].as_array().cloned().unwrap_or_default();
    let mut failed = answer["opened"] == false;
    if let Some(url) = answer["url"].as_str() {
        let title = answer["title"].as_str().unwrap_or_default();
        say(format!("{title} · {url}").trim_start_matches(" · "));
    }
    let mut pictures = vec![];
    for (n, result) in done.iter().enumerate() {
        let step = match failed && answer["opened"] == false {
            true => "open".to_string(),
            false => name_of(steps.get(n).unwrap_or(&Value::Null)),
        };
        let step = format!("{}. {step}", n + 1);
        if result["ok"] == true {
            let text = result["text"].as_str().unwrap_or_default();
            match text.contains('\n') {
                true => say(&format!("{step}:\n{text}")),
                false if text.is_empty() => say(&step),
                false => say(&format!("{step}: {text}")),
            }
            if let Some(file) = result["image"].as_str() {
                pictures.push(file.to_string());
            }
        } else {
            failed = true;
            match result["error"].as_str() {
                Some(e) => say(&format!("{step} FAILED: {e}")),
                None => say(&format!("{step} FAILED")),
            }
        }
    }
    if !answer["away"].is_null() {
        say(SIGN_IN);
    }
    let left = answer["left"].as_u64().unwrap_or(0);
    if left > 0 {
        let why = if failed {
            ""
        } else {
            ": out of time, send them again"
        };
        say(&format!("{left} step(s) not run{why}"));
    }
    for (key, title) in [("asked", "The page asked"), ("errors", "The page logged")] {
        for line in answer[key].as_array().into_iter().flatten() {
            say(&format!("{title}: {}", line.as_str().unwrap_or_default()));
        }
    }
    content.push(json!({ "type": "text", "text": words.trim_end() }));
    for file in pictures {
        let bytes = std::fs::read(&file);
        let _ = std::fs::remove_file(&file);
        content.push(match bytes {
            Ok(bytes) => json!({
                "type": "image",
                "mimeType": "image/jpeg",
                "data": base64::engine::general_purpose::STANDARD.encode(bytes),
            }),
            Err(_) => json!({ "type": "text", "text": "(its picture was lost)" }),
        });
    }
    json!({ "content": content, "isError": failed })
}

fn name_of(step: &Value) -> String {
    let kind = step["do"].as_str().unwrap_or("step");
    let what = match kind {
        "eval" => "",
        _ => step["target"]
            .as_str()
            .or(step["text"].as_str())
            .unwrap_or(""),
    };
    let what: String = what.chars().take(60).collect();
    if what.is_empty() {
        kind.into()
    } else {
        format!("{kind} \"{what}\"")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree() -> (PathBuf, Workspace) {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("logit-agent-{}-{n}", std::process::id()));
        std::fs::create_dir_all(dir.join("shots")).unwrap();
        let w = serde_json::from_value(json!({
            "id": "w", "projectId": "p", "name": "amber", "branch": "b", "base": "main",
            "path": dir, "createdAt": 0,
        }))
        .unwrap();
        (dir, w)
    }

    #[test]
    fn no_step_reads_the_page() {
        let (dir, w) = tree();
        assert_eq!(steps(&w, &json!({})).unwrap(), [json!({ "do": "read" })]);
        assert!(steps(&w, &json!({ "steps": [{ "do": "dance" }] })).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn dismiss_holds_for_the_steps_after_it() {
        let (dir, w) = tree();
        let asked = json!({ "steps": [
            { "do": "click", "target": "A" }, { "do": "dismiss" }, { "do": "click", "target": "B" },
        ] });
        let out = steps(&w, &asked).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(
            (&out[0]["accept"], &out[1]["accept"]),
            (&json!(true), &json!(false))
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn files_stay_inside_the_worktree() {
        let (dir, w) = tree();
        std::fs::write(dir.join("a.csv"), "x").unwrap();
        std::os::unix::fs::symlink("/etc/hosts", dir.join("shots/l.png")).unwrap();
        let one = |kind: &str, path: &str| {
            steps(
                &w,
                &json!({ "steps": [{ "do": kind, "target": "f", "path": path }] }),
            )
        };
        assert!(one("screenshot", "shots/a.png").is_ok());
        for bad in ["../a.png", "shots/a.txt", "none/a.png", "shots/l.png"] {
            assert!(one("screenshot", bad).is_err(), "{bad}");
        }
        assert!(one("stop", "shots/a.mp4").is_ok());
        assert!(one("stop", "shots/a.png").is_err());
        assert!(one("stop", "../a.mp4").is_err());
        let sent = one("upload", "a.csv").unwrap();
        assert_eq!(sent[0]["file"]["type"], "text/csv");
        assert_eq!(sent[0]["file"]["data"], "eA==");
        assert!(one("upload", "/etc/hosts").is_err());
        assert!(one("upload", "shots").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_film_is_told_as_it_goes() {
        let (dir, w) = tree();
        let film = |note: &str, last: Value| {
            let step = json!({ "do": "click", "target": "Pay", "note": note });
            steps(&w, &json!({ "steps": [{ "do": "record" }, step, last] }))
        };
        let end = json!({ "do": "stop", "path": "a.mp4" });
        let out = film(" You pay. ", end.clone()).unwrap();
        assert_eq!(out[1]["note"], "You pay.");
        assert_eq!(
            out[2]["path"],
            json!(dir.canonicalize().unwrap().join("a.mp4"))
        );
        assert!(film(&"a".repeat(121), end)
            .unwrap_err()
            .contains("at most 120"));
        assert!(film("You pay.", json!({ "do": "stop" })).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_step_is_an_error_that_says_what_did_not_run() {
        let asked = [
            json!({ "do": "read" }),
            json!({ "do": "click", "target": "Pay" }),
            json!({ "do": "read" }),
        ];
        let told = told(
            &asked,
            &json!({
                "opened": true, "url": "http://localhost:1/", "title": "Shop", "left": 1,
                "steps": [{ "ok": true, "text": "a\nb" }, { "ok": false, "error": "it is covered" }],
                "errors": ["boom"], "asked": [],
            }),
        );
        assert_eq!(told["isError"], true);
        assert_eq!(
            told["content"][0]["text"],
            "Shop · http://localhost:1/\n1. read:\na\nb\n2. click \"Pay\" FAILED: it is covered\n\
             1 step(s) not run\nThe page logged: boom"
        );
    }

    #[test]
    fn pictures_come_after_the_words_and_leave_no_file() {
        let file = std::env::temp_dir().join(format!("logit-shot-{}.jpg", std::process::id()));
        std::fs::write(&file, "x").unwrap();
        let told = told(
            &[json!({ "do": "screenshot" })],
            &json!({ "opened": true, "left": 0, "steps": [{ "ok": true, "image": file }] }),
        );
        assert_eq!(told["isError"], false);
        assert_eq!(told["content"][1]["data"], "eA==");
        assert!(!file.exists());
    }
}
