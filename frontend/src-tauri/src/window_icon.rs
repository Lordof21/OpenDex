// Crisp window / taskbar icon on Windows.
//
// Tauri hands every window ONE bitmap — the first entry of icons/icon.ico, decoded to RGBA — and Windows then scales that single
// bitmap to whatever the taskbar, title bar and Alt-Tab ask for (24/30/36 px for the taskbar at 100/125/150 %). Scaling is what
// makes the icon look blurry. The .ico embedded in the exe (resource 32512, written by tauri-build) already holds a hand-tuned
// frame for every size, so this plugin asks Windows for the exact-size frame and installs it with WM_SETICON:
//   ICON_BIG   -> taskbar size   (24 px at 100 % scale)
//   ICON_SMALL -> title-bar size (16 px at 100 % scale)
// It runs for every window (main, PiP, Workspace PiP) and again when a window moves to a monitor with another scale.
// A window that shows a phone app (app_links.rs) keeps that app's icon instead.
//
// The mark has no ground of its own. The exe's icon is the cream one, for a dark taskbar; where the ground is light a window and the tray
// take the dark one (icons/icon-ink.ico), and change it the moment the user changes the theme (`follow_theme`). Shortcuts and a pinned
// button show the shortcut's icon, which is one picture for both themes: the cream one (app_links.rs, claim_shell_identity).

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(windows)]
mod win {
    use std::ffi::c_void;

    const APP_ICON_RESOURCE: usize = 32512; // IDI_APPLICATION: where tauri-build embeds icons/icon.ico
    const IMAGE_ICON: u32 = 1;
    const WM_SETICON: u32 = 0x0080;
    const LR_LOADFROMFILE: u32 = 0x0010;
    const ICON_SMALL: usize = 0;
    const ICON_BIG: usize = 1;

    const INK_ICO: &[u8] = include_bytes!("../icons/icon-ink.ico");
    const HKEY_CURRENT_USER: isize = 0x8000_0001u32 as i32 as isize;
    const RRF_RT_REG_DWORD: u32 = 0x10;
    const KEY_NOTIFY: u32 = 0x10;
    const REG_NOTIFY_CHANGE_LAST_SET: u32 = 4;
    const PERSONALIZE: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";

    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(key: isize, sub: *const u16, value: *const u16, flags: u32, kind: *mut u32, data: *mut c_void, len: *mut u32) -> i32;
        fn RegOpenKeyExW(key: isize, sub: *const u16, options: u32, access: u32, result: *mut isize) -> i32;
        fn RegNotifyChangeKeyValue(key: isize, subtree: i32, filter: u32, event: *mut c_void, asynchronous: i32) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn CreateIconFromResourceEx(bits: *const u8, size: u32, icon: i32, version: u32, width: i32, height: i32, flags: u32) -> *mut c_void;
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    /// Is the ground dark there? `SystemUsesLightTheme`: taskbar and tray; `AppsUseLightTheme`: title bars. Unreadable: light.
    fn dark(value: &str) -> bool {
        let (mut data, mut len) = (1u32, 4u32);
        let read = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, wide(PERSONALIZE).as_ptr(), wide(value).as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(),
                &mut data as *mut u32 as *mut c_void, &mut len)
        };
        read == 0 && data == 0
    }

    pub fn dark_taskbar() -> bool {
        dark("SystemUsesLightTheme")
    }

    /// Calls `changed` after every write to the theme settings. Runs on a thread of its own, for as long as the app.
    pub fn on_theme_change(changed: impl Fn() + Send + 'static) {
        std::thread::spawn(move || unsafe {
            let mut key = 0isize;
            if RegOpenKeyExW(HKEY_CURRENT_USER, wide(PERSONALIZE).as_ptr(), 0, KEY_NOTIFY, &mut key) != 0 {
                return;
            }
            while RegNotifyChangeKeyValue(key, 0, REG_NOTIFY_CHANGE_LAST_SET, std::ptr::null_mut(), 0) == 0 {
                changed();
            }
        });
    }

    /// The smallest frame of an `.ico` that is at least `size` wide (its bytes), else the largest.
    pub(super) fn frame(ico: &[u8], size: i32) -> Option<&[u8]> {
        let word = |at: usize| ico.get(at..at + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize);
        let count = u16::from_le_bytes(ico.get(4..6)?.try_into().ok()?) as usize;
        let width = |i: usize| ico.get(6 + 16 * i).map_or(0, |&w| if w == 0 { 256 } else { i32::from(w) });
        let best = (0..count).min_by_key(|&i| if width(i) >= size { (0, width(i)) } else { (1, -width(i)) })?;
        let (len, offset) = (word(6 + 16 * best + 8)?, word(6 + 16 * best + 12)?);
        ico.get(offset..offset + len)
    }

    unsafe fn ink_icon(size: i32) -> *mut c_void {
        frame(INK_ICO, size).map_or(std::ptr::null_mut(), |bits| {
            CreateIconFromResourceEx(bits.as_ptr(), bits.len() as u32, 1, 0x0003_0000, size, size, 0)
        })
    }

    extern "system" {
        fn GetModuleHandleW(name: *const u16) -> *mut c_void;
        fn LoadImageW(
            instance: *mut c_void,
            name: *const u16,
            kind: u32,
            width: i32,
            height: i32,
            flags: u32,
        ) -> *mut c_void;
        fn SendMessageW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> isize;
    }

    /// Installs the exact-size frames for `scale` (1.0 = 100 %). A frame that is missing leaves the previous icon untouched.
    pub fn apply(hwnd: *mut c_void, scale: f64) {
        unsafe {
            let module = GetModuleHandleW(std::ptr::null());
            let dark = [dark_taskbar(), dark("AppsUseLightTheme")]; // ICON_BIG stands on the taskbar, ICON_SMALL in a title bar
            install(hwnd, scale, |kind, size| {
                if !dark[usize::from(kind == ICON_SMALL)] {
                    return ink_icon(size);
                }
                LoadImageW(module, APP_ICON_RESOURCE as *const u16, IMAGE_ICON, size, size, 0)
            });
        }
    }

    /// The same, from an `.ico` file (a phone app's icon).
    pub fn apply_file(hwnd: *mut c_void, scale: f64, path: &std::path::Path) {
        use std::os::windows::ffi::OsStrExt;
        let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
        unsafe {
            install(hwnd, scale, |_, size| {
                LoadImageW(std::ptr::null_mut(), name.as_ptr(), IMAGE_ICON, size, size, LR_LOADFROMFILE)
            });
        }
    }

    unsafe fn install(hwnd: *mut c_void, scale: f64, load: impl Fn(usize, i32) -> *mut c_void) {
        for (kind, base) in [(ICON_BIG, 24.0), (ICON_SMALL, 16.0)] {
            let icon = load(kind, (base * scale).round() as i32);
            if !icon.is_null() {
                SendMessageW(hwnd, WM_SETICON, kind, icon as isize);
            }
        }
    }
}


