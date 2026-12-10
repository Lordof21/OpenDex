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
