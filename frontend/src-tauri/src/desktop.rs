// The main window is "the DeX desktop". Closing it keeps OpenDeX in the tray (the panel stays usable and the phone stays
// connected) unless the user chose to quit on close; quitting is explicit (tray or panel) and leaves the tray icon (standby.rs).

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Window};

const MAIN: &str = "main";
/// The page closes the windows it draws once the desktop is no longer on screen (frontend/src/flyout/desktopHost.js).
const HIDDEN_EVENT: &str = "opendex://desktop-hidden";
/// The page is asked to show something after the window comes back ("settings").
const SHOW_EVENT: &str = "opendex://desktop-show";
/// The panel is told whenever the desktop comes or goes (its button reads "enter" or "leave").
const VISIBLE_EVENT: &str = "opendex://desktop-visible";

/// The page is asked before quitting: it may have a question for the user (the open 5555 port).
const QUIT_EVENT: &str = "opendex://quit-requested";
/// A page that does not even acknowledge in this time is hung or not up yet: quit without it.
const QUIT_ACK_TIMEOUT: Duration = Duration::from_secs(2);

static QUIT_ON_CLOSE: AtomicBool = AtomicBool::new(false);
static QUIT_PENDING: AtomicBool = AtomicBool::new(false);
static QUIT_ACKED: AtomicBool = AtomicBool::new(false);

pub fn show(app: &AppHandle, view: Option<&str>) {
    crate::presence::end_panic(app); // opening OpenDeX ends privacy mode
    crate::flyout::hide(app);
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit_to(MAIN, SHOW_EVENT, view);
    announce(app);
}

pub fn hide(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let _ = window.hide();
    let _ = window.emit_to(MAIN, HIDDEN_EVENT, ());
    announce(app);
}

/// What the window really is now, not what was asked of it: a show or hide that failed leaves the panel's button as it was.
fn announce(app: &AppHandle) {
    let _ = app.emit_to(crate::flyout::LABEL, VISIBLE_EVENT, desktop_visible(app.clone()));
}

/// The user wants to leave OpenDeX: the page answers with finish_quit or cancel_quit.
pub fn request_quit(app: &AppHandle) {
    crate::flyout::hide(app);
    let Some(window) = app.get_webview_window(MAIN) else {
        return quit(app);
    };
    if QUIT_PENDING.swap(true, Ordering::SeqCst) {
        // Asked a second time while the question is on screen: bring it back in front.
        if QUIT_ACKED.load(Ordering::SeqCst) {
            let _ = window.show();
            let _ = window.set_focus();
        }
        return;
    }
    QUIT_ACKED.store(false, Ordering::SeqCst);
    let _ = window.emit_to(MAIN, QUIT_EVENT, ());
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_ACK_TIMEOUT);
        if QUIT_PENDING.load(Ordering::SeqCst) && !QUIT_ACKED.load(Ordering::SeqCst) {
            quit(&app);
        }
    });
}

/// Quitting stops everything but the tray icon (standby.rs); "Tamamen kapat" there ends the process.
fn quit(app: &AppHandle) {
    crate::standby::enter(app);
}

/// A fresh start after standby: no question is on screen any more.
pub fn reset_quit() {
    QUIT_PENDING.store(false, Ordering::SeqCst);
    QUIT_ACKED.store(false, Ordering::SeqCst);
}

pub fn on_window_event(window: &Window, event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        if QUIT_ON_CLOSE.load(Ordering::SeqCst) {
            request_quit(window.app_handle());
        } else {
            hide(window.app_handle());
        }
    }
}

#[tauri::command]
pub fn show_desktop(app: AppHandle, view: Option<String>) {
    show(&app, view.as_deref());
}

#[tauri::command]
pub fn hide_desktop(app: AppHandle) {
    hide(&app);
}

#[tauri::command]
pub fn desktop_visible(app: AppHandle) -> bool {
    app.get_webview_window(MAIN).and_then(|w| w.is_visible().ok()).unwrap_or(false)
}

#[tauri::command]
pub fn set_quit_on_close(value: bool) {
    QUIT_ON_CLOSE.store(value, Ordering::SeqCst);
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    request_quit(&app);
}

#[tauri::command]
pub fn quit_ack() {
    QUIT_ACKED.store(true, Ordering::SeqCst);
}

// `async`: the graceful shutdown (a few seconds) must not block the main thread.
#[tauri::command]
pub async fn finish_quit(app: AppHandle) {
    quit(&app);
}

#[tauri::command]
pub fn cancel_quit() {
    QUIT_PENDING.store(false, Ordering::SeqCst);
}

/// Puts the desktop or an app's own window in front of whatever the user has on screen: they asked for it (a shortcut, Windows
/// search, the tray panel). `set_focus` alone is not enough for an app window: it is made seconds after the click, once the
/// phone's stream is up, and by then Windows has taken back the right to come forward, so the window opens behind everything.
/// False when the keyboard could not be had (the window is then only on top).
#[tauri::command]
pub fn bring_to_front(app: AppHandle, label: String) -> bool {
    if label != MAIN && !label.starts_with("os-window-") {
        return false;
    }
    let Some(window) = app.get_webview_window(&label) else {
        return false;
    };
    let _ = window.unminimize();
    let _ = window.show();
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        let in_front = raise(hwnd.0 as *mut std::ffi::c_void, window.is_always_on_top().unwrap_or(false));
        let _ = window.set_focus();
        return in_front;
    }
    window.set_focus().is_ok()
}

#[cfg(windows)]
fn raise(raw: *mut std::ffi::c_void, always_on_top: bool) -> bool {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow, SetWindowPos, HWND_NOTOPMOST,
        HWND_TOPMOST, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
    };
    let hwnd = HWND(raw);
    unsafe {
        let front = GetForegroundWindow();
        if front == hwnd {
            return true;
        }
        // Sharing input with the thread that has the foreground is what lets this one take it.
        let ours = GetCurrentThreadId();
        let theirs = GetWindowThreadProcessId(front, None);
        let attached = theirs != 0 && theirs != ours && AttachThreadInput(ours, theirs, true).as_bool();
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        if attached {
            let _ = AttachThreadInput(ours, theirs, false);
        }
        if GetForegroundWindow() == hwnd {
            return true;
        }
        // Refused all the same: at least it must not open behind the other windows.
        if !always_on_top {
            let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW;
            let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags);
            let _ = SetWindowPos(hwnd, Some(HWND_NOTOPMOST), 0, 0, 0, 0, flags);
        }
        false
    }
}

/// Puts a hidden desktop on screen for a question and takes it away again — without the show/hide events, which would move
/// the app windows between the desktop and their own windows.
#[tauri::command]
pub fn reveal_for_question(app: AppHandle, visible: bool) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    if visible {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else {
        let _ = window.hide();
    }
    announce(&app);
}
