// This computer's clipboard off Windows, read and written for the backend (shell_link.rs) and for the code button of a
// notification. The shell does it because only a program with a desktop session can: AppKit's pasteboard, GTK's clipboard.
//
// Never call read / write from the main thread: on Linux they wait for it.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "linux")]
use linux as system;
#[cfg(target_os = "macos")]
use mac as system;

use tauri::AppHandle;

/// The largest picture or text that is handed over (the backend's own limit, clipboard/sync.py LIMIT_BYTES, is smaller).
pub const MAX_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    None,
    Text,
    Image,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::None => "none",
            Kind::Text => "text",
            Kind::Image => "image",
        }
    }
}

#[derive(Debug)]
pub struct Content {
    pub kind: Kind,
    /// UTF-8 text, or a PNG.
    pub data: Vec<u8>,
    /// Its owner (a password manager) asked that it not be monitored.
    pub private: bool,
}

impl Content {
    pub fn none(private: bool) -> Content {
        Content { kind: Kind::None, data: Vec::new(), private }
    }
}

/// Once, at start, on the main thread.
pub fn init() {
    system::init();
}

/// Changes whenever anything is put on the clipboard. Reads nothing, waits for nobody.
pub fn sequence() -> i64 {
    system::sequence()
}

pub fn read(app: &AppHandle) -> Result<Content, String> {
    system::read(app)
}

pub fn write_text(app: &AppHandle, text: &str) -> Result<(), String> {
    system::write_text(app, text)
}

pub fn write_image(app: &AppHandle, png: &[u8]) -> Result<(), String> {
    system::write_image(app, png)
}
