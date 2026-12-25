// "Release the phone and wait" leaves only the tray icon behind: the backend ends and every window is destroyed (and WebView2 with them),
// so nothing runs that costs memory, battery or the phone's time. It starts again with a click on the tray icon, from the
// global shortcut, or by opening OpenDeX the usual way. (There used to be a panel with a Start button in between: a webview
// built on the click, which could fail to appear or lose its focus and destroy itself, and the click then did nothing.)
// "Quit" (leave) does the same clean-up and then ends the process.

#[cfg(windows)]
use std::sync::atomic::AtomicU32;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(windows)]
use std::time::Duration;

use tauri::menu::{Menu, MenuItem};
use tauri::{AppHandle, Manager, WebviewWindowBuilder};

use crate::texts::text;

pub const HOTKEY_LABEL: &str = "Ctrl+Alt+Shift+O";

static ACTIVE: AtomicBool = AtomicBool::new(false);
#[cfg(windows)]
static HOTKEY_THREAD: AtomicU32 = AtomicU32::new(0);
static HOTKEY_HELD: AtomicBool = AtomicBool::new(false);

pub fn active() -> bool {
    ACTIVE.load(Ordering::SeqCst)
}

/// Stops everything but the tray icon. Off the main thread: the backend's clean-up takes a few seconds.
pub fn enter(app: &AppHandle) {
    if ACTIVE.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        set_tray(&app, true);
        wind_down(&app);
        listen(&app);
    });
}

/// The same clean-up, and then the process ends.
pub fn leave(app: &AppHandle) {
    if ACTIVE.swap(true, Ordering::SeqCst) {
        return app.exit(0); // already waiting in the tray: nothing is left to clean up
    }
    let app = app.clone();
    std::thread::spawn(move || {
        wind_down(&app);
        app.exit(0);
    });
}

/// Off the main thread: the backend hands the phone's settings back and takes a few seconds.
fn wind_down(app: &AppHandle) {
    crate::app_links::remove_send_to(app);
    crate::win_toasts::clear_now();
    crate::sidecar::shutdown_backend(app);
    crate::app_links::release_all(app);
    crate::presence::reset(app);
    crate::capture::forget_all(app);
    crate::pip_ghost::hide_now(app);
    crate::file_dialog::stop(app);
    for (_, window) in app.webview_windows() {
        let _ = window.destroy();
    }
}

/// Everything starts again, as at a first start. `args`: what a shortcut or the taskbar menu asked for meanwhile.
pub fn wake(app: &AppHandle, args: Vec<String>) {
    if !ACTIVE.swap(false, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    // Its own thread: building a webview inside an event handler or a command deadlocks on Windows.
    std::thread::spawn(move || {
        stop_listening(&app); // here: the shortcut's own handler may be what called us
        crate::desktop::reset_quit();
        crate::sidecar::rearm();
        crate::sidecar::spawn_backend(app.clone());
        if let Err(err) = open_windows(&app) {
            log::error!("[standby] could not start again: {err}");
            enter(&app);
            return;
        }
        set_tray(&app, false);
        if crate::launch::receive(&app, &args) {
            crate::launch::show_if_not_taken(&app);
        } else {
            crate::desktop::show(&app, None);
        }
    });
}

fn open_windows(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window("main").is_none() {
        let config = app.config().app.windows.first().cloned().ok_or(tauri::Error::WindowNotFound)?;
        WebviewWindowBuilder::from_config(app, &config)?.build()?;
    }
    if let Err(err) = crate::flyout::window(app) {
        log::warn!("[flyout] could not create the panel: {err}");
    }
    crate::presence::watch(app);
    crate::file_dialog::watch(app);
    Ok(())
}

/// The tray menu again, in the words there are now (texts.rs).
pub fn refresh_tray(app: &AppHandle) {
    set_tray(app, active());
}

fn set_tray(app: &AppHandle, off: bool) {
    let Some(tray) = app.tray_by_id(crate::tray::ID) else {
        return;
    };
    let menu = if off { standby_menu(app) } else { crate::tray::running_menu(app) };
    match menu {
        Ok(menu) => {
            let _ = tray.set_menu(Some(menu));
        }
        Err(err) => log::warn!("[standby] tray menu: {err}"),
    }
    let _ = tray.set_tooltip(Some(if off { text("off") } else { "OpenDeX".into() }));
}

fn standby_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let start = MenuItem::with_id(app, "wake", text("start"), true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", text("quit"), true, None::<&str>)?;
    Menu::with_items(app, &[&start, &exit])
}

/// The global shortcut, only while OpenDeX is off: a thread of its own that waits for it (no window is left to receive it).
#[cfg(windows)]
fn listen(app: &AppHandle) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY};

    const ID: i32 = 0x0D38;
    let app = app.clone();
    let (ready, registered) = std::sync::mpsc::channel();
    std::thread::spawn(move || unsafe {
        let modifiers = MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_NOREPEAT;
        if RegisterHotKey(None, ID, modifiers, u32::from(b'O')).is_err() {
            log::warn!("[standby] another program holds {HOTKEY_LABEL}");
            let _ = ready.send(false);
            return;
        }
        HOTKEY_THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
        let _ = ready.send(true);
        let mut message = MSG::default();
        // Ends with WM_QUIT (stop_listening) or with the shortcut.
        while GetMessageW(&mut message, None, 0, 0).0 > 0 {
            if message.message == WM_HOTKEY && message.wParam.0 == ID as usize {
                wake(&app, Vec::new());
                break;
            }
        }
        let _ = UnregisterHotKey(None, ID);
    });
    HOTKEY_HELD.store(registered.recv_timeout(Duration::from_secs(1)).unwrap_or(false), Ordering::SeqCst);
}

#[cfg(windows)]
fn stop_listening(_app: &AppHandle) {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};

    HOTKEY_HELD.store(false, Ordering::SeqCst);
    let thread = HOTKEY_THREAD.swap(0, Ordering::SeqCst);
    if thread != 0 {
        unsafe {
            let _ = PostThreadMessageW(thread, WM_QUIT, WPARAM(0), LPARAM(0));
        }
    }
}

#[cfg(not(windows))]
static START: crate::hotkeys::Keys =
    crate::hotkeys::Keys { accelerator: "Ctrl+Alt+Shift+O", trigger: "CTRL+ALT+SHIFT+o", description: "Start OpenDeX" };

#[cfg(not(windows))]
fn listen(app: &AppHandle) {
    HOTKEY_HELD.store(crate::hotkeys::set(app, "wake", Some(&START), |app| wake(app, Vec::new())), Ordering::SeqCst);
}

#[cfg(not(windows))]
fn stop_listening(app: &AppHandle) {
    HOTKEY_HELD.store(false, Ordering::SeqCst);
    crate::hotkeys::set(app, "wake", None, |_| {});
}

/// The shortcut to show in the panel; None when another program holds it.
#[tauri::command]
pub fn standby_hotkey() -> Option<&'static str> {
    HOTKEY_HELD.load(Ordering::SeqCst).then_some(HOTKEY_LABEL)
}

#[tauri::command]
pub async fn standby_wake(app: AppHandle) {
    wake(&app, Vec::new());
}

#[tauri::command]
pub async fn standby_exit(app: AppHandle) {
    app.exit(0);
}
