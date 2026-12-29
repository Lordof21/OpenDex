// The remote control process (backend/opendex_remote): the paired phones use this PC through it, also while OpenDeX is closed.
// Here it is only started, and entered into the programs that start with the system. Talking to it is the backend's business.
//
// It is not a Tauri sidecar: those are ended with the app. A second copy ends itself, so starting it needs no look first.
// A system without such a process (an Intel Mac, Linux on ARM) has no program there, and the commands say so.

#[cfg(windows)]
use win as system;
#[cfg(not(windows))]
use posix as system;

/// Starts the process. False: it is not part of this build, or could not be started.
#[tauri::command(async)]
pub fn ensure_remote(app: tauri::AppHandle) -> bool {
    system::program(&app).is_some_and(|exe| system::start(&exe))
}

/// Does it start with the system? None: there is no such process here.
#[tauri::command]
pub fn remote_autostart(app: tauri::AppHandle) -> Option<bool> {
    (cfg!(windows) || system::program(&app).is_some()).then(|| system::ENTRY.is_on())
}

/// Answers with what holds afterwards.
#[tauri::command]
pub fn set_remote_autostart(app: tauri::AppHandle, on: bool) -> Option<bool> {
    if !on {
        system::ENTRY.remove();
    } else if let Some(exe) = system::program(&app) {
        system::ENTRY.write(&system::command(&exe));
    }
    remote_autostart(app)
}

/// Once, when OpenDeX starts: whoever has no paired phone never gets this process.
pub fn init(app: &tauri::AppHandle) {
    let Some(exe) = system::program(app) else { return };
    system::ENTRY.follow(&system::command(&exe));
    if is_paired(app) {
        system::start(&exe);
    }
}

/// Is there a phone that may use this PC?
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
fn has_phones(pairs: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(pairs)
        .is_ok_and(|pairs| pairs["phones"].as_array().is_some_and(|phones| !phones.is_empty()))
}

/// 1 is `taskkill /F`; backend/opendex_remote/__main__.py has another number for its own mistakes.
#[cfg(any(windows, test))]
fn has_crashed(code: i32) -> bool {
    !matches!(code, 0 | 1)
}

#[cfg(windows)]
mod win {
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    use tauri::Manager;
    use windows::Win32::System::Threading::CREATE_NO_WINDOW;

    const STABLE: Duration = Duration::from_secs(300);
    const SOON: Duration = Duration::from_secs(3);
    const LATER: Duration = Duration::from_secs(60);

    pub const ENTRY: crate::run_key::Entry = crate::run_key::Entry(windows::core::w!("OpenDeX Remote"));

    pub fn command(exe: &Path) -> String {
        super::quoted(exe)
    }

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
        match started {
            Ok(child) => {
                let exe = exe.to_path_buf();
                std::thread::spawn(move || watch(&exe, child));
                true
            }
            Err(err) => {
                log::warn!("[remote] could not start: {err}");
                false
            }
        }
    }

    /// One that has crashed is started again. Not one that has ended by itself, that found another copy at work, or that the
    /// installer has ended: it needs the files.
    fn watch(exe: &Path, mut child: std::process::Child) {
        let started = Instant::now();
        let Some(code) = child.wait().ok().and_then(|status| status.code()) else { return };
        if !super::has_crashed(code) {
            return;
        }
        log::warn!("[remote] crashed with code {code:#x}, starting again");
        std::thread::sleep(if started.elapsed() > STABLE { SOON } else { LATER });
        start(exe);
    }
}

/// macOS: an app of its own inside of OpenDeX's, because the user gives the permissions for the pointer and the screen to an app.
/// Linux: a folder of its own; in an AppImage it is reached through the image, see `become_remote`.
#[cfg(not(windows))]
mod posix {
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};

    pub const ENTRY: crate::login_item::Entry = crate::login_item::Entry { id: "com.opendex.desktop.remote", name: "OpenDeX Remote" };

    #[cfg(target_os = "macos")]
    pub fn program(_app: &tauri::AppHandle) -> Option<PathBuf> {
        let ours = crate::login_item::bundle_of(&std::env::current_exe().ok()?)?;
        let app = ours.join("Contents/Library/LoginItems/OpenDeX Remote.app");
        app.is_dir().then_some(app)
    }

    #[cfg(not(target_os = "macos"))]
    pub fn program(app: &tauri::AppHandle) -> Option<PathBuf> {
        use tauri::Manager;
        let exe = app.path().resource_dir().ok()?.join("remote").join("opendex-remote");
        exe.is_file().then_some(exe)
    }

    /// `-n`: also when one runs already. It ends itself, or takes the place of one of another version.
    pub fn command(exe: &Path) -> Vec<String> {
        if cfg!(target_os = "macos") {
            return vec!["/usr/bin/open".into(), "-g".into(), "-n".into(), exe.display().to_string()];
        }
        match std::env::var("APPIMAGE") {
            Ok(image) if !image.is_empty() => vec![image, super::REMOTE_FLAG.into()],
            _ => vec![exe.display().to_string()],
        }
    }

    pub fn start(exe: &Path) -> bool {
        use std::os::unix::process::CommandExt;
        let words = command(exe);
        let started = Command::new(&words[0])
            .args(&words[1..])
            .current_dir("/")
            .process_group(0) // it goes on when OpenDeX ends
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        match started {
            Ok(mut child) => {
                std::thread::spawn(move || child.wait()); // or it would stay in the list of processes
                true
            }
            Err(err) => {
                log::warn!("[remote] could not start: {err}");
                false
            }
        }
    }
}

/// `OpenDeX.AppImage --remote`: the files of an AppImage are there only as long as the program that it has started. So that one
/// becomes the remote control process, before it has done anything else. Returns only when that is not possible.
#[cfg(target_os = "linux")]
pub fn become_remote() {
    use std::os::unix::process::CommandExt;
    let usr = std::env::current_exe().ok().and_then(|exe| Some(exe.parent()?.parent()?.to_path_buf()));
    if let Some(usr) = usr {
        let err = std::process::Command::new(usr.join("lib/OpenDeX/remote/opendex-remote")).exec();
        eprintln!("the remote control process could not start: {err}");
    }
}

#[cfg(not(windows))]
pub const REMOTE_FLAG: &str = "--remote";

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
