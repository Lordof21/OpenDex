// A phone app as a Windows app: its identity (AppUserModelID), icon file, shortcuts (Windows desktop, Start menu, "Send to")
// and the identity of the window that shows it, so the taskbar gives it its own button that can be pinned.
//
// Everything written here follows a user action and lives in the user's own profile. The shortcuts OpenDeX wrote are listed
// in `shortcuts.json`, so a moved (portable) folder gets its targets rewritten at the next start.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const ID_PREFIX: &str = "OpenDeX.App.";

/// OpenDeX's own identity: the bundle identifier, which is also what the installer's shortcut carries. Without one, a run
/// started from a phone app's shortcut takes that shortcut's identity, and the DeX window wears the app's icon on the
/// taskbar. App windows still set their own (identify_app_window).
pub fn claim_shell_identity() {
    #[cfg(windows)]
    unsafe {
        use windows::core::w;
        use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
        let _ = SetCurrentProcessExplicitAppUserModelID(w!("com.opendex.desktop"));
    }
}
/// The AppUserModelID limit.
const ID_MAX: usize = 128;
const NAME_MAX: usize = 80;
const REGISTRY: &str = "shortcuts.json";

/// The windows that carry an app's identity: window label → its icon file (window_icon.rs keeps that icon).
#[derive(Default)]
pub struct AppWindows(Mutex<HashMap<String, PathBuf>>);

impl AppWindows {
    pub fn icon_of(&self, label: &str) -> Option<PathBuf> {
        self.0.lock().unwrap().get(label).cloned()
    }

    pub fn forget(&self, label: &str) -> bool {
        self.0.lock().unwrap().remove(label).is_some()
    }
}

/// An Android package name — the only form that may reach a command line or a file name.
pub fn is_package(text: &str) -> bool {
    let mut parts = 0;
    text.len() <= 255
        && text.split('.').all(|part| {
            parts += 1;
            !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        })
        && parts >= 2
        && text.starts_with(|c: char| c.is_ascii_alphabetic())
}

/// The identity Windows groups and pins by: one per phone app, the same on its window and its shortcuts.
pub fn app_id(package: &str) -> String {
    let id = format!("{ID_PREFIX}{package}");
    if id.len() <= ID_MAX {
        return id;
    }
    // FNV-1a: stable across runs and builds (a pinned button must keep matching).
    let hash = package.bytes().fold(0xcbf29ce484222325_u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    format!("{}.{hash:016x}", &id[..ID_MAX - 17])
}

/// A phone app's name as a Windows file name.
pub fn file_stem(name: &str, fallback: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c })
        .collect();
    let mut stem: String = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    stem = stem.chars().take(NAME_MAX).collect::<String>().trim_matches(['.', ' ']).to_string();
    let device = stem.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (device.len() == 4 && (device.starts_with("COM") || device.starts_with("LPT")) && device.ends_with(|c: char| c.is_ascii_digit()));
    if stem.is_empty() || reserved {
        fallback.to_string()
    } else {
        stem
    }
}

/// Width and height from a PNG's header.
fn png_size(png: &[u8]) -> Option<(u32, u32)> {
    if png.len() < 24 || !png.starts_with(b"\x89PNG\r\n\x1a\n") || &png[12..16] != b"IHDR" {
        return None;
    }
    let read = |at: usize| u32::from_be_bytes([png[at], png[at + 1], png[at + 2], png[at + 3]]);
    Some((read(16), read(20)))
}

/// An `.ico` holding the given PNG frames as they are (one per size, at most 256 px). None when a frame is not such a PNG.
pub fn ico(frames: &[Vec<u8>]) -> Option<Vec<u8>> {
    if frames.is_empty() || frames.len() > 16 {
        return None;
    }
    let mut out = Vec::new();
    out.extend_from_slice(&[0, 0, 1, 0]);
    out.extend_from_slice(&(frames.len() as u16).to_le_bytes());
    let mut offset = 6 + 16 * frames.len() as u32;
    for png in frames {
        let (width, height) = png_size(png)?;
        if width == 0 || height == 0 || width > 256 || height > 256 {
            return None;
        }
        // A side of 256 is written as 0.
        out.extend_from_slice(&[width as u8, height as u8, 0, 0, 1, 0, 32, 0]);
        out.extend_from_slice(&(png.len() as u32).to_le_bytes());
        out.extend_from_slice(&offset.to_le_bytes());
        offset += png.len() as u32;
    }
    frames.iter().for_each(|png| out.extend_from_slice(png));
    Some(out)
}

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Place {
    Desktop,
    Start,
}

