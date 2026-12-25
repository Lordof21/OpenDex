// "From the phone" beside Windows' own "Open" window, in every program that uses it: a photo taken on the phone goes straight into
// the form or the letter it is for. This file notices that window, puts a small button of ours beside it (`/?pick=1`,
// frontend/src/pick/) and writes the path of what has arrived into its name box. Asking the phone and fetching the files is the
// backend's business.
//
// Windows only; elsewhere the commands say so. Programs that draw a file window of their own are not recognised and get no button.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

/// What the program is waiting for, as far as its window tells.
#[derive(Serialize)]
pub struct Wish {
    accept: &'static str,
    multiple: bool,
}

/// The page has found a phone that can be asked: the button may appear, if its file window is still in front.
#[tauri::command(async)]
pub fn file_dialog_show(app: AppHandle) {
    #[cfg(windows)]
    win::show(&app);
    #[cfg(not(windows))]
    let _ = app;
}

/// The button was pressed. From now on the answer belongs to this file window and no other. None: it is gone.
#[tauri::command(async)]
pub fn file_dialog_ask() -> Option<Wish> {
    #[cfg(windows)]
    return win::ask();
    #[cfg(not(windows))]
    None
}

/// Writes the files into the window that was asked for and presses its "Open". False: it is gone, and the files stay in Downloads.
#[tauri::command(async)]
pub fn file_dialog_fill(app: AppHandle, paths: Vec<String>) -> bool {
    let Ok(folder) = app.path().download_dir().map(|dir| dir.join("OpenDeX")) else { return false };
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    if paths.is_empty() || !paths.iter().all(|path| lies_in(path, &folder)) {
        return false;
    }
    #[cfg(windows)]
    return win::fill(&named(&paths));
    #[cfg(not(windows))]
    false
}

/// Not beside this file window; the next one has the button again.
#[tauri::command(async)]
pub fn file_dialog_hide(app: AppHandle) {
    #[cfg(windows)]
    win::dismiss(&app);
    #[cfg(not(windows))]
    let _ = app;
}

/// Is there such a button at all? None: not on this system.
#[tauri::command(async)]
pub fn file_dialog_enabled(app: AppHandle) -> Option<bool> {
    cfg!(windows).then(|| is_on(&app))
}

/// Answers with what holds afterwards.
#[tauri::command(async)]
pub fn set_file_dialog_enabled(app: AppHandle, on: bool) -> Option<bool> {
    if let Some(file) = choice(&app) {
        let kept = file.parent().map_or(Ok(()), std::fs::create_dir_all);
        if let Err(err) = kept.and_then(|()| std::fs::write(&file, serde_json::json!({ "on": on }).to_string())) {
            log::warn!("[file dialog] the choice was not stored: {err}");
        }
    }
    if on {
        watch(&app);
    } else {
        stop(&app);
    }
    file_dialog_enabled(app)
}

/// From the start of OpenDeX until it rests in the tray.
pub fn watch(app: &AppHandle) {
    #[cfg(windows)]
    if is_on(app) {
        win::watch(app);
    }
    #[cfg(not(windows))]
    let _ = app;
}

pub fn stop(app: &AppHandle) {
    #[cfg(windows)]
    win::stop(app);
    #[cfg(not(windows))]
    let _ = app;
}

fn choice(app: &AppHandle) -> Option<PathBuf> {
    app.path().home_dir().ok().map(|home| home.join(".opendex").join("pick_button.json"))
}

fn is_on(app: &AppHandle) -> bool {
    choice(app).and_then(|file| std::fs::read(file).ok()).is_none_or(|text| says_on(&text))
}

/// Only a clear "off" counts.
fn says_on(text: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(text).map_or(true, |choice| choice["on"] != serde_json::Value::Bool(false))
}

/// A page names the files, so it is looked at which ones: nothing but what has come from the phone goes into another program.
fn lies_in(file: &Path, folder: &Path) -> bool {
    match (file.canonicalize(), folder.canonicalize()) {
        (Ok(file), Ok(folder)) => file.is_file() && file.starts_with(folder),
        _ => false,
    }
}

/// As the name box wants it: one path as it is, several in quotation marks.
#[cfg(any(windows, test))]
fn named(paths: &[PathBuf]) -> String {
    match paths {
        [one] => one.display().to_string(),
        several => several.iter().map(|path| format!("\"{}\"", path.display())).collect::<Vec<_>>().join(" "),
    }
}

