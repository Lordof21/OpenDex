// Starting with Windows, and with the phone. After a sign-in only the tray icon comes up (standby.rs), and from there OpenDeX starts
// when the last phone turns up (arrival.rs). Windows only so far; elsewhere the commands answer None and the settings stay away.

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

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
    /// The start with Windows has been switched on once; from then on it is the user's.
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
    cfg!(windows) && args.iter().any(|arg| arg == STANDBY_FLAG)
}

pub fn starts_quietly(args: &[String]) -> bool {
    is_quiet(args) && std::env::var_os(AWAKE).is_none()
}

/// The next process is a restart that the user asked for.
pub fn stay_awake() {
    std::env::set_var(AWAKE, "1");
}

#[cfg(windows)]
mod win {
    use super::{Options, STANDBY_FLAG};
    use crate::run_key::Entry;
    use tauri::{AppHandle, Manager};
    use windows::core::w;

    pub const ENTRY: Entry = Entry(w!("OpenDeX"));
    const FILE: &str = "start.json";

    pub fn command() -> Option<String> {
        let exe = std::env::current_exe().ok()?;
        Some(format!("\"{}\" {STANDBY_FLAG}", exe.display()))
    }

    pub fn load(app: &AppHandle) -> Options {
        let path = app.path().app_config_dir().ok().map(|dir| dir.join(FILE));
        path.and_then(|path| std::fs::read(path).ok()).and_then(|raw| serde_json::from_slice(&raw).ok()).unwrap_or_default()
    }

    pub fn save(app: &AppHandle, options: Options) {
        let Ok(dir) = app.path().app_config_dir() else { return };
        let _ = std::fs::create_dir_all(&dir);
        let written = serde_json::to_vec(&options).map_err(std::io::Error::from).and_then(|raw| std::fs::write(dir.join(FILE), raw));
        if let Err(err) = written {
            log::warn!("[start] could not keep the choice: {err}");
        }
    }
}

#[cfg(windows)]
pub use win::load;

/// Once a phone has been connected, OpenDeX starts with Windows (its icon only) until the user says otherwise. A development
/// build never enters itself.
#[cfg(windows)]
pub fn init(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let Some(command) = win::command() else { return };
    let options = load(app);
    if options.offered {
        win::ENTRY.follow(&command);
    } else if crate::arrival::last_phone(app).is_some() {
        win::ENTRY.write(&command);
        win::save(app, Options { offered: true, ..options });
    }
}

#[tauri::command]
pub fn start_options(app: AppHandle) -> Option<Shown> {
    #[cfg(windows)]
    {
        let Options { watch, open, .. } = load(&app);
        Some(Shown { autostart: win::ENTRY.is_on(), watch, open })
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        None
    }
}

/// `name`: "autostart", "watch" or "open". Answers with what holds afterwards.
#[tauri::command]
pub fn set_start_option(app: AppHandle, name: String, on: bool) -> Option<Shown> {
    #[cfg(windows)]
    {
        let mut options = load(&app);
        match name.as_str() {
            "autostart" => {
                options.offered = true;
                match win::command().filter(|_| on) {
                    Some(command) => win::ENTRY.write(&command),
                    None => win::ENTRY.remove(),
                }
            }
            "watch" => options.watch = on,
            "open" => options.open = on,
            _ => {}
        }
        win::save(&app, options);
    }
    #[cfg(not(windows))]
    let _ = (name, on);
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

    #[cfg(windows)]
    #[test]
    fn only_the_flag_is_quiet() {
        assert!(is_quiet(&["--standby".to_string()]));
        assert!(!is_quiet(&["--dex".to_string()]));
    }
}
