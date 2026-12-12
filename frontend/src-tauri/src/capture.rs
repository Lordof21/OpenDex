// A window's screenshot (into Pictures) and video recording (into Videos). The page sends the bytes as the raw body of the call;
// a recording is appended a piece at a time, so it never sits in memory and one cut short is still on disk.

use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};

const MAX_BYTES: usize = 64 * 1024 * 1024;

/// `%XX` decoding (the page encodes the file name so it fits a header).
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| text.get(i + 1..i + 3)).flatten();
        match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `folder/stem.ext`, or `stem (2).ext`… when it is taken: nothing is overwritten.
fn free_path(folder: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut path = folder.join(format!("{stem}.{ext}"));
    let mut n = 2;
    while path.exists() {
        path = folder.join(format!("{stem} ({n}).{ext}"));
        n += 1;
    }
    path
}

#[tauri::command]
pub fn save_screenshot(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(png) = request.body() else {
        return Err("no picture".into());
    };
    if png.len() > MAX_BYTES || !png.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("not a picture".into());
    }
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).map(percent_decode).unwrap_or_default();
    let folder = app.path().picture_dir().map_err(|e| e.to_string())?.join("OpenDeX");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = free_path(&folder, &crate::app_links::file_stem(&name, "OpenDeX"), "png");
    std::fs::write(&path, png).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Recordings being written. More than this at once is a fault, not a use.
const RECORDINGS_MAX: usize = 8;

#[derive(Default)]
pub struct Recordings {
    open: Mutex<HashMap<u32, (File, PathBuf)>>,
    next: AtomicU32,
}

/// The pages that were writing are gone (standby): their files are closed as they are.
pub fn forget_all(app: &AppHandle) {
    app.state::<Recordings>().open.lock().unwrap().clear();
}

#[tauri::command]
pub fn recording_start(app: AppHandle, name: String, extension: String) -> Result<u32, String> {
    if extension != "mp4" && extension != "webm" {
        return Err("unknown format".into());
    }
    let recordings = app.state::<Recordings>();
    let mut open = recordings.open.lock().unwrap();
    if open.len() >= RECORDINGS_MAX {
        // Windows closed while recording leave their entry behind; their files are complete up to the last piece.
        open.clear();
    }
    let folder = app.path().video_dir().map_err(|e| e.to_string())?.join("OpenDeX");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = free_path(&folder, &crate::app_links::file_stem(&name, "OpenDeX"), &extension);
    let file = File::create_new(&path).map_err(|e| e.to_string())?;
    let id = recordings.next.fetch_add(1, Ordering::SeqCst) + 1;
    open.insert(id, (file, path));
    Ok(id)
}

#[tauri::command]
pub fn recording_append(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(piece) = request.body() else {
        return Err("no data".into());
    };
    let id: u32 = request.headers().get("x-id").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).ok_or("no recording")?;
    if piece.len() > MAX_BYTES {
        return Err("too large".into());
    }
    let recordings = app.state::<Recordings>();
    let mut open = recordings.open.lock().unwrap();
    let (file, _) = open.get_mut(&id).ok_or("no recording")?;
    file.write_all(piece).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn recording_finish(app: AppHandle, id: u32) -> Result<String, String> {
    let (file, path) = app.state::<Recordings>().open.lock().unwrap().remove(&id).ok_or("no recording")?;
    file.sync_all().map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::{free_path, percent_decode};

    #[test]
    fn reads_the_encoded_name() {
        assert_eq!(percent_decode("WhatsApp%202026-12-10%20%C3%A7"), "WhatsApp 2026-12-10 ç");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz"), "%zz");
    }

    #[test]
    fn never_overwrites() {
        let dir = std::env::temp_dir().join(format!("opendex-shot-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(free_path(&dir, "a", "png"), dir.join("a.png"));
        std::fs::write(dir.join("a.png"), b"x").unwrap();
        assert_eq!(free_path(&dir, "a", "png"), dir.join("a (2).png"));
        assert_eq!(free_path(&dir, "a", "mp4"), dir.join("a.mp4"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