/// The chosen file type, such as "Custom Files (*.jpg;*.png)": does it name nothing but pictures?
#[cfg(any(windows, test))]
fn wants_images(kind: &str) -> bool {
    const PICTURES: [&str; 12] = ["jpg", "jpeg", "jfif", "png", "gif", "bmp", "webp", "avif", "heic", "heif", "tif", "tiff"];
    let mut endings = kind.split("*.").skip(1).map(|rest| rest.split(|c: char| !c.is_alphanumeric()).next().unwrap_or("")).peekable();
    endings.peek().is_some() && endings.all(|ending| PICTURES.contains(&ending.to_lowercase().as_str()))
}

/// Left, top, right, bottom in physical pixels.
#[cfg(any(windows, test))]
type Sides = (i32, i32, i32, i32);

/// Under the lower right corner of the file window. Where the screen ends there: inside, over the line with the name box, so that
/// neither the box nor the buttons are covered.
#[cfg(any(windows, test))]
fn place(dialog: Sides, box_top: i32, button: (i32, i32), screen: Sides, gap: i32) -> (i32, i32) {
    let (width, height) = button;
    let x = (dialog.2 - width).min(screen.2 - width).max(screen.0);
    let under = dialog.3 + gap;
    (x, if under + height <= screen.3 { under } else { box_top - gap - height })
}

