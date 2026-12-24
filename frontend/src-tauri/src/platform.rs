// Which system this is, for the page: what it calls things, and the few abilities that really differ between them.

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    /// "windows" | "macos" | "linux"
    pub os: &'static str,
    /// "WebView2" | "WKWebView" | "WebKitGTK": the engine that decodes the video.
    pub engine: &'static str,
    /// A left click on the tray icon reaches us. An AppIndicator (Linux) only ever opens its menu.
    pub tray_click: bool,
    /// Windows can be put where we want and kept on top. False on a native Wayland session.
    pub window_placement: bool,
    /// The dex window sits next to other windows of this desktop ("GNOME", "KDE"…); empty off Linux.
    pub desktop: String,
}

pub const fn os() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

const fn engine() -> &'static str {
    if cfg!(windows) {
        "WebView2"
    } else if cfg!(target_os = "macos") {
        "WKWebView"
    } else {
        "WebKitGTK"
    }
}

/// GDK would pick Wayland by itself, where a window can neither be placed nor kept on top (the pop-out windows need both) and the
/// clipboard can only be read while a window of ours is focused. Under XWayland all of it works. A choice made outside wins.
#[cfg(target_os = "linux")]
pub fn prefer_x11() {
    if std::env::var_os("GDK_BACKEND").is_none() && std::env::var_os("DISPLAY").is_some() {
        std::env::set_var("GDK_BACKEND", "x11,*");
    }
}

/// True in a Wayland session, also when our own windows run under XWayland (global shortcuts then need the portal).
#[cfg(target_os = "linux")]
pub fn wayland_session() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some() || std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t == "wayland")
}

#[cfg(target_os = "linux")]
fn window_placement() -> bool {
    use gtk::gdk::{self, prelude::*};
    gdk::Display::default().is_some_and(|display| display.backend().is_x11())
}

#[cfg(not(target_os = "linux"))]
fn window_placement() -> bool {
    true
}

/// Not `async`: GDK answers on the main thread only.
#[tauri::command]
pub fn platform_info() -> PlatformInfo {
    PlatformInfo {
        os: os(),
        engine: engine(),
        tray_click: !cfg!(target_os = "linux"),
        window_placement: window_placement(),
        desktop: if cfg!(target_os = "linux") { std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default() } else { String::new() },
    }
}

/// The program a shortcut must start: inside an AppImage `current_exe` is a mount that is gone after this run.
pub fn program() -> std::io::Result<std::path::PathBuf> {
    #[cfg(target_os = "linux")]
    if let Some(image) = std::env::var_os("APPIMAGE").filter(|p| !p.is_empty()) {
        return Ok(image.into());
    }
    std::env::current_exe()
}
