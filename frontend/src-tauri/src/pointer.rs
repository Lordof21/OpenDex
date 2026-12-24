// Mouse button state for the PiP window. While the OS resizes a frameless window (`startResizeDragging`) Windows runs its own modal
// loop: the page gets resize events but NO pointer events, so it cannot see the moment the button is released. The PiP asks here
// instead, and re-requests the stream size only once the button is up (src/window/pip/pipBridge.js `isPrimaryButtonDown`).

/// True while the PRIMARY mouse button (the one that drags / resizes) is physically held.
/// `async`: off the main thread — a plain command runs on it, and during the resize the main thread is inside Windows' modal sizing
/// loop, which held the answer back. GetAsyncKeyState works from any thread.
#[tauri::command(async)]
pub fn primary_button_down(app: tauri::AppHandle) -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};

        let _ = app;
        // GetAsyncKeyState reports the PHYSICAL buttons: with swapped buttons (left-handed setting) the primary one is the right.
        let swapped = unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0;
        let key = if swapped { VK_RBUTTON } else { VK_LBUTTON };
        // the high bit = down right now
        return (unsafe { GetAsyncKeyState(key.0 as i32) } as u16) & 0x8000 != 0;
    }
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        // Bit 0 is the primary button, also with swapped buttons.
        objc2_app_kit::NSEvent::pressedMouseButtons() & 1 != 0
    }
    #[cfg(target_os = "linux")]
    {
        use gtk::gdk::{self, prelude::*};
        // Only the main thread may ask GDK; on a native Wayland session it does not know outside our own windows and says no.
        let (tx, rx) = std::sync::mpsc::channel();
        let asked = app.run_on_main_thread(move || {
            let held = gdk::Display::default().and_then(|display| {
                let pointer = display.default_seat()?.pointer()?;
                let (_, _, _, state) = display.default_screen().root_window()?.device_position(&pointer);
                Some(state.contains(gdk::ModifierType::BUTTON1_MASK))
            });
            let _ = tx.send(held.unwrap_or(false));
        });
        asked.is_ok() && rx.recv_timeout(std::time::Duration::from_millis(300)).unwrap_or(false)
    }
}
