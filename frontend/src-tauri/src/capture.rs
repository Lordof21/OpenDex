// A window's screenshot and video recording. The page sends the bytes as the raw body of the call; a recording is appended a piece
// at a time, so it never sits in memory and one cut short is still on disk.
//
// Where they go: Pictures\OpenDeX and Videos\OpenDeX, or a folder the user chose for each (Settings › Windows & handoff). The chosen folder is
// picked in a NATIVE dialog and remembered here, in `~/.opendex/capture-folders.json`: the page never names a path to write to, so a
// script in the page cannot make the shell write anywhere it likes.

use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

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

// ─── Where captures go ───────────────────────────────────────────────────────────────────────────────────────────

/// The two places a capture can go; each has its own folder.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Screenshots,
    Videos,
}

impl Kind {
    fn parse(text: &str) -> Result<Kind, String> {
        match text {
            "screenshots" => Ok(Kind::Screenshots),
            "videos" => Ok(Kind::Videos),
            _ => Err("unknown kind".into()),
        }
    }

    fn key(self) -> &'static str {
        match self {
            Kind::Screenshots => "screenshots",
            Kind::Videos => "videos",
        }
    }
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().home_dir().map_err(|e| e.to_string())?.join(".opendex").join("capture-folders.json"))
}

fn read_store(app: &AppHandle) -> Map<String, Value> {
    store_path(app)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| parse_store(&text))
        .unwrap_or_default()
}

