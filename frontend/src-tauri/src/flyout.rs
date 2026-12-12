// The tray quick panel: one small frameless window (`/?flyout=1`, frontend/src/flyout/), created hidden at start so a click
// shows it at once. It sits next to the tray icon and hides when it loses focus.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Rect, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window};

pub const LABEL: &str = "flyout";
const WIDTH: f64 = 376.0;
const HEIGHT: f64 = 560.0;
const GAP: f64 = 12.0;
/// A click on the tray icon first takes the panel's focus (hiding it) and then arrives as a click: within this window the
/// click means "close", not "open again".
const REOPEN_GUARD: Duration = Duration::from_millis(250);
/// The page learns it is on screen (refresh what it shows) or off it (stop refreshing).
const VISIBILITY_EVENT: &str = "opendex://flyout-visibility";

#[derive(Default)]
pub struct FlyoutState {
    hidden_at: Mutex<Option<Instant>>,
    /// Where the tray icon was last clicked: the panel opens there again when asked from elsewhere (menu, second launch).
    anchor: Mutex<Option<Rect>>,
}

pub fn window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(existing) = app.get_webview_window(LABEL) {
        return Ok(existing);
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?flyout=1".into()))
        .title("OpenDeX")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(true)
        .visible(false)
        .build()
}

/// Top-left corner (physical px) for a panel of `size` beside the tray icon at `icon` = (x, y, w, h), inside the monitor
/// `screen` = (x, y, w, h). Right edges aligned; above the icon when the taskbar is at the bottom, below it when at the top.
fn place(icon: (f64, f64, f64, f64), size: (f64, f64), screen: (f64, f64, f64, f64), gap: f64) -> (f64, f64) {
    let (ix, iy, iw, ih) = icon;
    let (sx, sy, sw, sh) = screen;
    let x = (ix + iw - size.0).clamp(sx + gap, (sx + sw - size.0 - gap).max(sx + gap));
    let lower_half = iy + ih / 2.0 > sy + sh / 2.0;
    let y = if lower_half { iy - size.1 - gap } else { iy + ih + gap };
    (x, y.clamp(sy + gap, (sy + sh - size.1 - gap).max(sy + gap)))
}

/// Puts `panel` (logical `size`) beside the tray icon at `anchor`.
pub fn position(app: &AppHandle, panel: &WebviewWindow, anchor: Option<Rect>, size: (f64, f64)) -> tauri::Result<()> {
    let monitor = match &anchor {
        Some(rect) => {
            let at = rect.position.to_physical::<f64>(1.0);
            app.monitor_from_point(at.x, at.y)?
        }
        None => None,
    };
    let Some(monitor) = monitor.or(app.primary_monitor()?) else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    let (origin, bounds) = (monitor.position(), monitor.size());
    let screen = (origin.x as f64, origin.y as f64, bounds.width as f64, bounds.height as f64);
    let icon = match &anchor {
        Some(rect) => {
            let at = rect.position.to_physical::<f64>(scale);
            let size = rect.size.to_physical::<f64>(scale);
            (at.x, at.y, size.width, size.height)
        }
        // Never clicked yet: the corner the tray normally lives in, above a 48 px taskbar.
        None => (screen.0 + screen.2, screen.1 + screen.3 - 48.0 * scale, 0.0, 48.0 * scale),
    };
    let (x, y) = place(icon, (size.0 * scale, size.1 * scale), screen, GAP * scale);
    panel.set_position(PhysicalPosition::new(x, y))
}

pub fn show(app: &AppHandle) {
    let anchor = app.state::<FlyoutState>().anchor.lock().unwrap().clone();
    let result = window(app).and_then(|panel| {
        position(app, &panel, anchor, (WIDTH, HEIGHT))?;
        panel.show()?;
        panel.set_focus()?;
        panel.emit_to(LABEL, VISIBILITY_EVENT, true)
    });
    if let Err(err) = result {
        log::warn!("[flyout] could not show the panel: {err}");
    }
}

pub fn hide(app: &AppHandle) {
    let Some(panel) = app.get_webview_window(LABEL) else {
        return;
    };
    if !panel.is_visible().unwrap_or(false) {
        return;
    }
    let _ = panel.hide();
    let _ = panel.emit_to(LABEL, VISIBILITY_EVENT, false);
    *app.state::<FlyoutState>().hidden_at.lock().unwrap() = Some(Instant::now());
}

/// The tray icon was clicked at `icon`.
pub fn toggle(app: &AppHandle, icon: Rect) {
    let state = app.state::<FlyoutState>();
    *state.anchor.lock().unwrap() = Some(icon);
    let visible = app.get_webview_window(LABEL).and_then(|w| w.is_visible().ok()).unwrap_or(false);
    let just_hidden = state.hidden_at.lock().unwrap().is_some_and(|at| at.elapsed() < REOPEN_GUARD);
    if visible {
        hide(app);
    } else if !just_hidden {
        show(app);
    }
}

/// Window events of the panel: it closes like a Windows flyout (focus lost, or a close request that only hides it).
pub fn on_window_event(window: &Window, event: &tauri::WindowEvent) {
    match event {
        tauri::WindowEvent::Focused(false) => hide(window.app_handle()),
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(window.app_handle());
        }
        _ => {}
    }
}

#[tauri::command]
pub fn flyout_show(app: AppHandle) {
    show(&app);
}

#[tauri::command]
pub fn flyout_hide(app: AppHandle) {
    hide(&app);
}

#[cfg(test)]
mod tests {
    use super::place;

    const SCREEN: (f64, f64, f64, f64) = (0.0, 0.0, 1920.0, 1080.0);

    #[test]
    fn opens_above_a_bottom_taskbar_with_right_edges_aligned() {
        assert_eq!(place((1700.0, 1040.0, 24.0, 40.0), (376.0, 560.0), SCREEN, 12.0), (1348.0, 468.0));
    }

    #[test]
    fn opens_below_a_top_taskbar_and_never_leaves_the_screen() {
        assert_eq!(place((1900.0, 0.0, 24.0, 40.0), (376.0, 560.0), SCREEN, 12.0), (1532.0, 52.0));
        assert_eq!(place((10.0, 1040.0, 24.0, 40.0), (376.0, 560.0), SCREEN, 12.0).0, 12.0);
    }
}