/// One shortcut OpenDeX wrote and what it points at.
#[derive(Clone, Serialize, Deserialize, Debug)]
struct Written {
    path: PathBuf,
    arguments: String,
    icon: Option<PathBuf>,
    app_id: Option<String>,
    /// Written by "show phone apps in Windows search" (sync_app_search), which also takes it away again. False: the user
    /// added it by hand.
    #[serde(default)]
    auto: bool,
}

pub struct Shortcut<'a> {
    pub target: &'a Path,
    pub arguments: &'a str,
    pub icon: Option<&'a Path>,
    pub app_id: Option<&'a str>,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| e.to_string())
}

fn icon_path(app: &AppHandle, package: &str) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("app-icons").join(format!("{package}.ico")))
}

fn load_registry(app: &AppHandle) -> Vec<Written> {
    data_dir(app)
        .ok()
        .and_then(|dir| std::fs::read(dir.join(REGISTRY)).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_registry(app: &AppHandle, list: &[Written]) {
    let Ok(dir) = data_dir(app) else { return };
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(bytes) = serde_json::to_vec_pretty(list) {
        let _ = std::fs::write(dir.join(REGISTRY), bytes);
    }
}

fn write_and_register(app: &AppHandle, entry: Written) -> Result<(), String> {
    let target = std::env::current_exe().map_err(|e| e.to_string())?;
    if let Some(parent) = entry.path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    write_shortcut(
        &entry.path,
        &Shortcut {
            target: &target,
            arguments: &entry.arguments,
            icon: entry.icon.as_deref(),
            app_id: entry.app_id.as_deref(),
        },
    )?;
    let mut list = load_registry(app);
    list.retain(|w| w.path != entry.path);
    list.push(entry);
    save_registry(app, &list);
    Ok(())
}

/// At start: our shortcuts point at the exe that is running now (the folder may have moved); deleted ones are forgotten.
pub fn refresh_shortcuts(app: &AppHandle) {
    let list = load_registry(app);
    if list.is_empty() {
        return;
    }
    let kept: Vec<Written> = list.into_iter().filter(|w| w.path.is_file()).collect();
    save_registry(app, &kept);
    for entry in kept {
        if let Err(err) = write_and_register(app, entry) {
            log::warn!("[links] could not refresh a shortcut: {err}");
        }
    }
}

/// The app's icon file, when it has been written.
pub fn icon_file(app: &AppHandle, package: &str) -> Option<PathBuf> {
    icon_path(app, package).ok().filter(|path| path.is_file())
}

/// The app's icon, as the page rendered it (square PNGs of several sizes).
#[tauri::command]
pub fn save_app_icon(app: AppHandle, package: String, frames: Vec<Vec<u8>>) -> Result<(), String> {
    if !is_package(&package) {
        return Err("invalid package".into());
    }
    let bytes = ico(&frames).ok_or("invalid icon")?;
    let path = icon_path(&app, &package)?;
    std::fs::create_dir_all(path.parent().ok_or("no folder")?).map_err(|e| e.to_string())?;
    // The largest frame once more, as the picture of the app's Windows notifications (win_toasts.rs): those take a PNG.
    if let Some(png) = frames.iter().max_by_key(|png| png_size(png).map_or(0, |(width, _)| width)) {
        std::fs::write(path.with_extension("png"), png).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

/// A shortcut that opens the app in its own window. `title` is the shortcut's name, `name` the app's.
#[tauri::command]
pub fn create_app_shortcut(app: AppHandle, package: String, name: String, title: String, place: Place) -> Result<String, String> {
    if !is_package(&package) {
        return Err("invalid package".into());
    }
    let folder = match place {
        Place::Desktop => app.path().desktop_dir().map_err(|e| e.to_string())?,
        Place::Start => app.path().data_dir().map_err(|e| e.to_string())?.join("Microsoft/Windows/Start Menu/Programs/OpenDeX"),
    };
    let path = folder.join(format!("{}.lnk", file_stem(&title, &package)));
    let icon = icon_path(&app, &package)?;
    write_and_register(
        &app,
        Written {
            path: path.clone(),
            arguments: crate::launch::open_app_arguments(&package, &name),
            icon: icon.is_file().then_some(icon),
            app_id: Some(app_id(&package)),
            auto: false,
        },
    )?;
    Ok(path.to_string_lossy().into_owned())
}

/// One phone app for Windows search: `title` is the shortcut's name ("YouTube (Telefon)"), `name` the app's.
#[derive(Deserialize, Debug)]
pub struct SearchApp {
    package: String,
    name: String,
    title: String,
}

/// Windows file names do not differ by case.
fn path_key(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\").to_lowercase()
}

/// Where each app's shortcut goes. Two apps of the same name get two files.
fn search_targets<'a>(folder: &Path, apps: &'a [SearchApp]) -> Vec<(PathBuf, &'a SearchApp)> {
    let mut taken = std::collections::HashSet::new();
    let mut out = Vec::new();
    for entry in apps.iter().filter(|a| is_package(&a.package)) {
        let mut path = folder.join(format!("{}.lnk", file_stem(&entry.title, &entry.package)));
        if taken.contains(&path_key(&path)) {
            path = folder.join(format!("{}.lnk", file_stem(&format!("{} {}", entry.title, entry.package), &entry.package)));
        }
        if taken.insert(path_key(&path)) {
            out.push((path, entry));
        }
    }
    out
}

/// Makes the Start menu (which is what Windows search reads) list exactly `apps`, as far as OpenDeX's own shortcuts go: the
/// missing ones are written, the ones of apps that are gone are removed, an empty list removes them all. A shortcut the user
/// added by hand, and any file OpenDeX did not write, are never touched. Returns how many are in place.
/// `async`: a first run writes a file per app, which must not hold the main thread.
#[tauri::command(async)]
pub fn sync_app_search(app: AppHandle, apps: Vec<SearchApp>) -> Result<usize, String> {
    let folder = app.path().data_dir().map_err(|e| e.to_string())?.join("Microsoft/Windows/Start Menu/Programs/OpenDeX");
    let target = std::env::current_exe().map_err(|e| e.to_string())?;
    let (old, mut kept): (Vec<Written>, Vec<Written>) = load_registry(&app).into_iter().partition(|w| w.auto);
    let targets = search_targets(&folder, &apps);
    let wanted: std::collections::HashSet<String> = targets.iter().map(|(path, _)| path_key(path)).collect();
    let mut ours = HashMap::new();
    for entry in old {
        if wanted.contains(&path_key(&entry.path)) {
            ours.insert(path_key(&entry.path), entry);
        } else {
            let _ = std::fs::remove_file(&entry.path);
        }
    }
    let mut in_place = 0;
    for (path, entry) in targets {
        let key = path_key(&path);
        if kept.iter().any(|w| path_key(&w.path) == key) {
            in_place += 1; // added by hand: it stays the user's
            continue;
        }
        let written = Written {
            path: path.clone(),
            arguments: crate::launch::open_app_arguments(&entry.package, &entry.name),
            icon: icon_file(&app, &entry.package),
            app_id: Some(app_id(&entry.package)),
            auto: true,
        };
        match ours.get(&key) {
            Some(before) if path.is_file() && before.arguments == written.arguments && before.icon == written.icon => {
                kept.push(written);
                in_place += 1;
                continue;
            }
            None if path.exists() => continue, // somebody else's file of that name
            _ => {}
        }
        let _ = std::fs::create_dir_all(&folder);
        let shortcut =
            Shortcut { target: &target, arguments: &written.arguments, icon: written.icon.as_deref(), app_id: written.app_id.as_deref() };
        match write_shortcut(&path, &shortcut) {
            Ok(()) => {
                kept.push(written);
                in_place += 1;
            }
            Err(err) => log::warn!("[links] no search entry for {}: {err}", entry.package),
        }
    }
    save_registry(&app, &kept);
    let _ = std::fs::remove_dir(&folder); // only succeeds once it is empty
    Ok(in_place)
}

/// Explorer's "Send to" entry for the phone: there while `title` is given (a phone is connected), gone otherwise.
#[tauri::command]
pub fn set_send_to(app: AppHandle, title: Option<String>) -> Result<(), String> {
    remove_send_to(&app);
    let Some(title) = title else {
        return Ok(());
    };
    let folder = app.path().data_dir().map_err(|e| e.to_string())?.join("Microsoft/Windows/SendTo");
    write_and_register(
        &app,
        Written {
            path: folder.join(format!("{}.lnk", file_stem(&title, "OpenDeX"))),
            arguments: crate::launch::SEND_FLAG.to_string(),
            icon: None,
            app_id: None,
            auto: false,
        },
    )
}

/// Our "Send to" entries (never anyone else's: only what the registry lists).
pub fn remove_send_to(app: &AppHandle) {
    let (ours, kept): (Vec<_>, Vec<_>) =
        load_registry(app).into_iter().partition(|w| w.arguments == crate::launch::SEND_FLAG);
    if ours.is_empty() {
        return;
    }
    for entry in ours {
        let _ = std::fs::remove_file(entry.path);
    }
    save_registry(app, &kept);
}

/// Gives a popped-out app window the app's own taskbar button, icon and a pin that reopens the app.
#[tauri::command]
pub fn identify_app_window(app: AppHandle, label: String, package: String, name: String) -> Result<(), String> {
    if !label.starts_with("os-window-") || label.ends_with("-ghost") || !is_package(&package) {
        return Err("invalid window".into());
    }
    #[cfg(windows)]
    {
        let window = app.get_webview_window(&label).ok_or("no window")?;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as *mut std::ffi::c_void;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let icon = icon_path(&app, &package)?;
        let icon = icon.is_file().then_some(icon);
        let relaunch = format!("\"{}\" {}", exe.display(), crate::launch::open_app_arguments(&package, &name));
        com::identify(
            hwnd,
            &app_id(&package),
            &relaunch,
            &file_stem(&name, &package),
            icon.as_deref(),
        )?;
        if let Some(icon) = icon {
            let scale = window.scale_factor().unwrap_or(1.0);
            crate::window_icon::apply_file(hwnd, scale, &icon);
            app.state::<AppWindows>().0.lock().unwrap().insert(label, icon);
        }
    }
    Ok(())
}

/// Every identified window is about to be destroyed without a close request (standby).
pub fn release_all(app: &AppHandle) {
    let labels: Vec<String> = app.state::<AppWindows>().0.lock().unwrap().drain().map(|(label, _)| label).collect();
    #[cfg(windows)]
    for label in &labels {
        if let Some(Ok(hwnd)) = app.get_webview_window(label).map(|w| w.hwnd()) {
            com::release(hwnd.0 as *mut std::ffi::c_void);
        }
    }
    #[cfg(not(windows))]
    let _ = labels;
}

/// A window is closing: Windows wants its identity properties removed first.
pub fn release_window(window: &tauri::Window) {
    if !window.state::<AppWindows>().forget(window.label()) {
        return;
    }
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        com::release(hwnd.0 as *mut std::ffi::c_void);
    }
}

#[cfg(windows)]
fn write_shortcut(path: &Path, shortcut: &Shortcut) -> Result<(), String> {
    com::write_shortcut(path, shortcut).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn write_shortcut(_path: &Path, _shortcut: &Shortcut) -> Result<(), String> {
    Err("unsupported".into())
}

#[cfg(windows)]
mod com {
    use std::ffi::c_void;
    use std::path::Path;

    use windows::core::{Interface, Result, HSTRING};
    use windows::Win32::Foundation::{HWND, PROPERTYKEY};
    use windows::Win32::Storage::EnhancedStorage::{
        PKEY_AppUserModel_ID, PKEY_AppUserModel_RelaunchCommand, PKEY_AppUserModel_RelaunchDisplayNameResource,
        PKEY_AppUserModel_RelaunchIconResource,
    };
    use windows::Win32::System::Com::StructuredStorage::{PropVariantChangeType, PROPVARIANT, PVCHF_DEFAULT};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

    /// The shell's string properties are VT_LPWSTR.
    fn text(value: &str) -> Result<PROPVARIANT> {
        let source = PROPVARIANT::from(value);
        let mut out = PROPVARIANT::default();
        unsafe { PropVariantChangeType(&mut out, &source, PVCHF_DEFAULT, VT_LPWSTR)? };
        Ok(out)
    }

    fn set(store: &IPropertyStore, key: &PROPERTYKEY, value: &str) -> Result<()> {
        let value = text(value)?;
        unsafe { store.SetValue(key, &value) }
    }

    pub fn write_shortcut(path: &Path, shortcut: &super::Shortcut) -> Result<()> {
        unsafe {
            // Already initialised on the thread that runs commands; a test thread needs it.
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(&HSTRING::from(shortcut.target))?;
            link.SetArguments(&HSTRING::from(shortcut.arguments))?;
            if let Some(folder) = shortcut.target.parent() {
                link.SetWorkingDirectory(&HSTRING::from(folder))?;
            }
            if let Some(icon) = shortcut.icon {
                link.SetIconLocation(&HSTRING::from(icon), 0)?;
            }
            if let Some(id) = shortcut.app_id {
                let store: IPropertyStore = link.cast()?;
                set(&store, &PKEY_AppUserModel_ID, id)?;
                store.Commit()?;
            }
            link.cast::<IPersistFile>()?.Save(&HSTRING::from(path), true)
        }
    }

    fn window_store(hwnd: *mut c_void) -> Result<IPropertyStore> {
        unsafe { SHGetPropertyStoreForWindow(HWND(hwnd)) }
    }

    /// The relaunch properties first, the id last: the shell reads them when the id appears.
    pub fn identify(
        hwnd: *mut c_void,
        id: &str,
        relaunch: &str,
        name: &str,
        icon: Option<&Path>,
    ) -> std::result::Result<(), String> {
        let write = || -> Result<()> {
            let store = window_store(hwnd)?;
            set(&store, &PKEY_AppUserModel_RelaunchCommand, relaunch)?;
            set(&store, &PKEY_AppUserModel_RelaunchDisplayNameResource, name)?;
            if let Some(icon) = icon {
                set(&store, &PKEY_AppUserModel_RelaunchIconResource, &format!("{},0", icon.display()))?;
            }
            set(&store, &PKEY_AppUserModel_ID, id)
        };
        write().map_err(|e| e.to_string())
    }

    pub fn release(hwnd: *mut c_void) {
        let Ok(store) = window_store(hwnd) else { return };
        let empty = PROPVARIANT::default();
        for key in [
            PKEY_AppUserModel_ID,
            PKEY_AppUserModel_RelaunchCommand,
            PKEY_AppUserModel_RelaunchDisplayNameResource,
            PKEY_AppUserModel_RelaunchIconResource,
        ] {
            unsafe {
                let _ = store.SetValue(&key, &empty);
            }
        }
    }

    #[cfg(test)]
    pub mod probe {
        //! Reads back what the code above writes.
        use super::*;
        use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
        use windows::Win32::System::Com::{CoTaskMemFree, STGM_READ};

        fn read(store: &IPropertyStore, key: &PROPERTYKEY) -> Option<String> {
            unsafe {
                let value = store.GetValue(key).ok()?;
                let raw = PropVariantToStringAlloc(&value).ok()?;
                let out = raw.to_string().ok();
                CoTaskMemFree(Some(raw.0 as *const c_void));
                out.filter(|s| !s.is_empty())
            }
        }

        /// (target, arguments, app id) of a shortcut file.
        pub fn shortcut(path: &Path) -> Result<(String, String, Option<String>)> {
            unsafe {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                link.cast::<IPersistFile>()?.Load(&HSTRING::from(path), STGM_READ)?;
                let mut target = [0u16; 520];
                link.GetPath(&mut target, std::ptr::null_mut(), 0)?;
                let mut arguments = [0u16; 1024];
                link.GetArguments(&mut arguments)?;
                let wide = |buffer: &[u16]| {
                    String::from_utf16_lossy(&buffer[..buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len())])
                };
                let store: IPropertyStore = link.cast()?;
                Ok((wide(&target), wide(&arguments), read(&store, &PKEY_AppUserModel_ID)))
            }
        }

        /// (app id, relaunch command, display name) of a window.
        pub fn window(hwnd: *mut c_void) -> (Option<String>, Option<String>, Option<String>) {
            let store = window_store(hwnd).unwrap();
            (
                read(&store, &PKEY_AppUserModel_ID),
                read(&store, &PKEY_AppUserModel_RelaunchCommand),
                read(&store, &PKEY_AppUserModel_RelaunchDisplayNameResource),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut out = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        out.extend_from_slice(&width.to_be_bytes());
        out.extend_from_slice(&height.to_be_bytes());
        out
    }

    #[test]
    fn only_android_package_names_pass() {
        for good in ["com.whatsapp", "com.google.android.apps.youtube.music", "a.b_c1"] {
            assert!(is_package(good), "{good}");
        }
        for bad in ["", "whatsapp", "com..x", "com.x\" --evil", "../x.y", "com.x/y", "1com.x", "com.x ", "çom.x"] {
            assert!(!is_package(bad), "{bad}");
        }
    }

    #[test]
    fn the_identity_is_stable_and_within_the_limit() {
        assert_eq!(app_id("com.whatsapp"), "OpenDeX.App.com.whatsapp");
        let long = format!("com.{}", "a".repeat(200));
        assert_eq!(app_id(&long).len(), 128);
        assert_eq!(app_id(&long), app_id(&long));
        assert_ne!(app_id(&long), app_id(&format!("{long}b")));
    }

    #[test]
    fn app_names_become_safe_file_names() {
        assert_eq!(file_stem("WhatsApp (Telefon)", "x"), "WhatsApp (Telefon)");
        assert_eq!(file_stem("a/b:c*?\"<>|d", "x"), "a b c d");
        assert_eq!(file_stem("..\\..\\evil", "x"), "evil");
        assert_eq!(file_stem("  ... ", "com.x"), "com.x");
        assert_eq!(file_stem("CON", "com.x"), "com.x");
        assert_eq!(file_stem("Com5.x", "com.x"), "com.x");
    }

    #[test]
    fn every_phone_app_gets_its_own_search_entry() {
        let app = |package: &str, title: &str| SearchApp { package: package.into(), name: title.into(), title: title.into() };
        let apps = [
            app("com.google.android.youtube", "YouTube (Telefon)"),
            app("com.android.notes", "Notlar (Telefon)"),
            app("com.miui.notes", "Notlar (Telefon)"),
            app("not a package", "Evil (Telefon)"),
        ];
        let names: Vec<String> = search_targets(Path::new("menu"), &apps)
            .into_iter()
            .map(|(path, _)| path.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["YouTube (Telefon).lnk", "Notlar (Telefon).lnk", "Notlar (Telefon) com.miui.notes.lnk"]);
    }

    #[test]
    fn a_shortcut_from_before_the_search_switch_counts_as_added_by_hand() {
        let old = r#"{"path":"a.lnk","arguments":"--send","icon":null,"app_id":null}"#;
        assert!(!serde_json::from_str::<Written>(old).unwrap().auto);
    }

    #[test]
    fn an_ico_lists_every_png_frame() {
        let frames = vec![png(16, 16), png(256, 256)];
        let out = ico(&frames).unwrap();
        assert_eq!(&out[..6], &[0, 0, 1, 0, 2, 0]);
        assert_eq!((out[6], out[7], out[22], out[23]), (16, 16, 0, 0));
        let first = u32::from_le_bytes(out[18..22].try_into().unwrap()) as usize;
        assert_eq!(first, 6 + 32);
        assert_eq!(&out[first..first + frames[0].len()], &frames[0][..]);
        assert!(ico(&[]).is_none());
        assert!(ico(&[png(512, 512)]).is_none());
        assert!(ico(&[b"not a png".to_vec()]).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn a_written_shortcut_reads_back_with_its_identity() {
        let dir = std::env::temp_dir().join(format!("opendex-lnk-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("App (Telefon).lnk");
        let target = std::env::current_exe().unwrap();
        let arguments = crate::launch::open_app_arguments("com.whatsapp", "WhatsApp");
        write_shortcut(&path, &Shortcut { target: &target, arguments: &arguments, icon: None, app_id: Some("OpenDeX.App.com.whatsapp") }).unwrap();
        let (read_target, read_arguments, id) = com::probe::shortcut(&path).unwrap();
        assert_eq!(read_target.to_lowercase(), target.to_string_lossy().to_lowercase());
        assert_eq!(read_arguments, arguments);
        assert_eq!(id.as_deref(), Some("OpenDeX.App.com.whatsapp"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn a_window_takes_the_apps_identity_and_gives_it_back() {
        use windows::core::w;
        use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WINDOW_EX_STYLE, WS_OVERLAPPEDWINDOW};
        unsafe {
            let hwnd = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("t"), WS_OVERLAPPEDWINDOW, 0, 0, 10, 10, None, None, None, None).unwrap();
            com::identify(hwnd.0, "OpenDeX.App.com.whatsapp", "\"c:\\x\\opendex.exe\" --open-app com.whatsapp", "WhatsApp", None).unwrap();
            let (id, relaunch, name) = com::probe::window(hwnd.0);
            assert_eq!(id.as_deref(), Some("OpenDeX.App.com.whatsapp"));
            assert!(relaunch.unwrap().ends_with("--open-app com.whatsapp"));
            assert_eq!(name.as_deref(), Some("WhatsApp"));
            com::release(hwnd.0);
            assert_eq!(com::probe::window(hwnd.0).0, None);
            DestroyWindow(hwnd).unwrap();
        }
    }
}