#[cfg(windows)]
pub use win::apply_file;

/// The tray's picture: the mark in the ink that can be seen there. macOS colours it itself (`icon_as_template` in tray.rs); Linux panels are
/// dark on the desktops that show a tray icon by default.
pub fn tray_image(app: &tauri::AppHandle) -> Option<tauri::image::Image<'static>> {
    #[cfg(windows)]
    let cream = win::dark_taskbar();
    #[cfg(not(windows))]
    let cream = cfg!(target_os = "linux");
    if !cream {
        if let Ok(image) = tauri::image::Image::from_bytes(include_bytes!("../icons/icon-ink.png")) {
            return Some(image);
        }
    }
    app.default_window_icon().map(|icon| icon.clone().to_owned())
}

/// Windows' light / dark setting changed: every window without an icon of its own, and the tray, change ink.
#[cfg(windows)]
pub fn follow_theme(app: &tauri::AppHandle) {
    let app = app.clone();
    win::on_theme_change(move || {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            use tauri::Manager;
            for (label, window) in handle.webview_windows() {
                if handle.try_state::<crate::app_links::AppWindows>().and_then(|s| s.icon_of(&label)).is_some() {
                    continue;
                }
                if let (Ok(hwnd), Ok(scale)) = (window.hwnd(), window.scale_factor()) {
                    win::apply(hwnd.0 as *mut std::ffi::c_void, scale);
                }
            }
            if let Some(tray) = handle.tray_by_id(crate::tray::ID) {
                let _ = tray.set_icon(tray_image(&handle));
            }
        });
    });
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("window-icon")
        .on_window_ready(|_window| {
            #[cfg(windows)]
            if let (Ok(hwnd), Ok(scale)) = (_window.hwnd(), _window.scale_factor()) {
                win::apply(hwnd.0 as *mut std::ffi::c_void, scale);
            }
        })
        .on_event(|_app, _event| {
            #[cfg(windows)]
            if let tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::ScaleFactorChanged { scale_factor, .. },
                ..
            } = _event
            {
                use tauri::Manager;
                if let Some(Ok(hwnd)) = _app.get_webview_window(label).map(|w| w.hwnd()) {
                    let hwnd = hwnd.0 as *mut std::ffi::c_void;
                    match _app.try_state::<crate::app_links::AppWindows>().and_then(|s| s.icon_of(label)) {
                        Some(icon) => win::apply_file(hwnd, *scale_factor, &icon),
                        None => win::apply(hwnd, *scale_factor),
                    }
                }
            }
        })
        .build()
}

#[cfg(all(test, windows))]
mod tests {
    use super::win::frame;

    #[test]
    fn the_ink_icon_has_the_exact_frame_a_window_asks_for() {
        let ico = include_bytes!("../icons/icon-ink.ico");
        for size in [16, 20, 24, 30, 32, 36, 48, 60] {
            let bits = frame(ico, size).unwrap();
            assert_eq!(i32::from_le_bytes(bits[4..8].try_into().unwrap()), size); // BITMAPINFOHEADER.biWidth
        }
        assert!(frame(ico, 200).is_some()); // larger than any: the largest
        assert!(frame(&ico[..3], 16).is_none());
    }
}
