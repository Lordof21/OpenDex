// Two places outside OpenDeX the interface can take the user to. Fixed targets: the page chooses which, never what.

use tauri::AppHandle;

/// Windows' own page with the network's "public / private" choice (ConnectDialog's network warning).
#[tauri::command]
pub fn open_network_settings() -> bool {
    #[cfg(windows)]
    let opened = std::process::Command::new("explorer.exe").arg("ms-settings:network-status").spawn();
    #[cfg(target_os = "macos")]
    let opened = std::process::Command::new("open").arg("x-apple.systempreferences:com.apple.Network-Settings.extension").spawn();
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let opened = std::process::Command::new("nm-connection-editor").spawn();
    opened.is_ok()
}

/// The folder with the backend's log files, for a start that failed: the backend is not there to be asked.
#[tauri::command]
pub fn open_log_folder(app: AppHandle) -> bool {
    let Some(folder) = crate::sidecar::log_folder(&app).filter(|folder| folder.is_dir()) else {
        return false;
    };
    #[cfg(windows)]
    let program = "explorer.exe";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let program = "xdg-open";
    std::process::Command::new(program).arg(folder).spawn().is_ok()
}
