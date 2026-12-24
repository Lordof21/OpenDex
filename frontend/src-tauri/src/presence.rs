// Is anybody at the PC? Windows tells the (maybe hidden) main window when the session is locked or the machine sleeps, and the
// panic key hides OpenDeX at once. The shell only watches and hides; the page decides what pauses (frontend/src/presence/).

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod mac;

const MAIN: &str = "main";
const PRESENCE_EVENT: &str = "opendex://presence";

#[derive(Default)]
struct State {
    locked: bool,
    asleep: bool,
    panic: bool,
    /// The windows the panic key hid: they come back, nothing else does.
    hidden: Vec<String>,
}

#[derive(Default)]
pub struct Presence(Mutex<State>);

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Report {
    /// The session is locked or the machine is going to sleep.
    pub away: bool,
    pub panic: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Change {
    Locked(bool),
    Asleep(bool),
}

impl State {
    fn report(&self) -> Report {
        Report { away: self.locked || self.asleep, panic: self.panic }
    }

    /// The new report when it differs from the one before.
    fn apply(&mut self, change: Change) -> Option<Report> {
        let before = self.report();
        match change {
            Change::Locked(on) => self.locked = on,
            Change::Asleep(on) => self.asleep = on,
        }
        (self.report() != before).then(|| self.report())
    }
}

fn tell(app: &AppHandle, report: Report) {
    // Here and not in the page: a locked PC or the panic key must take the phone's messages off Windows at once.
    crate::win_toasts::hush(report.away || report.panic);
    let _ = app.emit_to(MAIN, PRESENCE_EVENT, report);
}

fn change(app: &AppHandle, change: Change) {
    let report = app.state::<Presence>().0.lock().unwrap().apply(change);
    if let Some(report) = report {
        tell(app, report);
    }
}

/// The panic key: everything of OpenDeX leaves the screen; pressed again, exactly that comes back.
pub fn toggle_panic(app: &AppHandle) {
    if !end_panic(app) {
        let visible: Vec<String> = app
            .webview_windows()
            .into_iter()
            .filter(|(_, w)| w.is_visible().unwrap_or(false))
            .map(|(label, _)| label)
            .collect();
        crate::flyout::hide(app);
        for label in &visible {
            if let Some(window) = app.get_webview_window(label) {
                let _ = window.hide();
            }
        }
        let report = {
            let presence = app.state::<Presence>();
            let mut state = presence.0.lock().unwrap();
            state.panic = true;
            state.hidden = visible.into_iter().filter(|l| l != crate::flyout::LABEL).collect();
            state.report()
        };
        tell(app, report);
    }
}

/// Ends privacy mode if it is on (also when the user opens OpenDeX another way). True when it was on.
pub fn end_panic(app: &AppHandle) -> bool {
    let (hidden, report) = {
        let presence = app.state::<Presence>();
        let mut state = presence.0.lock().unwrap();
        if !state.panic {
            return false;
        }
        state.panic = false;
        (std::mem::take(&mut state.hidden), state.report())
    };
    for label in hidden {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.show();
        }
    }
    tell(app, report);
    true
}

#[cfg(not(windows))]
fn keys_of(combo: &str) -> Option<&'static crate::hotkeys::Keys> {
    use crate::hotkeys::Keys;
    const H: Keys = Keys { accelerator: "Ctrl+Alt+Shift+H", trigger: "CTRL+ALT+SHIFT+h", description: "Hide OpenDeX at once" };
    const F12: Keys = Keys { accelerator: "Ctrl+Shift+F12", trigger: "CTRL+SHIFT+F12", description: "Hide OpenDeX at once" };
    const O: Keys = Keys { accelerator: "Ctrl+Alt+Shift+O", trigger: "CTRL+ALT+SHIFT+o", description: "Show or hide OpenDeX" };
    const F11: Keys = Keys { accelerator: "Ctrl+Shift+F11", trigger: "CTRL+SHIFT+F11", description: "Show or hide OpenDeX" };
    match combo {
        "ctrl_alt_shift_h" => Some(&H),
        "ctrl_shift_f12" => Some(&F12),
        "ctrl_alt_shift_o" => Some(&O),
        "ctrl_shift_f11" => Some(&F11),
        _ => None,
    }
}

/// (modifiers, virtual key) of a hotkey setting; None for "off" or anything else.
#[cfg(any(windows, test))]
fn hotkey_of(combo: &str) -> Option<(u32, u32)> {
    const ALT: u32 = 0x1;
    const CONTROL: u32 = 0x2;
    const SHIFT: u32 = 0x4;
    const NOREPEAT: u32 = 0x4000;
    match combo {
        "ctrl_alt_shift_h" => Some((CONTROL | ALT | SHIFT | NOREPEAT, b'H' as u32)),
        "ctrl_shift_f12" => Some((CONTROL | SHIFT | NOREPEAT, 0x7B)),
        "ctrl_alt_shift_o" => Some((CONTROL | ALT | SHIFT | NOREPEAT, b'O' as u32)),
        "ctrl_shift_f11" => Some((CONTROL | SHIFT | NOREPEAT, 0x7A)),
        _ => None,
    }
}

