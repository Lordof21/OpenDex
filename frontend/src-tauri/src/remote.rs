// The remote control process (backend/opendex_remote): the paired phones use this PC through it, also while OpenDeX is closed.
// Here it is only started, and entered into the programs that start with Windows. Talking to it is the backend's business.
//
// It is not a Tauri sidecar: those are ended with the app. A second copy ends itself, so starting it needs no look first.
// Windows only; elsewhere there is no such process and the commands say so.

#[cfg(windows)]
use windows::core::{w, PCWSTR};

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
    return Some(win::entry().is_some() && !win::switched_off());
    #[cfg(not(windows))]
    None
}

/// Answers with what holds afterwards.
#[tauri::command]
pub fn set_remote_autostart(app: tauri::AppHandle, on: bool) -> Option<bool> {
    #[cfg(windows)]
    if !on {
        win::remove_entry();
    } else if let Some(exe) = win::program(&app) {
        win::write_entry(&quoted(&exe));
    }
    #[cfg(not(windows))]
    let _ = (app, on);
    remote_autostart()
}

/// Once, when OpenDeX starts: whoever has no paired phone never gets this process.
#[cfg(windows)]
pub fn init(app: &tauri::AppHandle) {
    let Some(exe) = win::program(app) else { return };
    let wanted = quoted(&exe);
    if win::entry().is_some_and(|entry| entry != wanted) {
        win::write_entry(&wanted); // the portable OpenDeX was moved to another folder
    }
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
    use windows::Win32::System::Registry::{
        RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_BINARY, RRF_RT_REG_SZ,
    };
    use windows::Win32::System::Threading::CREATE_NO_WINDOW;

    use super::{w, PCWSTR};

    const RUN: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Run");
    /// Where the Task Manager and Settings keep "off" for an entry that stays in RUN.
    const APPROVED: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run");
    const NAME: PCWSTR = w!("OpenDeX Remote");
    const LONGEST: usize = 1024;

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

    pub fn entry() -> Option<String> {
        let mut text = [0u16; LONGEST];
        let mut size = std::mem::size_of_val(&text) as u32;
        let read = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, RUN, NAME, RRF_RT_REG_SZ, None, Some(text.as_mut_ptr().cast()), Some(&mut size))
        };
        read.is_ok().then(|| String::from_utf16_lossy(&text).trim_end_matches('\0').to_string())
    }

    pub fn switched_off() -> bool {
        let mut state = [0u8; 12];
        let mut size = state.len() as u32;
        let read = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, APPROVED, NAME, RRF_RT_REG_BINARY, None, Some(state.as_mut_ptr().cast()), Some(&mut size))
        };
        read.is_ok() && state[0] & 1 == 1
    }

    pub fn write_entry(command: &str) {
        let wide: Vec<u16> = command.encode_utf16().chain([0]).collect();
        let written = unsafe {
            RegSetKeyValueW(HKEY_CURRENT_USER, RUN, NAME, REG_SZ.0, Some(wide.as_ptr().cast()), (wide.len() * 2) as u32)
        };
        if written.is_err() {
            log::warn!("[remote] could not be entered into the startup programs: {written:?}");
        }
        let _ = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, APPROVED, NAME) }; // "on" here means on
    }

    pub fn remove_entry() {
        let _ = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, NAME) }; // not there: that is what was asked for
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
