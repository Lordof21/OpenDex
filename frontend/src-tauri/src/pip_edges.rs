// A popped-out window draws its own edge grips: DeX's dashed preview, applied on release (frontend window/pip/usePipResizeGhost.js).
// Windows offers a second, invisible resize border around a frameless window that keeps its shadow (a few px OUTSIDE the visible
// edge), and Tauri adds a strip along the top. A press there resized the window live, under the picture. Both are switched off for
// these windows only. The window stays resizable, so edge snapping and maximizing work as before.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

/// WM_NCHITTEST answers that start a native resize: HTLEFT (10) … HTBOTTOMRIGHT (17).
fn is_resize_edge(hit: isize) -> bool {
    (10..=17).contains(&hit)
}

/// The popped-out app windows (`os-window-<id>`), not their preview windows.
fn draws_own_edges(label: &str) -> bool {
    label.starts_with("os-window-") && !label.ends_with("-ghost")
}

/// The look of the OS frame of a popped-out window. Windows 11 rounds the corners of a frameless window and draws a 1 px border of its
/// own round it, on every side — also on a side that lies on the screen's edge, where the page's own frame line is already left off
/// (frontend window/pip/pipBorder.js). `flush`: the window touches an edge of the work area (snapped to a half / a corner, maximized,
/// full screen): square corners and no OS border, so nothing of the window is seen at that edge; the page still draws its line on the
/// sides that are not on an edge. Not flush: the default look. Older Windows has neither attribute: nothing happens.
#[tauri::command]
pub fn pip_frame_flush(window: tauri::WebviewWindow, flush: bool) {
    #[cfg(windows)]
    if draws_own_edges(window.label()) {
        if let Ok(hwnd) = window.hwnd() {
            win::set_flush(hwnd, flush);
        }
    }
    #[cfg(not(windows))]
    let _ = (window, flush);
}

#[cfg(windows)]
mod win {
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, ShowWindow, HTNOWHERE, SW_HIDE, WM_NCHITTEST, WM_SIZE};

    const SUBCLASS_ID: usize = 0x0DEF;

    /// Tauri's own resize strip over the top of the page (it would also swallow the top grip's presses).
    fn hide_resize_strip(hwnd: HWND) {
        if let Ok(strip) = unsafe { FindWindowExW(Some(hwnd), None, w!("TAURI_DRAG_RESIZE_BORDERS"), None) } {
            let _ = unsafe { ShowWindow(strip, SW_HIDE) };
        }
    }

    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
        let result = unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
        match msg {
            WM_NCHITTEST if super::is_resize_edge(result.0) => LRESULT(HTNOWHERE as isize),
            WM_SIZE => {
                hide_resize_strip(hwnd);
                result
            }
            _ => result,
        }
    }

    /// DWMWCP_DONOTROUND / DWMWCP_DEFAULT and DWMWA_COLOR_NONE / DWMWA_COLOR_DEFAULT (the border colour).
    pub fn set_flush(hwnd: HWND, flush: bool) {
        use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE, DWM_WINDOW_CORNER_PREFERENCE, DWMWCP_DEFAULT, DWMWCP_DONOTROUND};
        let corners: DWM_WINDOW_CORNER_PREFERENCE = if flush { DWMWCP_DONOTROUND } else { DWMWCP_DEFAULT };
        let border: u32 = if flush { 0xFFFF_FFFE } else { 0xFFFF_FFFF };
        unsafe {
            let _ = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corners as *const _ as *const _, std::mem::size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32);
            let _ = DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &border as *const _ as *const _, std::mem::size_of::<u32>() as u32);
        }
    }

    /// Must run on the window's own thread (the main one).
    pub fn own_edges(hwnd: HWND) {
        let _ = unsafe { SetWindowSubclass(hwnd, Some(proc), SUBCLASS_ID, 0) };
        hide_resize_strip(hwnd);
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("pip-edges")
        .on_window_ready(|window| {
            if !draws_own_edges(window.label()) {
                return;
            }
            #[cfg(windows)]
            {
                let target = window.clone();
                // Queued: Tauri attaches its strip while the window is still being made.
                let _ = window.run_on_main_thread(move || {
                    if let Ok(hwnd) = target.hwnd() {
                        win::own_edges(hwnd);
                    }
                });
            }
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::{draws_own_edges, is_resize_edge};

    #[test]
    fn only_the_resize_answers_are_taken_away() {
        // HTNOWHERE 0, HTCLIENT 1, HTCAPTION 2, HTCLOSE 20 stay as they are.
        assert!([0, 1, 2, 20].iter().all(|hit| !is_resize_edge(*hit)));
        assert!((10..=17).all(is_resize_edge));
    }

    #[test]
    fn only_popped_out_app_windows() {
        assert!(draws_own_edges("os-window-35f2cd806d7f"));
        assert!(!draws_own_edges("os-window-35f2cd806d7f-ghost"));
        assert!(!draws_own_edges("main"));
        assert!(!draws_own_edges("flyout"));
        assert!(!draws_own_edges("ws-pip-task1"));
    }
}