/// A system-wide shortcut the user chose: where it is registered and what it does.
#[derive(Clone, Copy)]
pub struct Slot {
    id: i32,
    #[cfg_attr(windows, allow(dead_code))]
    name: &'static str,
    action: fn(&AppHandle),
}
const PANIC: Slot = Slot { id: 0x0D37, name: "panic", action: toggle_panic };
/// Brings OpenDeX in front, or puts it away. (While OpenDeX waits in the tray, standby.rs holds a shortcut of its own.)
const SHOW: Slot = Slot { id: 0x0D39, name: "show", action: crate::desktop::toggle };
const SLOTS: [Slot; 2] = [PANIC, SHOW];

/// Registers the chosen keys (or none) for `slot`. False when another program holds them.
fn hold(app: &AppHandle, slot: Slot, combo: &str) -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS};
        let Some(hwnd) = win::main_window(app) else {
            return false;
        };
        unsafe {
            let _ = UnregisterHotKey(Some(hwnd), slot.id); // fails harmlessly when it was not held
            match hotkey_of(combo) {
                Some((modifiers, key)) => RegisterHotKey(Some(hwnd), slot.id, HOT_KEY_MODIFIERS(modifiers), key).is_ok(),
                None => true,
            }
        }
    }
    #[cfg(not(windows))]
    crate::hotkeys::set(app, slot.name, keys_of(combo), slot.action)
}

#[tauri::command]
pub fn set_panic_hotkey(app: AppHandle, combo: String) -> bool {
    hold(&app, PANIC, &combo)
}

#[tauri::command]
pub fn set_show_hotkey(app: AppHandle, combo: String) -> bool {
    hold(&app, SHOW, &combo)
}

/// The main window is going away (standby): its hotkeys go with it and privacy mode is over.
pub fn reset(app: &AppHandle) {
    end_panic(app);
    for slot in SLOTS {
        hold(app, slot, "off");
    }
    let presence = app.state::<Presence>();
    *presence.0.lock().unwrap() = State::default();
}

/// Starts watching, once the main window exists.
pub fn watch(app: &AppHandle) {
    #[cfg(windows)]
    win::watch(app);
    #[cfg(target_os = "macos")]
    mac::watch(app);
    #[cfg(target_os = "linux")]
    linux::watch(app);
}

#[cfg(windows)]
mod win {
    use tauri::{AppHandle, Manager};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::RemoteDesktop::{WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, PBT_APMSUSPEND, WM_HOTKEY, WM_POWERBROADCAST, WM_WTSSESSION_CHANGE,
        WTS_SESSION_LOCK, WTS_SESSION_UNLOCK,
    };

    use super::{change, Change};

    const SUBCLASS_ID: usize = 0x0D37;

    pub fn main_window(app: &AppHandle) -> Option<HWND> {
        let hwnd = app.get_webview_window(super::MAIN)?.hwnd().ok()?;
        Some(HWND(hwnd.0 as *mut std::ffi::c_void))
    }

    pub fn watch(app: &AppHandle) {
        let Some(hwnd) = main_window(app) else {
            return;
        };
        // Lives as long as the process: the window it belongs to is the one that ends the app.
        let handle = Box::into_raw(Box::new(app.clone()));
        unsafe {
            if !SetWindowSubclass(hwnd, Some(proc), SUBCLASS_ID, handle as usize).as_bool() {
                log::warn!("[presence] could not watch the main window");
                return;
            }
            if let Err(err) = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) {
                log::warn!("[presence] no lock notifications: {err}");
            }
        }
    }

    unsafe extern "system" fn proc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, data: usize) -> LRESULT {
        let app = &*(data as *const AppHandle);
        let code = wparam.0 as u32;
        match message {
            WM_WTSSESSION_CHANGE if code == WTS_SESSION_LOCK => change(app, Change::Locked(true)),
            WM_WTSSESSION_CHANGE if code == WTS_SESSION_UNLOCK => change(app, Change::Locked(false)),
            WM_POWERBROADCAST if code == PBT_APMSUSPEND => change(app, Change::Asleep(true)),
            WM_POWERBROADCAST if code == PBT_APMRESUMEAUTOMATIC || code == PBT_APMRESUMESUSPEND => {
                change(app, Change::Asleep(false))
            }
            WM_HOTKEY => {
                if let Some(slot) = super::SLOTS.iter().find(|slot| slot.id as usize == wparam.0) {
                    (slot.action)(app);
                }
            }
            _ => {}
        }
        DefSubclassProc(hwnd, message, wparam, lparam)
    }
}

#[cfg(test)]
mod tests {
    use super::{hotkey_of, Change, Report, State};

    #[test]
    fn reports_only_what_changed() {
        let mut state = State::default();
        assert_eq!(state.apply(Change::Locked(true)), Some(Report { away: true, panic: false }));
        assert_eq!(state.apply(Change::Asleep(true)), None);              // already away
        assert_eq!(state.apply(Change::Asleep(false)), None);             // woke to a locked screen
        assert_eq!(state.apply(Change::Locked(false)), Some(Report { away: false, panic: false }));
    }

    #[test]
    fn knows_its_keys_and_off() {
        assert_eq!(hotkey_of("ctrl_alt_shift_o"), Some((0x4007, 0x4F)));
        assert_eq!(hotkey_of("ctrl_shift_f11"), Some((0x4006, 0x7A)));
        assert_eq!(hotkey_of("ctrl_alt_shift_h"), Some((0x4007, 0x48)));
        assert_eq!(hotkey_of("ctrl_shift_f12"), Some((0x4006, 0x7B)));
        assert_eq!(hotkey_of("off"), None);
        assert_eq!(hotkey_of("win_l"), None);
    }
}