/// The saved choices: a JSON object, anything else is no choice at all.
fn parse_store(text: &str) -> Option<Map<String, Value>> {
    match serde_json::from_str::<Value>(text).ok()? {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

fn write_store(app: &AppHandle, map: &Map<String, Value>) -> Result<(), String> {
    let path = store_path(app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_string_pretty(map).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn default_folder(app: &AppHandle, kind: Kind) -> Result<PathBuf, String> {
    let base = match kind {
        Kind::Screenshots => app.path().picture_dir(),
        Kind::Videos => app.path().video_dir(),
    };
    Ok(base.map_err(|e| e.to_string())?.join("OpenDeX"))
}

/// The folder the user chose for `kind`, when there is one.
fn custom_folder(app: &AppHandle, kind: Kind) -> Option<PathBuf> {
    let text = read_store(app).get(kind.key())?.as_str()?.trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(PathBuf::from(text))
    }
}

/// A folder captures can be written to: it exists (or can be made) and is a folder.
fn usable(path: &Path) -> bool {
    std::fs::create_dir_all(path).is_ok() && path.is_dir()
}

/// Where the next capture of this kind is written: the chosen folder, or — when that is gone (a drive that is not plugged in,
/// a folder that was deleted) — the default one, so a capture is never lost to a setting.
fn folder_for(app: &AppHandle, kind: Kind) -> Result<PathBuf, String> {
    if let Some(custom) = custom_folder(app, kind) {
        if usable(&custom) {
            return Ok(custom);
        }
    }
    let folder = default_folder(app, kind)?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    Ok(folder)
}

#[derive(Serialize)]
pub struct FolderInfo {
    /// What a capture is written to right now.
    path: String,
    /// The user chose it (not the default).
    custom: bool,
    /// The chosen folder cannot be used at the moment; `path` is the default that stands in for it.
    fallback: bool,
}

#[derive(Serialize)]
pub struct Folders {
    screenshots: FolderInfo,
    videos: FolderInfo,
}

fn info(app: &AppHandle, kind: Kind) -> Result<FolderInfo, String> {
    let custom = custom_folder(app, kind);
    let path = folder_for(app, kind)?;
    let fallback = custom.as_ref().is_some_and(|c| *c != path);
    Ok(FolderInfo { path: path.to_string_lossy().into_owned(), custom: custom.is_some(), fallback })
}

fn all_folders(app: &AppHandle) -> Result<Folders, String> {
    Ok(Folders { screenshots: info(app, Kind::Screenshots)?, videos: info(app, Kind::Videos)? })
}

#[tauri::command]
pub fn capture_folders(app: AppHandle) -> Result<Folders, String> {
    all_folders(&app)
}

/// A native folder picker for `kind`; the choice is remembered. `None`: cancelled. Blocks its (async-pool) thread, never the UI's.
#[tauri::command]
pub async fn capture_pick_folder(app: AppHandle, kind: String) -> Result<Option<Folders>, String> {
    let kind = Kind::parse(&kind)?;
    let start = folder_for(&app, kind).ok();
    let mut dialog = app.dialog().file();
    if let Some(start) = start {
        dialog = dialog.set_directory(start);
    }
    let Some(picked) = dialog.blocking_pick_folder().and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    // A folder the shell cannot write to would turn every capture into an error: say so now, not at the next screenshot.
    let probe = picked.join(".opendex-write-test");
    std::fs::write(&probe, b"x").map_err(|_| "folder not writable".to_string())?;
    let _ = std::fs::remove_file(&probe);
    let mut store = read_store(&app);
    store.insert(kind.key().into(), Value::String(picked.to_string_lossy().into_owned()));
    write_store(&app, &store)?;
    all_folders(&app).map(Some)
}

/// Back to Pictures\OpenDeX / Videos\OpenDeX.
#[tauri::command]
pub fn capture_reset_folder(app: AppHandle, kind: String) -> Result<Folders, String> {
    let kind = Kind::parse(&kind)?;
    let mut store = read_store(&app);
    store.remove(kind.key());
    write_store(&app, &store)?;
    all_folders(&app)
}

/// Whether `path` is a file inside one of `roots` (both resolved: `..` and links do not get out).
fn inside(path: &Path, roots: &[PathBuf]) -> bool {
    let Ok(target) = path.canonicalize() else { return false };
    target.is_file() && roots.iter().filter_map(|root| root.canonicalize().ok()).any(|root| target.starts_with(root))
}

/// "Show in folder" for a capture just made. Only files inside the capture folders (the chosen ones and the defaults): the page
/// cannot ask the shell to open anything else.
#[tauri::command]
pub fn capture_reveal(app: AppHandle, path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    let mut roots = Vec::new();
    for kind in [Kind::Screenshots, Kind::Videos] {
        roots.extend(folder_for(&app, kind).ok());
        roots.extend(default_folder(&app, kind).ok());
        roots.extend(custom_folder(&app, kind));
    }
    if !inside(&target, &roots) {
        return Err("not a capture".into());
    }
    reveal(&target).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn reveal(target: &Path) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    // Explorer reads `/select,"path"` as one argument; the quotes must be Explorer's, not the runtime's.
    std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", target.display())).spawn().map(|_| ())
}

#[cfg(target_os = "macos")]
fn reveal(target: &Path) -> std::io::Result<()> {
    std::process::Command::new("open").arg("-R").arg(target).spawn().map(|_| ())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn reveal(target: &Path) -> std::io::Result<()> {
    std::process::Command::new("xdg-open").arg(target.parent().unwrap_or(target)).spawn().map(|_| ())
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
    let folder = folder_for(&app, Kind::Screenshots)?;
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
    let folder = folder_for(&app, Kind::Videos)?;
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
    use super::{free_path, inside, parse_store, percent_decode, Kind};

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

    #[test]
    fn kinds_are_the_two_names_the_page_uses() {
        assert_eq!(Kind::parse("screenshots"), Ok(Kind::Screenshots));
        assert_eq!(Kind::parse("videos"), Ok(Kind::Videos));
        assert!(Kind::parse("../etc").is_err());
        assert!(Kind::parse("").is_err());
    }

    #[test]
    fn a_saved_choice_is_a_json_object_or_nothing() {
        assert_eq!(parse_store(r#"{"videos":"D:\\Clips"}"#).unwrap().get("videos").and_then(|v| v.as_str()), Some("D:\\Clips"));
        assert!(parse_store("not json").is_none());
        assert!(parse_store("[1,2]").is_none());
        assert!(parse_store("").is_none());
    }

    #[test]
    fn reveals_only_files_inside_the_capture_folders() {
        let base = std::env::temp_dir().join(format!("opendex-reveal-{}", std::process::id()));
        let shots = base.join("shots");
        let other = base.join("other");
        std::fs::create_dir_all(&shots).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(shots.join("a.png"), b"x").unwrap();
        std::fs::write(other.join("secret.txt"), b"x").unwrap();
        let roots = vec![shots.clone()];
        assert!(inside(&shots.join("a.png"), &roots));
        assert!(!inside(&other.join("secret.txt"), &roots));
        // `..` does not get out, a folder is not a file, a missing file is nothing.
        assert!(!inside(&shots.join("..").join("other").join("secret.txt"), &roots));
        assert!(!inside(&shots, &roots));
        assert!(!inside(&shots.join("missing.png"), &roots));
        let _ = std::fs::remove_dir_all(&base);
    }
}
