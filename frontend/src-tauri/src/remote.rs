// The remote control process (backend/opendex_remote): the paired phones use this PC through it, also while OpenDeX is closed.
// Here it is only started, and entered into the programs that start with Windows. Talking to it is the backend's business.
//
// It is not a Tauri sidecar: those are ended with the app. A second copy ends itself, so starting it needs no look first.
// Windows only; elsewhere there is no such process and the commands say so.

#[cfg(windows)]
const ENTRY: crate::run_key::Entry = crate::run_key::Entry(windows::core::w!("OpenDeX Remote"));

/// Starts the process. False: it is not part of this build, or could not be started.
#[tauri::command(async)]
pub fn ensure_remote(app: tauri::AppHandle) -> bool {
    #[cfg(windows)]
    return win::program(&app).is_some_and(|exe| win::start(&exe));
    #[cfg(not(windows))]
    {
        let _ = app;
        false
    }
}

/// Does it start with Windows? None: it cannot on this system.
#[tauri::command]
pub fn remote_autostart() -> Option<bool> {
    #[cfg(windows)]
    return Some(ENTRY.is_on());
    #[cfg(not(windows))]
    None
}

/// Answers with what holds afterwards.
#[tauri::command]
pub fn set_remote_autostart(app: tauri::AppHandle, on: bool) -> Option<bool> {
    #[cfg(windows)]
    if !on {
        ENTRY.remove();
    } else if let Some(exe) = win::program(&app) {
        ENTRY.write(&quoted(&exe));
    }
    #[cfg(not(windows))]
    let _ = (app, on);
    remote_autostart()
}

/// Once, when OpenDeX starts: whoever has no paired phone never gets this process.
#[cfg(windows)]
pub fn init(app: &tauri::AppHandle) {
    let Some(exe) = win::program(app) else { return };
    ENTRY.follow(&quoted(&exe));
    if is_paired(app) {
        win::start(&exe);
    }
}

/// Is there a phone that may use this PC?
#[cfg(windows)]
pub fn is_paired(app: &tauri::AppHandle) -> bool {
    use tauri::Manager;
    let pairs = app.path().home_dir().ok().map(|home| home.join(".opendex").join("remote").join("pairs.json"));
    pairs.and_then(|path| std::fs::read(path).ok()).is_some_and(|text| has_phones(&text))
}

/// A command line Windows can split again, whatever the folder is called.
#[cfg(any(windows, test))]
fn quoted(exe: &std::path::Path) -> String {
    format!("\"{}\"", exe.display())
}

/// Is a phone paired? An unreadable file is the process's own business (store.py); it then has none.
#[cfg(any(windows, test))]
fn has_phones(pairs: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(pairs)
        .is_ok_and(|pairs| pairs["phones"].as_array().is_some_and(|phones| !phones.is_empty()))
}

#[cfg(windows)]
mod win {
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};

    use tauri::Manager;
    use windows::Win32::System::Threading::CREATE_NO_WINDOW;

    pub fn program(app: &tauri::AppHandle) -> Option<PathBuf> {
        let exe = app.path().resource_dir().ok()?.join("remote").join("opendex-remote.exe");
        exe.is_file().then_some(exe)
    }

    pub fn start(exe: &Path) -> bool {
        // Its own folder: a program holds on to the one it was started in, and OpenDeX's has to be removable.
        let started = Command::new(exe)
            .current_dir(exe.parent().unwrap_or(exe))
            .creation_flags(CREATE_NO_WINDOW.0)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        if let Err(err) = &started {
            log::warn!("[remote] could not start: {err}");
        }
        started.is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_with_spaces_stays_one_argument() {
        let exe = std::path::Path::new(r"C:\Program Files\OpenDeX\remote\opendex-remote.exe");
        assert_eq!(quoted(exe), r#""C:\Program Files\OpenDeX\remote\opendex-remote.exe""#);
    }

    #[test]
    fn only_a_paired_phone_starts_the_process() {
        assert!(has_phones(br#"{"pc":"a","phones":[{"phone":"b"}]}"#));
        assert!(!has_phones(br#"{"pc":"a","phones":[]}"#));
        assert!(!has_phones(b"{}"));
        assert!(!has_phones(b""));
    }
}
