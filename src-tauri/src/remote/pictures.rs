//! Pictures made to a phone's size: a Mac's screenshot weighs megabytes, its screen shows a
//! tenth of them. macOS does the work (`sips`), once per picture: the small one is kept in the
//! data folder (`small/`), as long as a transcript is.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::Value;
use sha2::{Digest, Sha256};

/// Under this long (in base64), a picture goes as it is.
const LIGHT: usize = 150_000;
/// Its longest side, in pixels: sharp on a phone, zoomed in twice.
const SIDE: &str = "1600";
const QUALITY: &str = "70";

fn dir() -> Option<PathBuf> {
    let dir = crate::store::data_dir().join("small");
    std::fs::create_dir_all(&dir).ok()?;
    static PRUNED: std::sync::Once = std::sync::Once::new();
    PRUNED.call_once(|| crate::chat::prune(&dir));
    Some(dir)
}

/// A picture (base64) as a lighter JPEG (base64); None when it goes as it is.
fn small(mime: &str, data: &str) -> Option<String> {
    if data.len() < LIGHT || !["image/png", "image/jpeg", "image/webp"].contains(&mime) {
        return None;
    }
    small_in(&dir()?, data)
}

fn small_in(dir: &Path, data: &str) -> Option<String> {
    let hash = Sha256::digest(data.as_bytes());
    let name: String = hash.iter().take(16).map(|b| format!("{b:02x}")).collect();
    let kept = dir.join(format!("{name}.jpg"));
    if !kept.is_file() {
        static PART: AtomicU64 = AtomicU64::new(0);
        let n = PART.fetch_add(1, Ordering::Relaxed);
        let part = |end: &str| dir.join(format!("{name}.{}-{n}.{end}", std::process::id()));
        let (from, to) = (part("in"), part("out.jpg"));
        std::fs::write(&from, STANDARD.decode(data).ok()?).ok()?;
        let done = std::process::Command::new("/usr/bin/sips")
            .args(["-Z", SIDE, "-s", "format", "jpeg", "-s", "formatOptions"])
            .arg(QUALITY)
            .arg(&from)
            .arg("--out")
            .arg(&to)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        let _ = std::fs::remove_file(&from);
        if !done.is_ok_and(|s| s.success()) {
            let _ = std::fs::remove_file(&to);
            return None;
        }
        // Renamed into place: nobody reads half a picture.
        std::fs::rename(&to, &kept).ok()?;
    }
    let out = STANDARD.encode(std::fs::read(&kept).ok()?);
    (out.len() < data.len()).then_some(out)
}

/// Every heavy picture in `v` made light: `data:` URLs, and images as Claude takes them.
pub fn shrink(v: &mut Value) {
    let mut heavy = Vec::new();
    find(v, &mut heavy);
    // Side by side: a page may hold dozens.
    for some in heavy.chunks_mut(6) {
        std::thread::scope(|s| {
            for picture in some {
                s.spawn(|| lighten(picture));
            }
        });
    }
}

fn is_source(v: &Value) -> bool {
    v["type"] == "base64" && v["data"].as_str().is_some_and(|d| d.len() >= LIGHT)
}

fn find<'a>(v: &'a mut Value, heavy: &mut Vec<&'a mut Value>) {
    let picture = match &*v {
        Value::String(s) => s.len() >= LIGHT && s.starts_with("data:image/"),
        Value::Object(_) => is_source(v),
        _ => false,
    };
    if picture {
        return heavy.push(v);
    }
    match v {
        Value::Array(items) => items.iter_mut().for_each(|i| find(i, heavy)),
        Value::Object(m) => m.values_mut().for_each(|i| find(i, heavy)),
        _ => {}
    }
}

fn lighten(v: &mut Value) {
    if let Value::String(url) = v {
        let light = url
            .strip_prefix("data:")
            .and_then(|u| u.split_once(";base64,"))
            .and_then(|(mime, data)| small(mime, data));
        if let Some(light) = light {
            *url = format!("data:image/jpeg;base64,{light}");
        }
        return;
    }
    let light = small(
        v["media_type"].as_str().unwrap_or(""),
        v["data"].as_str().unwrap_or(""),
    );
    if let Some(light) = light {
        v["media_type"] = "image/jpeg".into();
        v["data"] = light.into();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn light_pictures_and_words_are_left_alone() {
        let v = json!({ "a": "data:image/png;base64,AAAA", "b": "x".repeat(LIGHT + 1),
            "c": { "type": "base64", "media_type": "image/png", "data": "AAAA" } });
        let mut out = v.clone();
        shrink(&mut out);
        assert_eq!(out, v);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_heavy_picture_is_made_smaller_once() {
        let dir = std::env::temp_dir().join(format!("logit-small-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // Noise, 2000 × 1000, as an uncompressed bitmap: sips tells a picture by its bytes.
        let (w, h) = (2000u32, 1000u32);
        let size = w * h * 3;
        let mut bmp = b"BM".to_vec();
        for n in [
            54 + size,
            0,
            54,
            40,
            w,
            h,
            1 | 24 << 16,
            0,
            size,
            2835,
            2835,
            0,
            0,
        ] {
            bmp.extend(n.to_le_bytes());
        }
        let mut seed = 7u32;
        bmp.extend((0..size).map(|_| {
            seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            (seed >> 16) as u8
        }));
        let data = STANDARD.encode(&bmp);
        let light = small_in(&dir, &data).expect("smaller");
        assert!(light.len() < data.len() / 2);
        assert_eq!(&STANDARD.decode(&light).unwrap()[..2], b"\xff\xd8");
        assert_eq!(small_in(&dir, &data), Some(light));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
