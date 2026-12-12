// "OpenDeX'ten çık" leaves only the tray icon behind: the backend ends and every window is destroyed (and WebView2 with them),
// so nothing runs that costs memory, battery or the phone's time. It starts again from the tray (a small panel with a Start
// button, built on demand and destroyed when it closes), from the global shortcut, or by opening OpenDeX the usual way.
// "Tamamen kapat" ends the process.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem};
use tauri::{AppHandle, Manager, Rect, WebviewUrl, WebviewWindowBuilder};

/// The standby panel has its own label: it is destroyed while the quick panel ("flyout") is being made again.
pub const PANEL: &str = "standby";
const PANEL_SIZE: (f64, f64) = (300.0, 184.0);
/// As the quick panel's: the click that closed the panel by taking its focus must not open it again.
const REOPEN_GUARD: Duration = Duration::from_millis(250);
pub const HOTKEY_LABEL: &str = "Ctrl+Alt+Shift+O";

static ACTIVE: AtomicBool = AtomicBool::new(false);
static HOTKEY_THREAD: AtomicU32 = AtomicU32::new(0);
static HOTKEY_HELD: AtomicBool = AtomicBool::new(false);
static PANEL_CLOSED_AT: Mutex<Option<Instant>> = Mutex::new(None);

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
        crate::app_links::remove_send_to(&app);
        crate::sidecar::shutdown_backend(&app);
        crate::app_links::release_all(&app);
        crate::presence::reset(&app);
        crate::capture::forget_all(&app);
        for (label, window) in app.webview_windows() {
            if label != PANEL {
                let _ = window.destroy();
            }
        }
        listen(&app);
    });
}

/// Everything starts again, as at a first start. `args`: what a shortcut or the taskbar menu asked for meanwhile.
pub fn wake(app: &AppHandle, args: Vec<String>) {
    if !ACTIVE.swap(false, Ordering::SeqCst) {
        return;
    }
    stop_listening();
    let app = app.clone();
    // Its own thread: building a webview inside an event handler or a command deadlocks on Windows.
    std::thread::spawn(move || {
        crate::desktop::reset_quit();
        crate::sidecar::rearm();
        crate::sidecar::spawn_backend(app.clone());
        if let Err(err) = open_windows(&app) {
            log::error!("[standby] could not start again: {err}");
            enter(&app);
            return;
        }
        // Only now: with no window at all the app would ask to exit.
        if let Some(panel) = app.get_webview_window(PANEL) {
            let _ = panel.destroy();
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
    Ok(())
}

/// The tray icon was clicked while OpenDeX is off: the small panel with the Start button, or away with it.
pub fn toggle_panel(app: &AppHandle, icon: Rect) {
    if let Some(panel) = app.get_webview_window(PANEL) {
        let _ = panel.destroy();
        return;
    }
    if PANEL_CLOSED_AT.lock().unwrap().is_some_and(|at| at.elapsed() < REOPEN_GUARD) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let result = WebviewWindowBuilder::new(&app, PANEL, WebviewUrl::App("index.html?standby=1".into()))
            .title("OpenDeX")
            .inner_size(PANEL_SIZE.0, PANEL_SIZE.1)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(true)
            .visible(false)
            .build()
            .and_then(|panel| {
                crate::flyout::position(&app, &panel, Some(icon), PANEL_SIZE)?;
                panel.show()?;
                panel.set_focus()
            });
        if let Err(err) = result {
            log::warn!("[standby] could not show the panel: {err}");
        }
    });
}

/// The panel closes like a Windows flyout: with its focus. Destroyed, not hidden — a hidden webview still costs memory.
pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::Focused(false) = event {
        *PANEL_CLOSED_AT.lock().unwrap() = Some(Instant::now());
        let _ = window.destroy();
    }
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
    let _ = tray.set_tooltip(Some(if off { "OpenDeX kapalı — başlatmak için tıklayın" } else { "OpenDeX" }));
}

fn standby_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let start = MenuItem::with_id(app, "wake", "OpenDeX'i başlat", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", "Tamamen kapat", true, None::<&str>)?;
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
fn stop_listening() {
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
fn listen(_app: &AppHandle) {}

#[cfg(not(windows))]
fn stop_listening() {}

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

#[tauri::command]
pub async fn standby_close_panel(app: AppHandle) {
    if let Some(panel) = app.get_webview_window(PANEL) {
        let _ = panel.destroy();
    }
}
