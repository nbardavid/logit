//! The images Claude looks at (a screenshot a tool took, a picture it read), shown in the chat
//! by themselves. They come inside tool results as base64: each is written once to the data
//! folder (`seen/`) and its result names it instead (`logitSeen`), so neither the host, the
//! window nor a kept transcript holds megabytes of text per screenshot.

use std::path::{Path, PathBuf};

use base64::Engine;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

/// How a result, then the window, names one: `seen:<hash>.<ext>`.
pub const PREFIX: &str = "seen:";

fn dir() -> Option<PathBuf> {
    // Tests never write to the real data folder.
    if cfg!(test) && std::env::var_os("LOGIT_HOME").is_none() {
        return None;
    }
    let dir = crate::store::data_dir().join("seen");
    std::fs::create_dir_all(&dir).ok()?;
    static PRUNED: std::sync::Once = std::sync::Once::new();
    PRUNED.call_once(|| crate::chat::prune(&dir));
    Some(dir)
}

/// A line Claude printed, its tool results' images moved to files; any other line as it is.
pub fn offload(line: String) -> String {
    if !line.contains("\"tool_result\"") || !line.contains("\"base64\"") {
        return line;
    }
    let Some(dir) = dir() else { return line };
    let Ok(Value::Object(mut m)) = serde_json::from_str(&line) else {
        return line;
    };
    if !offload_in(&mut m, &dir) {
        return line;
    }
    // Claude Code's own copy of the same result, which the window never reads.
    m.remove("tool_use_result");
    m.remove("toolUseResult");
    Value::Object(m).to_string()
}

/// `offload`, on a parsed line, to the data folder.
pub fn offload_line(m: &mut Map<String, Value>) {
    if let Some(dir) = dir() {
        offload_in(m, &dir);
    }
}

/// Whether an image moved. One that can't be written stays in the line.
fn offload_in(m: &mut Map<String, Value>, dir: &Path) -> bool {
    let mut moved = false;
    let parts = m
        .get_mut("message")
        .and_then(|message| message.get_mut("content"))
        .and_then(Value::as_array_mut);
    for part in parts.into_iter().flatten() {
        if part["type"] != "tool_result" {
            continue;
        }
        let mut names: Vec<Value> = Vec::new();
        if let Some(items) = part["content"].as_array_mut() {
            items.retain(|item| match write(item, dir) {
                Some(name) => {
                    names.push(format!("{PREFIX}{name}").into());
                    false
                }
                None => true,
            });
        }
        if !names.is_empty() {
            part["logitSeen"] = names.into();
            moved = true;
        }
    }
    moved
}

/// Writes an image block's picture, named after its content; None for any other block.
fn write(item: &Value, dir: &Path) -> Option<String> {
    let source = &item["source"];
    if item["type"] != "image" || source["type"] != "base64" {
        return None;
    }
    let ext = match source["media_type"].as_str()? {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => return None,
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(source["data"].as_str()?)
        .ok()?;
    let hash: String = Sha256::digest(&bytes)
        .iter()
        .take(16)
        .map(|b| format!("{b:02x}"))
        .collect();
    let name = format!("{hash}.{ext}");
    let file = dir.join(&name);
    if !file.exists() {
        // Renamed into place: the window never reads half a picture.
        static PART: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = PART.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let part = dir.join(format!("{name}.{}-{n}.part", std::process::id()));
        std::fs::write(&part, bytes).ok()?;
        std::fs::rename(&part, &file).ok()?;
    }
    Some(name)
}

/// Whether `name` is one `write` gives: never a path.
fn ours(name: &str) -> bool {
    name.split_once('.').is_some_and(|(hash, ext)| {
        !hash.is_empty()
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
            && matches!(ext, "png" | "jpg" | "webp" | "gif")
    })
}

/// The file a `seen:` name stands for: only one this module wrote.
pub fn file(name: &str) -> Result<PathBuf, String> {
    if !ours(name) {
        return Err(format!("{name} is not an image Claude saw"));
    }
    let file = crate::store::data_dir().join("seen").join(name);
    if !file.is_file() {
        return Err(format!(
            "no file for this image any more: they are kept {} days",
            crate::chat::KEPT_DAYS
        ));
    }
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_results_images_become_files_it_names() {
        let dir = std::env::temp_dir().join(format!("logit-seen-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let image = |media: &str, data: &str| json!({ "type": "image", "source": { "type": "base64", "media_type": media, "data": data } });
        let line = json!({ "type": "user", "message": { "content": [
            { "type": "tool_result", "tool_use_id": "t1", "content": [
                { "type": "text", "text": "Took a screenshot" },
                image("image/png", "cG5nIQ=="),
                image("image/png", "cG5nIQ=="),
                image("image/svg+xml", "cG5nIQ=="),
                image("image/png", "not base64"),
            ] },
            // The user's own picture is not one Claude went to see.
            image("image/png", "cG5nIQ=="),
        ] } });
        let Value::Object(mut m) = line else {
            unreachable!()
        };
        assert!(offload_in(&mut m, &dir));
        let part = &m["message"]["content"][0];
        assert_eq!(part["content"].as_array().unwrap().len(), 3);
        let seen = part["logitSeen"].as_array().unwrap();
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0], seen[1]);
        let name = seen[0].as_str().unwrap().strip_prefix(PREFIX).unwrap();
        assert!(ours(name));
        assert_eq!(std::fs::read(dir.join(name)).unwrap(), b"png!");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        assert_eq!(m["message"]["content"][1]["type"], "image");
        assert!(!offload_in(&mut m, &dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_a_name_written_here_is_read() {
        for bad in [
            "",
            "a",
            "../a.png",
            "ab/../c.png",
            "ab.svg",
            ".png",
            "/etc/passwd",
        ] {
            assert!(!ours(bad), "{bad}");
        }
    }
}