#[cfg(windows)]
mod win {
    use std::cell::Cell;
    use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering::SeqCst};
    use std::sync::{mpsc, Mutex};
    use std::thread::JoinHandle;

    use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, RECT, WPARAM};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::Threading::{
        GetCurrentProcess, GetCurrentProcessId, GetCurrentThreadId, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationSelectionPattern, SetWinEventHook, TreeScope_Descendants, UIA_ClassNamePropertyId,
        UIA_SelectionPatternId, UnhookWinEvent, HWINEVENTHOOK,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowExW, GetClassNameW, GetDlgItem, GetForegroundWindow, GetMessageW, GetWindowLongPtrW, GetWindowRect,
        GetWindowThreadProcessId, IsWindow, IsWindowVisible, KillTimer, PeekMessageW, PostMessageW, PostThreadMessageW, SendMessageTimeoutW,
        SetTimer, SetWindowLongPtrW, SetWindowPos, ShowWindow, BM_CLICK, EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE, EVENT_SYSTEM_FOREGROUND,
        EVENT_SYSTEM_MOVESIZEEND, GWL_EXSTYLE, HWND_TOPMOST, MSG, OBJID_WINDOW, PM_NOREMOVE, SMTO_ABORTIFHUNG, SWP_NOACTIVATE,
        SWP_SHOWWINDOW, SW_HIDE, WINEVENT_OUTOFCONTEXT, WM_GETTEXT, WM_QUIT, WM_SETTEXT, WM_TIMER, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    use super::{place, Sides, Wish};

    const LABEL: &str = "pick";
    /// A file window came to the front: the page looks whether a phone can be asked, and then calls `file_dialog_show`.
    const EVENT: &str = "opendex://file-dialog";
    /// Logical pixels. The page is one row high, and three while its menu is open (PickApp.jsx).
    const WIDTH: f64 = 264.0;
    const ROW: f64 = 40.0;
    const ROWS: f64 = 3.0;
    const GAP: f64 = 8.0;
    /// The parts of the "Open" window, by the numbers they have had since Windows Vista. The "Save as" window has another name box.
    const OPEN: i32 = 1;
    const NAME_BOX: i32 = 1148;
    const KIND_BOX: i32 = 1136;
    /// A window comes to the front a moment before it has its parts.
    const LOOK_AGAIN_MS: u32 = 300;
    /// The page takes memory, so it does not wait for the next file window longer than this.
    const DROP_MS: u32 = 60_000;
    const PATIENCE_MS: u32 = 1_000;

    static APP: Mutex<Option<AppHandle>> = Mutex::new(None);
    static WATCHER: Mutex<Option<JoinHandle<()>>> = Mutex::new(None);
    static THREAD: AtomicU32 = AtomicU32::new(0);
    // Windows, as numbers; 0 is none.
    static DIALOG: AtomicIsize = AtomicIsize::new(0);
    static ASKED: AtomicIsize = AtomicIsize::new(0);
    static DISMISSED: AtomicIsize = AtomicIsize::new(0);

    thread_local! {
        /// For the end of the one file window: such events come by the thousand, so only its own thread is listened to.
        static END: Cell<Option<HWINEVENTHOOK>> = const { Cell::new(None) };
        static AGAIN: Cell<usize> = const { Cell::new(0) };
        static DROP: Cell<usize> = const { Cell::new(0) };
    }

    #[derive(PartialEq)]
    enum Look {
        FileWindow,
        PerhapsLater,
        Other,
    }

    fn hwnd(number: isize) -> HWND {
        HWND(number as *mut _)
    }

    fn app() -> Option<AppHandle> {
        APP.lock().unwrap().clone()
    }

    fn button(app: &AppHandle) -> Option<HWND> {
        app.get_webview_window(LABEL)?.hwnd().ok()
    }

    // --- the thread that watches ---

    pub fn watch(app: &AppHandle) {
        let mut watcher = WATCHER.lock().unwrap();
        if watcher.is_some() {
            return;
        }
        *APP.lock().unwrap() = Some(app.clone());
        let (ready, is_ready) = mpsc::channel();
        *watcher = Some(std::thread::spawn(move || run(ready)));
        let _ = is_ready.recv();
    }

    pub fn stop(app: &AppHandle) {
        let Some(watcher) = WATCHER.lock().unwrap().take() else { return };
        let _ = unsafe { PostThreadMessageW(THREAD.load(SeqCst), WM_QUIT, WPARAM(0), LPARAM(0)) };
        let _ = watcher.join();
        *APP.lock().unwrap() = None;
        for window in [&DIALOG, &ASKED, &DISMISSED] {
            window.store(0, SeqCst);
        }
        if let Some(window) = app.get_webview_window(LABEL) {
            let _ = window.destroy();
        }
    }

    fn run(ready: mpsc::Sender<()>) {
        let mut message = MSG::default();
        let hooks = unsafe {
            let _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE); // gives the thread the queue that `stop` writes to
            THREAD.store(GetCurrentThreadId(), SeqCst);
            [EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MOVESIZEEND]
                .map(|event| SetWinEventHook(event, event, None, Some(on_event), 0, 0, WINEVENT_OUTOFCONTEXT))
        };
        let _ = ready.send(());
        // The events arrive inside GetMessageW.
        while unsafe { GetMessageW(&mut message, None, 0, 0) }.0 > 0 {
            if message.message == WM_TIMER {
                on_timer(message.wParam.0);
            }
        }
        for hook in hooks.into_iter().chain(END.take()) {
            let _ = unsafe { UnhookWinEvent(hook) };
        }
    }

    unsafe extern "system" fn on_event(_: HWINEVENTHOOK, event: u32, window: HWND, object: i32, _: i32, _: u32, _: u32) {
        if object != OBJID_WINDOW.0 {
            return;
        }
        let Some(app) = app() else { return };
        let is_it = window.0 as isize == DIALOG.load(SeqCst);
        match event {
            EVENT_SYSTEM_FOREGROUND => in_front(&app, window),
            EVENT_SYSTEM_MOVESIZEEND if is_it && button(&app).is_some_and(|button| unsafe { IsWindowVisible(button) }.as_bool()) => show(&app),
            EVENT_OBJECT_DESTROY | EVENT_OBJECT_HIDE if is_it => gone(&app),
            _ => {}
        }
    }

    fn in_front(app: &AppHandle, window: HWND) {
        end_timer(&AGAIN);
        if window.0 as isize == DIALOG.load(SeqCst) {
            tell_page(app, false);
            return;
        }
        match look(app, window) {
            Look::FileWindow => take(app, window),
            Look::PerhapsLater => {
                conceal(app);
                AGAIN.set(unsafe { SetTimer(None, 0, LOOK_AGAIN_MS, None) });
            }
            Look::Other => conceal(app),
        }
    }

    fn on_timer(number: usize) {
        let Some(app) = app() else { return };
        if number == AGAIN.get() {
            end_timer(&AGAIN);
            let window = unsafe { GetForegroundWindow() };
            if look(&app, window) == Look::FileWindow {
                take(&app, window);
            }
        } else if number == DROP.get() && !is_waited_for() {
            end_timer(&DROP);
            if let Some(window) = app.get_webview_window(LABEL) {
                let _ = window.destroy();
            }
        }
    }

    /// The user is choosing on the phone, and looks at another window here meanwhile.
    fn is_waited_for() -> bool {
        let asked = ASKED.load(SeqCst);
        asked != 0 && unsafe { IsWindow(Some(hwnd(asked))) }.as_bool()
    }

    fn end_timer(timer: &'static std::thread::LocalKey<Cell<usize>>) {
        let number = timer.replace(0);
        if number != 0 {
            let _ = unsafe { KillTimer(None, number) };
        }
    }

    // --- the file window ---

    fn look(app: &AppHandle, window: HWND) -> Look {
        let mut name = [0u16; 16];
        let length = unsafe { GetClassNameW(window, &mut name) } as usize;
        let mut process = 0;
        unsafe { GetWindowThreadProcessId(window, Some(&mut process)) };
        if String::from_utf16_lossy(&name[..length]) != "#32770" || process == unsafe { GetCurrentProcessId() } {
            return Look::Other;
        }
        let has = |part| unsafe { GetDlgItem(Some(window), part) }.is_ok();
        let shows_files = unsafe { FindWindowExW(Some(window), None, w!("DUIViewWndClassName"), None) }.is_ok();
        if !(shows_files && has(NAME_BOX) && has(OPEN)) {
            return Look::PerhapsLater;
        }
        if is_out_of_reach(process) || !crate::remote::is_paired(app) {
            return Look::Other;
        }
        Look::FileWindow
    }

    /// Windows lets no ordinary program write into the window of one that runs as administrator.
    fn is_out_of_reach(process: u32) -> bool {
        let is_higher = |process: HANDLE| -> windows::core::Result<bool> {
            let mut token = HANDLE::default();
            let mut elevation = TOKEN_ELEVATION::default();
            let mut size = std::mem::size_of::<TOKEN_ELEVATION>() as u32;
            unsafe {
                OpenProcessToken(process, TOKEN_QUERY, &mut token)?;
                let read = GetTokenInformation(token, TokenElevation, Some((&raw mut elevation).cast()), size, &mut size);
                let _ = CloseHandle(token);
                read?;
            }
            Ok(elevation.TokenIsElevated != 0)
        };
        unsafe {
            if is_higher(GetCurrentProcess()).unwrap_or(false) {
                return false;
            }
            let Ok(other) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process) else { return true };
            let answer = is_higher(other).unwrap_or(true);
            let _ = CloseHandle(other);
            answer
        }
    }

    fn take(app: &AppHandle, window: HWND) {
        let number = window.0 as isize;
        if DISMISSED.load(SeqCst) == number {
            conceal(app);
            return;
        }
        DIALOG.store(number, SeqCst);
        let mut process = 0;
        let end = unsafe {
            let thread = GetWindowThreadProcessId(window, Some(&mut process));
            SetWinEventHook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE, None, Some(on_event), process, thread, WINEVENT_OUTOFCONTEXT)
        };
        if let Some(before) = END.replace(Some(end)) {
            let _ = unsafe { UnhookWinEvent(before) };
        }
        tell_page(app, true);
    }

    fn gone(app: &AppHandle) {
        let number = DIALOG.swap(0, SeqCst);
        let _ = ASKED.compare_exchange(number, 0, SeqCst, SeqCst);
        if let Some(hook) = END.take() {
            let _ = unsafe { UnhookWinEvent(hook) };
        }
        conceal(app);
    }

    // --- the button ---

    /// `is_new`: whatever the page still shows was about another file window.
    fn tell_page(app: &AppHandle, is_new: bool) {
        end_timer(&DROP);
        if let Some(window) = app.get_webview_window(LABEL) {
            let _ = window.emit_to(LABEL, EVENT, is_new);
            return;
        }
        // The page asks by itself once it has loaded.
        let made = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?pick=1".into()))
            .title("OpenDeX")
            .inner_size(WIDTH, ROW)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(true)
            .focused(false)
            .visible(false)
            .build();
        match made.and_then(|window| window.hwnd()) {
            // A press on it must not take the keyboard from the file window.
            Ok(button) => unsafe {
                let quiet = (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize;
                SetWindowLongPtrW(button, GWL_EXSTYLE, GetWindowLongPtrW(button, GWL_EXSTYLE) | quiet);
            },
            Err(err) => log::warn!("[file dialog] no button: {err}"),
        }
    }

    /// Beside its file window, if that is in front.
    pub fn show(app: &AppHandle) {
        let dialog = hwnd(DIALOG.load(SeqCst));
        if dialog.0.is_null() || unsafe { GetForegroundWindow() } != dialog {
            return;
        }
        let (Some(button), Some((frame, box_top, screen, scale))) = (button(app), surroundings(dialog)) else { return };
        let long = |logical: f64| (logical * scale).round() as i32;
        // There is room for the menu too, which opens downwards.
        let (x, y) = place(frame, box_top, (long(WIDTH), long(ROW * ROWS)), screen, long(GAP));
        let shown = unsafe { SetWindowPos(button, Some(HWND_TOPMOST), x, y, long(WIDTH), long(ROW), SWP_NOACTIVATE | SWP_SHOWWINDOW) };
        if let Err(err) = shown {
            log::warn!("[file dialog] the button does not show: {err}");
        }
    }

    /// The visible frame, where the name box begins, the usable screen, and the scale there.
    fn surroundings(dialog: HWND) -> Option<(Sides, i32, Sides, f64)> {
        let sides = |rect: RECT| (rect.left, rect.top, rect.right, rect.bottom);
        let (mut frame, mut names) = (RECT::default(), RECT::default());
        let mut screen = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        let (mut across, mut down) = (0, 0);
        unsafe {
            let size = std::mem::size_of::<RECT>() as u32;
            DwmGetWindowAttribute(dialog, DWMWA_EXTENDED_FRAME_BOUNDS, (&raw mut frame).cast(), size).ok()?;
            GetWindowRect(GetDlgItem(Some(dialog), NAME_BOX).ok()?, &mut names).ok()?;
            let monitor = MonitorFromWindow(dialog, MONITOR_DEFAULTTONEAREST);
            GetMonitorInfoW(monitor, &mut screen).ok().ok()?;
            GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut across, &mut down).ok()?;
        }
        Some((sides(frame), names.top, sides(screen.rcWork), f64::from(across) / 96.0))
    }

    /// Only on the watching thread, because of the timer.
    fn conceal(app: &AppHandle) {
        let Some(button) = button(app) else { return };
        let _ = unsafe { ShowWindow(button, SW_HIDE) };
        if DROP.get() == 0 {
            DROP.set(unsafe { SetTimer(None, 0, DROP_MS, None) });
        }
    }

    pub fn dismiss(app: &AppHandle) {
        DISMISSED.store(DIALOG.swap(0, SeqCst), SeqCst);
        if let Some(button) = button(app) {
            let _ = unsafe { ShowWindow(button, SW_HIDE) };
        }
    }

    // --- question and answer ---

    pub fn ask() -> Option<Wish> {
        let number = DIALOG.load(SeqCst);
        let dialog = hwnd(number);
        if number == 0 || !unsafe { IsWindow(Some(dialog)) }.as_bool() {
            return None;
        }
        ASKED.store(number, SeqCst);
        let kind = unsafe { GetDlgItem(Some(dialog), KIND_BOX) }.map(text_of).unwrap_or_default();
        Some(Wish { accept: if super::wants_images(&kind) { "image" } else { "any" }, multiple: takes_several(dialog).unwrap_or(false) })
    }

    fn text_of(control: HWND) -> String {
        let mut text = [0u16; 512];
        let mut length = 0;
        unsafe {
            let into = LPARAM(text.as_mut_ptr() as isize);
            SendMessageTimeoutW(control, WM_GETTEXT, WPARAM(text.len()), into, SMTO_ABORTIFHUNG, PATIENCE_MS, Some(&mut length));
        }
        String::from_utf16_lossy(&text[..length.min(text.len())])
    }

    /// The window has no word for it, but its list of files tells every screen reader.
    fn takes_several(dialog: HWND) -> windows::core::Result<bool> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED); // already done on some of the threads that run commands
            let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let is_list = automation.CreatePropertyCondition(UIA_ClassNamePropertyId, &VARIANT::from("UIItemsView"))?;
            let list = automation.ElementFromHandle(dialog)?.FindFirst(TreeScope_Descendants, &is_list)?;
            let selection: IUIAutomationSelectionPattern = list.GetCurrentPatternAs(UIA_SelectionPatternId)?;
            Ok(selection.CurrentCanSelectMultiple()?.as_bool())
        }
    }

    pub fn fill(names: &str) -> bool {
        let Some(app) = app() else { return false };
        let dialog = hwnd(ASKED.swap(0, SeqCst));
        // A number may be given to another window once its own is closed, so it is looked at again.
        if dialog.0.is_null() || look(&app, dialog) != Look::FileWindow {
            return false;
        }
        let (Some(names_box), Ok(open)) = (name_box(dialog), unsafe { GetDlgItem(Some(dialog), OPEN) }) else { return false };
        let text: Vec<u16> = names.encode_utf16().chain([0]).collect();
        let mut written = 0;
        unsafe {
            let from = LPARAM(PCWSTR(text.as_ptr()).0 as isize);
            SendMessageTimeoutW(names_box, WM_SETTEXT, WPARAM(0), from, SMTO_ABORTIFHUNG, PATIENCE_MS, Some(&mut written));
            written == 1 && PostMessageW(Some(open), BM_CLICK, WPARAM(0), LPARAM(0)).is_ok()
        }
    }

    fn name_box(dialog: HWND) -> Option<HWND> {
        unsafe {
            let outer = GetDlgItem(Some(dialog), NAME_BOX).ok()?;
            let inner = FindWindowExW(Some(outer), None, w!("ComboBox"), None).ok()?;
            FindWindowExW(Some(inner), None, w!("Edit"), None).ok()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Sides = (0, 0, 1920, 1040);
    const BUTTON: (i32, i32) = (264, 120);

    #[test]
    fn it_stands_under_the_corner() {
        assert_eq!(place((300, 200, 1100, 800), 720, BUTTON, SCREEN, 8), (836, 808));
    }

    #[test]
    fn where_the_screen_ends_it_stands_over_the_name_box() {
        assert_eq!(place((300, 200, 1100, 1000), 920, BUTTON, SCREEN, 8), (836, 792));
        assert_eq!(place((0, 0, 1920, 1040), 960, BUTTON, SCREEN, 8), (1656, 832), "a maximized one");
    }

    #[test]
    fn it_never_leaves_the_screen_at_the_sides() {
        assert_eq!(place((1500, 200, 2300, 800), 720, BUTTON, SCREEN, 8).0, 1656);
        assert_eq!(place((-700, 200, 100, 800), 720, BUTTON, SCREEN, 8).0, 0);
        assert_eq!(place((-1800, 200, -1000, 800), 720, BUTTON, (-1920, 0, 0, 1040), 8), (-1264, 808), "the screen on the left");
    }

    #[test]
    fn the_name_box_gets_one_path_or_several_in_quotation_marks() {
        let paths = [PathBuf::from("a b.jpg"), PathBuf::from("ş.png")];
        assert_eq!(named(&paths[..1]), "a b.jpg");
        assert_eq!(named(&paths), "\"a b.jpg\" \"ş.png\"");
    }

    #[test]
    fn pictures_only_when_the_window_asks_for_nothing_else() {
        assert!(wants_images("Custom Files (*.jpg;*.JPEG; *.png)"));
        assert!(wants_images("Resimler (*.heic)"));
        assert!(!wants_images("Özel dosyalar (*.png;*.pdf)"));
        assert!(!wants_images("Media (*.jpg;*.mp4)"), "the gallery shows videos too then");
        assert!(!wants_images("All Files (*.*)"));
        assert!(!wants_images("Resim dosyaları"), "a type without its endings says too little");
        assert!(!wants_images(""));
    }

    #[test]
    fn only_what_came_from_the_phone_is_handed_on() {
        let root = std::env::temp_dir().join(format!("opendex-pick-{}", std::process::id()));
        let folder = root.join("OpenDeX");
        std::fs::create_dir_all(folder.join("inner")).unwrap();
        std::fs::write(folder.join("a.jpg"), "a").unwrap();
        std::fs::write(root.join("secret.txt"), "b").unwrap();
        assert!(lies_in(&folder.join("a.jpg"), &folder));
        assert!(!lies_in(&folder.join("..").join("secret.txt"), &folder));
        assert!(!lies_in(&folder.join("inner"), &folder), "a folder");
        assert!(!lies_in(&folder.join("missing.jpg"), &folder));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_a_clear_no_switches_it_off() {
        assert!(!says_on(b"{\"on\":false}"));
        assert!([&b"{\"on\":true}"[..], b"{}", b"nonsense"].iter().all(|text| says_on(text)));
    }
}
