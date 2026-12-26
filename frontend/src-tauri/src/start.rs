// Starting with the system, and with the phone. After a sign-in only the tray icon comes up (standby.rs), and from there OpenDeX starts
// when the last phone turns up (arrival.rs).

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

pub const STANDBY_FLAG: &str = "--standby";
/// A restart from the settings hands the same arguments on; then the user is there and waits for OpenDeX.
const AWAKE: &str = "OPENDEX_AWAKE";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(default)]
pub struct Options {
    /// Start when the phone turns up.
    pub watch: bool,
    /// And then bring up the desktop as well, not only the icon.
    pub open: bool,
    /// The start with the system has been switched on once; from then on it is the user's.
    offered: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { watch: true, open: false, offered: false }
    }
}

#[derive(Serialize)]
pub struct Shown {
    autostart: bool,
    watch: bool,
    open: bool,
}

pub fn is_quiet(args: &[String]) -> bool {
    args.iter().any(|arg| arg == STANDBY_FLAG)
}

pub fn starts_quietly(args: &[String]) -> bool {
    is_quiet(args) && std::env::var_os(AWAKE).is_none()
}

/// The next process is a restart that the user asked for.
pub fn stay_awake() {
    std::env::set_var(AWAKE, "1");
}

#[cfg(windows)]
const ENTRY: crate::run_key::Entry = crate::run_key::Entry(windows::core::w!("OpenDeX"));
#[cfg(not(windows))]
const ENTRY: crate::login_item::Entry = crate::login_item::Entry { id: "com.opendex.desktop", name: "OpenDeX" };

const FILE: &str = "start.json";

#[cfg(windows)]
fn command() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    Some(format!("\"{}\" {STANDBY_FLAG}", exe.display()))
}

#[cfg(target_os = "macos")]
fn command() -> Option<Vec<String>> {
    let app = crate::login_item::bundle_of(&std::env::current_exe().ok()?)?;
    Some(vec!["/usr/bin/open".into(), "-g".into(), app.display().to_string(), "--args".into(), STANDBY_FLAG.into()])
}

#[cfg(target_os = "linux")]
fn command() -> Option<Vec<String>> {
    Some(vec![crate::platform::program().ok()?.display().to_string(), STANDBY_FLAG.into()])
}

pub fn load(app: &AppHandle) -> Options {
    let path = app.path().app_config_dir().ok().map(|dir| dir.join(FILE));
    path.and_then(|path| std::fs::read(path).ok()).and_then(|raw| serde_json::from_slice(&raw).ok()).unwrap_or_default()
}

fn save(app: &AppHandle, options: Options) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let written = serde_json::to_vec(&options).map_err(std::io::Error::from).and_then(|raw| std::fs::write(dir.join(FILE), raw));
    if let Err(err) = written {
        log::warn!("[start] could not keep the choice: {err}");
    }
}

/// Once a phone has been connected, OpenDeX starts with the system (its icon only) until the user says otherwise. A development
/// build never enters itself.
pub fn init(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let Some(command) = command() else { return };
    let options = load(app);
    if options.offered {
        ENTRY.follow(&command);
    } else if crate::arrival::last_phone(app).is_some() {
        ENTRY.write(&command);
        save(app, Options { offered: true, ..options });
    }
}

#[tauri::command]
pub fn start_options(app: AppHandle) -> Option<Shown> {
    let Options { watch, open, .. } = load(&app);
    Some(Shown { autostart: ENTRY.is_on(), watch, open })
}

/// `name`: "autostart", "watch" or "open". Answers with what holds afterwards.
#[tauri::command]
pub fn set_start_option(app: AppHandle, name: String, on: bool) -> Option<Shown> {
    let mut options = load(&app);
    match name.as_str() {
        "autostart" => {
            options.offered = true;
            match command().filter(|_| on) {
                Some(command) => ENTRY.write(&command),
                None => ENTRY.remove(),
            }
        }
        "watch" => options.watch = on,
        "open" => options.open = on,
        _ => {}
    }
    save(&app, options);
    start_options(app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_that_are_missing_have_their_defaults() {
        let read: Options = serde_json::from_str(r#"{"open":true}"#).unwrap();
        assert_eq!(read, Options { watch: true, open: true, offered: false });
    }

    #[test]
    fn only_the_flag_is_quiet() {
        assert!(is_quiet(&["--standby".to_string()]));
        assert!(!is_quiet(&["--dex".to_string()]));
    }
}
