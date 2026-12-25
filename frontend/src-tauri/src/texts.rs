// The few words the shell itself shows (tray menu, tooltips), in the interface's language. The page sends them whenever the
// language is known or changes; they are kept on disk, because the tray is there before the page is, and after it is gone.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::RwLock;

use tauri::{AppHandle, Manager};

static TEXTS: RwLock<Option<HashMap<String, String>>> = RwLock::new(None);
const FILE: &str = "shell-texts.json";

/// Until a page has ever spoken. Also the list of the keys there are.
const DEFAULTS: [(&str, &str); 7] = [
    ("panel", "Open panel"),
    ("dex", "Open DeX"),
    ("settings", "Settings"),
    ("wait", "Release the phone and wait"),
    ("quit", "Quit"),
    ("start", "Start OpenDeX"),
    ("off", "OpenDeX is off. Click to start"),
];

/// Words of the remote control process, which shows its own icon and reads them from the same file (opendex_remote/tray.py).
const REMOTE: [&str; 7] =
    ["remote_connected", "remote_cut", "remote_forbid", "remote_open", "remote_file", "remote_files", "remote_text"];

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(FILE))
}

/// Only known keys, short and printable: this is drawn in a system menu.
fn cleaned(texts: HashMap<String, String>) -> HashMap<String, String> {
    texts
        .into_iter()
        .filter(|(key, _)| DEFAULTS.iter().any(|(known, _)| known == key) || REMOTE.contains(&key.as_str()))
        .map(|(key, text)| (key, text.chars().filter(|c| !c.is_control()).take(80).collect::<String>().trim().to_string()))
        .filter(|(_, text)| !text.is_empty())
        .collect()
}

pub fn load(app: &AppHandle) {
    let saved = file(app).and_then(|path| std::fs::read(path).ok()).and_then(|raw| serde_json::from_slice(&raw).ok());
    if let Some(saved) = saved {
        *TEXTS.write().unwrap() = Some(cleaned(saved));
    }
}

pub fn text(key: &str) -> String {
    let said = TEXTS.read().unwrap().as_ref().and_then(|texts| texts.get(key).cloned());
    said.unwrap_or_else(|| DEFAULTS.iter().find(|(known, _)| *known == key).map(|(_, text)| text.to_string()).unwrap_or_default())
}

#[tauri::command]
pub fn set_shell_texts(app: AppHandle, texts: HashMap<String, String>) {
    let texts = cleaned(texts);
    if texts.is_empty() || TEXTS.read().unwrap().as_ref() == Some(&texts) {
        return;
    }
    if let (Some(path), Ok(raw)) = (file(&app), serde_json::to_vec(&texts)) {
        let _ = path.parent().map(std::fs::create_dir_all);
        if let Err(err) = std::fs::write(&path, raw) {
            log::warn!("[texts] could not keep the menu's language: {err}");
        }
    }
    *TEXTS.write().unwrap() = Some(texts);
    crate::standby::refresh_tray(&app);
}

#[cfg(test)]
mod tests {
    use super::{cleaned, text};
    use std::collections::HashMap;

    #[test]
    fn keeps_only_what_a_menu_can_show() {
        let texts = cleaned(HashMap::from([
            ("quit".to_string(), " Çık\n".to_string()),
            ("panel".to_string(), "x".repeat(200)),
            ("wait".to_string(), "  ".to_string()),
            ("remote_cut".to_string(), "Bağlantıyı kes".to_string()),
            ("other".to_string(), "x".to_string()),
        ]));
        assert_eq!(texts.get("quit").map(String::as_str), Some("Çık"));
        assert_eq!(texts.get("panel").map(|t| t.len()), Some(80));
        assert_eq!(texts.len(), 3);
    }

    #[test]
    fn a_menu_is_never_empty_before_the_page_speaks() {
        assert_eq!(text("quit"), "Quit");
    }
}
