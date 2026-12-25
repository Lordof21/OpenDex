// The phone's notifications as Windows notifications. The page decides WHAT is shown (frontend/src/winToasts/); this file puts it
// on screen under the phone app's own identity, takes it away again, and reports the three things only Windows knows: the user
// clicked it, pressed one of its buttons, or removed it from the notification center.
//
// "Removed" deletes the notification on the phone too, so it is never guessed: see Tracker::judge.
//
// Every WinRT object lives on one worker thread; commands, click handlers and the lock / panic hook only send it messages.

use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, Manager};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "linux")]
use linux as system;
#[cfg(target_os = "macos")]
use mac as system;
#[cfg(windows)]
use win as system;

/// Told to the main window: `{ id, action, text? }`, action = "open" | "dismissed" | a button's id. `text`: what the user wrote,
/// only with the button of the text field.
const EVENT: &str = "opendex://toast";
#[cfg(windows)]
const GROUP: &str = "opendex";
const COPY: &str = "copy";
const OPEN: &str = "open";

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Normal,
    Call,
    Alarm,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Button {
    id: String,
    label: String,
}

/// A text field with the button that sends it; Windows only.
#[derive(Deserialize, Clone, Debug)]
pub struct Reply {
    id: String,
    placeholder: String,
    label: String,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Progress {
    value: f64,
    #[serde(default)]
    indeterminate: bool,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Spec {
    id: String,
    package: String,
    app_name: String,
    title: String,
    body: String,
    #[serde(default)]
    kind: Kind,
    #[serde(default)]
    silent: bool,
    /// False: straight into the notification center, no banner.
    #[serde(default)]
    popup: bool,
    /// Removing it from the notification center removes it on the phone.
    #[serde(default)]
    dismissible: bool,
    #[serde(default)]
    buttons: Vec<Button>,
    #[serde(default)]
    reply: Option<Reply>,
    /// Extra choices in the notification's own "..." menu (and its right-click menu), not under the text: "open the page on this PC".
    /// Windows adds them to its two fixed entries; they never take a button's place.
    #[serde(default)]
    context_actions: Vec<Button>,
    /// The one-time code behind the "copy" button.
    #[serde(default)]
    copy: Option<String>,
    #[serde(default)]
    progress: Option<Progress>,
    /// OpenDeX windows that already show this: with one of them in front there is no banner and no sound.
    #[serde(default)]
    quiet_if_focused: Vec<String>,
    /// ISO 8601: the time printed on the notification when it is not "now".
    #[serde(default)]
    display_timestamp: Option<String>,
}

fn valid_timestamp(text: &str) -> bool {
    (20..=30).contains(&text.len()) && text.ends_with('Z') && text.bytes().all(|b| b.is_ascii_digit() || b"-:.TZ".contains(&b))
}

/// A notification's id is also its Windows tag, which is limited to 64 characters.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn valid_code(code: &str) -> bool {
    (4..=12).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_digit())
}

/// One Windows identity per phone app (the same one its shortcuts and windows carry), so Windows groups and mutes by app.
fn aumid_of(package: &str) -> String {
    if crate::app_links::is_package(package) {
        crate::app_links::app_id(package)
    } else {
        "OpenDeX.App.android".to_string() // "android" itself
    }
}

/// Text from a phone notification as XML: escaped, without the characters XML 1.0 cannot hold, cut to `max` characters.
fn xml_text(text: &str, max: usize) -> String {
    let mut out = String::new();
    for c in text
        .chars()
        .filter(|&c| matches!(c, '\t' | '\n' | '\u{20}'..='\u{D7FF}' | '\u{E000}'..='\u{FFFD}' | '\u{10000}'..))
        .take(max)
    {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c => out.push(c),
        }
    }
    out
}

/// The toast document Windows renders.
pub fn xml_for(spec: &Spec) -> String {
    let scenario = match spec.kind {
        Kind::Normal => "",
        Kind::Call => r#" scenario="incomingCall""#,
        Kind::Alarm => r#" scenario="reminder""#,
    };
    let time = match spec.display_timestamp.as_deref().filter(|t| valid_timestamp(t)) {
        Some(time) => format!(r#" displayTimestamp="{time}""#),
        None => String::new(),
    };
    let mut out = format!(r#"<toast launch="{OPEN}"{scenario}{time}><visual><binding template="ToastGeneric">"#);
    out.push_str(&format!(r#"<text hint-maxLines="1">{}</text>"#, xml_text(&spec.title, 200)));
    if !spec.body.is_empty() {
        out.push_str(&format!("<text>{}</text>", xml_text(&spec.body, 400)));
    }
    if let Some(progress) = &spec.progress {
        let value = if progress.indeterminate || !progress.value.is_finite() {
            "indeterminate".to_string()
        } else {
            format!("{:.2}", progress.value.clamp(0.0, 1.0))
        };
        out.push_str(&format!(r#"<progress value="{value}" status=""/>"#));
    }
    out.push_str("</binding></visual>");
    if spec.silent || !spec.popup {
        out.push_str(r#"<audio silent="true"/>"#);
    } else if spec.kind == Kind::Call {
        out.push_str(r#"<audio src="ms-winsoundevent:Notification.Looping.Call" loop="true"/>"#);
    }
    // Windows takes five of them, the one that sends the text included, and drops the whole document over a sixth.
    let reply = spec.reply.as_ref().filter(|r| spec.kind == Kind::Normal && valid_id(&r.id));
    let most = if reply.is_some() { 4 } else { 5 };
    let buttons: Vec<&Button> = spec.buttons.iter().filter(|b| valid_id(&b.id)).take(most).collect();
    let menu: Vec<&Button> = spec.context_actions.iter().filter(|b| valid_id(&b.id)).take(3.min(most - buttons.len())).collect();
    // Windows shows a reminder as an ordinary banner unless it has a button.
    let alarm_needs_one = spec.kind == Kind::Alarm && buttons.is_empty();
    if reply.is_some() || !buttons.is_empty() || !menu.is_empty() || alarm_needs_one {
        out.push_str("<actions>");
        if let Some(reply) = reply {
            // Fields stand before all buttons, or Windows shows none of them.
            out.push_str(&format!(
                r#"<input id="{0}" type="text" placeHolderContent="{1}"/><action content="{2}" arguments="{0}" activationType="foreground" hint-inputId="{0}"/>"#,
                reply.id,
                xml_text(&reply.placeholder, 60),
                xml_text(&reply.label, 60)
            ));
        }
        for button in buttons {
            out.push_str(&format!(
                r#"<action content="{}" arguments="{}" activationType="foreground"/>"#,
                xml_text(&button.label, 60),
                button.id
            ));
        }
        if alarm_needs_one {
            out.push_str(r#"<action content="" arguments="dismiss" activationType="system"/>"#);
        }
        // `foreground`, like every button here: `system` is only valid for "dismiss"/"snooze" and makes Windows drop the list.
        for item in menu {
            out.push_str(&format!(
                r#"<action content="{}" arguments="{}" placement="contextMenu" activationType="foreground"/>"#,
                xml_text(&item.label, 60),
                item.id
            ));
        }
        out.push_str("</actions>");
    }
    out.push_str("</toast>");
    out
}

// ------------------------------------------------------------------------------------------------ what is on Windows now

/// Windows keeps 20 notifications per app and silently drops the oldest beyond that.
const NEAR_THE_CAP: usize = 18;
/// How long a notification must stay gone before it counts as removed. A click removes it too, and its event needs a moment.
const GONE_FOR_MS: u64 = 1_500;
/// One that never appeared in the notification center in this time never will (Windows dropped it).
const NEVER_LANDED_MS: u64 = 15_000;
/// Windows expires notifications after three days on its own.
const TOO_OLD_MS: u64 = 48 * 3600 * 1000;

#[derive(Debug)]
struct Tracked {
    aumid: String,
    generation: u64,
    dismissible: bool,
    copy: Option<String>,
    shown_at: u64,
    /// We have read it back from the notification center at least once.
    seen: bool,
    missing_since: Option<u64>,
}

#[derive(Default)]
struct Tracker {
    map: HashMap<String, Tracked>,
    generation: u64,
}

impl Tracker {
    fn put(&mut self, id: &str, aumid: String, dismissible: bool, copy: Option<String>, now: u64) -> u64 {
        self.generation += 1;
        let tracked = Tracked { aumid, generation: self.generation, dismissible, copy, shown_at: now, seen: false, missing_since: None };
        self.map.insert(id.to_string(), tracked);
        self.generation
    }

    /// `generation` still names what is on screen: a click on a card that was replaced or taken away is stale.
    fn take_current(&mut self, id: &str, generation: u64) -> Option<Tracked> {
        if self.map.get(id)?.generation != generation {
            return None;
        }
        self.map.remove(id)
    }

    #[cfg(not(target_os = "linux"))]
    fn aumids(&self) -> HashSet<String> {
        self.map.values().map(|t| t.aumid.clone()).collect()
    }

    /// Compares what we put up with what the notification center holds (`present`: aumid → the tags there; an aumid that is
    /// absent from the map could not be read, or has notifications switched off) and returns the ids the USER removed.
    ///
    /// A card is removed by the user only if all of this is true: we saw it in the notification center before, it is gone now,
    /// it stayed gone for GONE_FOR_MS, and nothing else explains it (Windows' per-app cap, expiry, notifications switched
    /// off). Anything less and the answer is "don't know": a missed removal leaves a notification on the phone, a wrong one
    /// deletes it.
    fn judge(&mut self, present: &HashMap<String, HashSet<String>>, now: u64) -> Vec<String> {
        let mut removed = Vec::new();
        self.map.retain(|id, t| {
            let Some(tags) = present.get(&t.aumid) else {
                t.seen = false; // whatever it looks like when we can read again is no evidence
                t.missing_since = None;
                return now.saturating_sub(t.shown_at) < TOO_OLD_MS;
            };
            if tags.contains(id) {
                t.seen = true;
                t.missing_since = None;
                return true;
            }
            if !t.seen {
                return now.saturating_sub(t.shown_at) < NEVER_LANDED_MS;
            }
            if tags.len() >= NEAR_THE_CAP || now.saturating_sub(t.shown_at) >= TOO_OLD_MS {
                return false;
            }
            let since = *t.missing_since.get_or_insert(now);
            if now.saturating_sub(since) < GONE_FOR_MS {
                return true;
            }
            if t.dismissible {
                removed.push(id.clone());
            }
            false
        });
        removed.sort();
        removed
    }
}

// ------------------------------------------------------------------------------------------------ the worker

enum Msg {
    Show(Box<Spec>, Sender<Result<bool, String>>),
    Remove(String),
    Clear(Sender<()>),
    /// Locked, asleep or panic (true) / back (false).
    Hush(bool),
    #[cfg(not(target_os = "linux"))]
    Activated {
        id: String,
        generation: u64,
        argument: String,
        #[cfg(windows)]
        text: Option<String>,
    },
    /// The Linux server's answers name its own number for the card.
    #[cfg(target_os = "linux")]
    Pressed { server_id: u32, key: String },
    #[cfg(target_os = "linux")]
    Closed { server_id: u32, reason: u32 },
}

static WORKER: OnceLock<Mutex<Sender<Msg>>> = OnceLock::new();

fn send(message: Msg) -> bool {
    WORKER.get().is_some_and(|tx| tx.lock().unwrap().send(message).is_ok())
}

/// Once, at start.
pub fn init(app: &AppHandle) {
    let (tx, rx) = channel();
    if WORKER.set(Mutex::new(tx.clone())).is_err() {
        return;
    }
    #[cfg(target_os = "macos")]
    mac::attach();
    let app = app.clone();
    std::thread::spawn(move || system::run(app, tx, rx));
}

/// The session was locked, the PC went to sleep or the panic key was pressed (true): nothing is shown and what is up goes.
pub fn hush(on: bool) {
    send(Msg::Hush(on));
}

/// Takes every notification of ours off Windows and waits a moment for it: OpenDeX is about to stop listening for their clicks.
pub fn clear_now() {
    let (done, wait) = channel();
    if send(Msg::Clear(done)) {
        let _ = wait.recv_timeout(Duration::from_millis(1500));
    }
}

fn in_front(app: &AppHandle, labels: &[String]) -> bool {
    labels.iter().any(|label| {
        app.get_webview_window(label)
            .is_some_and(|w| w.is_focused().unwrap_or(false) && w.is_visible().unwrap_or(false))
    })
}

/// Shows (or replaces) the Windows notification of one phone notification. False: not now (locked, panic key).
#[tauri::command(async)]
pub fn win_toast_show(app: AppHandle, mut spec: Spec) -> Result<bool, String> {
    if !valid_id(&spec.id) {
        return Err("invalid id".into());
    }
    spec.copy = spec.copy.filter(|code| valid_code(code));
    if spec.kind == Kind::Normal && in_front(&app, &spec.quiet_if_focused) {
        spec.popup = false;
    }
    let (reply, answer) = channel();
    if !send(Msg::Show(Box::new(spec), reply)) {
        return Err("notifications are not running".into());
    }
    answer.recv_timeout(Duration::from_secs(5)).map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn win_toast_remove(id: String) {
    if valid_id(&id) {
        send(Msg::Remove(id));
    }
}

#[tauri::command(async)]
pub fn win_toast_clear() {
    clear_now();
}

/// False when the user has the system's notifications switched off altogether. `async`: macOS and Linux are asked and answer later.
#[tauri::command(async)]
pub fn win_toasts_enabled() -> bool {
    system::enabled_globally()
}

#[tauri::command]
pub fn win_toasts_open_settings() {
    system::open_settings();
}

#[cfg(windows)]
mod win {
    use std::collections::{HashMap, HashSet};
    use std::path::PathBuf;
    use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
    use std::time::{Duration, Instant};

    use tauri::{AppHandle, Emitter, Manager};
    use windows::core::{w, IInspectable, Interface, Result as WinResult, HSTRING, PCWSTR};
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::Foundation::{IPropertyValue, TypedEventHandler};
    use windows::UI::Notifications::{ToastActivatedEventArgs, ToastNotification, ToastNotificationManager, ToastNotifier};
    use windows::Win32::Foundation::{HANDLE, HWND};
    use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData};
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Registry::{RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_DWORD};
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    use super::{aumid_of, xml_for, Msg, Spec, Tracker, COPY, EVENT, GROUP, OPEN};

    /// How often the notification center is read while something of ours is in it.
    const POLL: Duration = Duration::from_millis(700);
    /// The identities we have used, kept on disk: a run that was killed leaves its notifications behind and the next one clears them.
    const USED_FILE: &str = "toast-apps.json";
    /// As much as the phone app takes.
    const LONGEST_REPLY: usize = 4000;

    struct Worker {
        app: AppHandle,
        tx: Sender<Msg>,
        tracker: Tracker,
        /// The objects on screen: their click handlers live as long as they do.
        live: HashMap<String, ToastNotification>,
        used: HashSet<String>,
        registered: HashMap<String, String>,
        hushed: bool,
        clock: Instant,
    }

    pub fn run(app: AppHandle, tx: Sender<Msg>, rx: Receiver<Msg>) {
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let mut worker = Worker {
            app,
            tx,
            tracker: Tracker::default(),
            live: HashMap::new(),
            used: HashSet::new(),
            registered: HashMap::new(),
            hushed: false,
            clock: Instant::now(),
        };
        worker.used = worker.load_used();
        worker.clear(); // what a previous run left behind
        let mut next_poll = Instant::now() + POLL;
        loop {
            let message = if worker.tracker.map.is_empty() {
                rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
            } else {
                rx.recv_timeout(next_poll.saturating_duration_since(Instant::now()))
            };
            match message {
                Ok(message) => worker.handle(message),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
            if Instant::now() >= next_poll {
                worker.poll();
                next_poll = Instant::now() + POLL;
            }
        }
    }

    impl Worker {
        fn now(&self) -> u64 {
            self.clock.elapsed().as_millis() as u64
        }

        fn handle(&mut self, message: Msg) {
            match message {
                Msg::Show(spec, reply) => {
                    let result = if self.hushed { Ok(false) } else { self.show(&spec).map(|()| true).map_err(|e| e.to_string()) };
                    let _ = reply.send(result);
                }
                Msg::Remove(id) => self.remove(&id),
                Msg::Clear(done) => {
                    self.clear();
                    let _ = done.send(());
                }
                Msg::Hush(on) => {
                    self.hushed = on;
                    if on {
                        self.clear();
                    }
                }
                Msg::Activated { id, generation, argument, text } => self.activated(id, generation, argument, text),
            }
        }

        fn show(&mut self, spec: &Spec) -> WinResult<()> {
            let aumid = aumid_of(&spec.package);
            self.register(&aumid, &spec.package, &spec.app_name);
            if self.tracker.map.get(&spec.id).is_some_and(|t| t.aumid != aumid) {
                self.remove(&spec.id);
            }
            let document = XmlDocument::new()?;
            document.LoadXml(&HSTRING::from(xml_for(spec)))?;
            let toast = ToastNotification::CreateToastNotification(&document)?;
            toast.SetTag(&HSTRING::from(spec.id.as_str()))?;
            toast.SetGroup(&HSTRING::from(GROUP))?;
            toast.SetSuppressPopup(!spec.popup)?;

            let generation = self.tracker.put(&spec.id, aumid.clone(), spec.dismissible, spec.copy.clone(), self.now());
            let (tx, id) = (self.tx.clone(), spec.id.clone());
            let field = spec.reply.as_ref().map(|r| r.id.clone());
            toast.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(move |_, args| {
                let args = args.as_ref().and_then(|a| a.cast::<ToastActivatedEventArgs>().ok());
                let argument = args.as_ref().and_then(|a| a.Arguments().ok()).map(|s| s.to_string()).unwrap_or_default();
                // Windows hands over what is in the field with every button. Only the one that sends it may.
                let text = args.filter(|_| field.as_ref() == Some(&argument)).and_then(|a| written(&a, &argument).ok());
                let _ = tx.send(Msg::Activated { id: id.clone(), generation, argument, text });
                Ok(())
            }))?;
            let notifier: ToastNotifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(aumid.as_str()))?;
            if let Err(err) = notifier.Show(&toast) {
                self.tracker.map.remove(&spec.id);
                return Err(err);
            }
            self.live.insert(spec.id.clone(), toast);
            Ok(())
        }

        fn remove(&mut self, id: &str) {
            let Some(tracked) = self.tracker.map.remove(id) else {
                self.live.remove(id);
                return;
            };
            if let Some(toast) = self.live.remove(id) {
                // The banner, if it is still up: taking it out of the notification center does not close it.
                if let Ok(notifier) = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(tracked.aumid.as_str())) {
                    let _ = notifier.Hide(&toast);
                }
            }
            if let Ok(history) = ToastNotificationManager::History() {
                let _ = history.RemoveGroupedTagWithId(&HSTRING::from(id), &HSTRING::from(GROUP), &HSTRING::from(tracked.aumid.as_str()));
            }
        }

        fn clear(&mut self) {
            let ids: Vec<String> = self.tracker.map.keys().cloned().collect();
            for id in ids {
                self.remove(&id);
            }
            self.live.clear();
            if let Ok(history) = ToastNotificationManager::History() {
                for aumid in &self.used {
                    let _ = history.ClearWithId(&HSTRING::from(aumid.as_str()));
                }
            }
        }

        fn activated(&mut self, id: String, generation: u64, argument: String, text: Option<String>) {
            let Some(tracked) = self.tracker.take_current(&id, generation) else {
                return;
            };
            self.live.remove(&id);
            if argument == COPY {
                if let Some(code) = tracked.copy {
                    if let Err(err) = copy_text(&code) {
                        log::warn!("[toasts] could not copy the code: {err}");
                    }
                }
                return;
            }
            let action = if argument.is_empty() { OPEN.to_string() } else { argument };
            let _ = self.app.emit_to("main", EVENT, serde_json::json!({ "id": id, "action": action, "text": text }));
        }

        fn poll(&mut self) {
            if self.tracker.map.is_empty() {
                return;
            }
            let mut present = HashMap::new();
            if let Ok(history) = ToastNotificationManager::History() {
                for aumid in self.tracker.aumids() {
                    if !enabled_for(&aumid) {
                        continue;
                    }
                    if let Ok(tags) = tags_of(&history, &aumid) {
                        present.insert(aumid, tags);
                    }
                }
            }
            let removed = self.tracker.judge(&present, self.now());
            let tracker = &self.tracker;
            self.live.retain(|id, _| tracker.map.contains_key(id));
            for id in removed {
                let _ = self.app.emit_to("main", EVENT, serde_json::json!({ "id": id, "action": "dismissed" }));
            }
        }

        /// Gives the identity the app's name and icon, which is what Windows prints on the notification.
        fn register(&mut self, aumid: &str, package: &str, name: &str) {
            let name = if name.trim().is_empty() { package } else { name };
            if self.used.insert(aumid.to_string()) {
                self.save_used();
            }
            if self.registered.get(aumid).is_some_and(|known| known == name) {
                return;
            }
            let key = HSTRING::from(format!(r"Software\Classes\AppUserModelId\{aumid}"));
            let mut ok = set_text(&key, w!("DisplayName"), name);
            match self.icon(package) {
                Some(icon) => ok &= set_text(&key, w!("IconUri"), &icon.to_string_lossy()),
                None => ok = false, // try again once the page has written the icon
            }
            if ok {
                self.registered.insert(aumid.to_string(), name.to_string());
            }
        }

        fn icon(&self, package: &str) -> Option<PathBuf> {
            let path = self.app.path().app_local_data_dir().ok()?.join("app-icons").join(format!("{package}.png"));
            path.is_file().then_some(path)
        }

        fn load_used(&self) -> HashSet<String> {
            self.app
                .path()
                .app_local_data_dir()
                .ok()
                .and_then(|dir| std::fs::read(dir.join(USED_FILE)).ok())
                .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                .unwrap_or_default()
        }

        fn save_used(&self) {
            let Ok(dir) = self.app.path().app_local_data_dir() else { return };
            let _ = std::fs::create_dir_all(&dir);
            if let Ok(bytes) = serde_json::to_vec(&self.used) {
                let _ = std::fs::write(dir.join(USED_FILE), bytes);
            }
        }
    }

    fn written(args: &ToastActivatedEventArgs, field: &str) -> WinResult<String> {
        let value: IPropertyValue = args.UserInput()?.Lookup(&HSTRING::from(field))?.cast()?;
        Ok(value.GetString()?.to_string_lossy().chars().take(LONGEST_REPLY).collect())
    }

    fn tags_of(history: &windows::UI::Notifications::ToastNotificationHistory, aumid: &str) -> WinResult<HashSet<String>> {
        let list = history.GetHistoryWithId(&HSTRING::from(aumid))?;
        let mut tags = HashSet::new();
        for i in 0..list.Size()? {
            tags.insert(list.GetAt(i)?.Tag()?.to_string());
        }
        Ok(tags)
    }

    fn dword(key: &str, value: PCWSTR) -> Option<u32> {
        let mut out = 0u32;
        let mut size = std::mem::size_of::<u32>() as u32;
        let result = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &HSTRING::from(key),
                value,
                RRF_RT_REG_DWORD,
                None,
                Some(&mut out as *mut u32 as *mut _),
                Some(&mut size),
            )
        };
        result.is_ok().then_some(out)
    }

    fn set_text(key: &HSTRING, name: PCWSTR, value: &str) -> bool {
        let wide: Vec<u16> = value.encode_utf16().chain([0]).collect();
        let result = unsafe {
            RegSetKeyValueW(HKEY_CURRENT_USER, key, name, REG_SZ.0, Some(wide.as_ptr() as *const _), (wide.len() * 2) as u32)
        };
        result.is_ok()
    }

    /// Settings › System › Notifications, the switch at the top. No value means on.
    pub fn enabled_globally() -> bool {
        dword(r"Software\Microsoft\Windows\CurrentVersion\PushNotifications", w!("ToastEnabled")) != Some(0)
    }

    /// …and the app's own switch further down that page.
    fn enabled_for(aumid: &str) -> bool {
        enabled_globally()
            && dword(&format!(r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\{aumid}"), w!("Enabled")) != Some(0)
    }

    pub fn open_settings() {
        unsafe {
            ShellExecuteW(Some(HWND::default()), w!("open"), w!("ms-settings:notifications"), None, None, SW_SHOWNORMAL);
        }
    }

    fn copy_text(text: &str) -> WinResult<()> {
        let wide: Vec<u16> = text.encode_utf16().chain([0]).collect();
        unsafe {
            // Another program may hold the clipboard for a moment.
            let mut opened = OpenClipboard(None);
            for _ in 0..10 {
                if opened.is_ok() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(30));
                opened = OpenClipboard(None);
            }
            opened?;
            let result = (|| -> WinResult<()> {
                EmptyClipboard()?;
                let memory = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2)?;
                let target = GlobalLock(memory) as *mut u16;
                if target.is_null() {
                    return Err(windows::core::Error::from_thread());
                }
                std::ptr::copy_nonoverlapping(wide.as_ptr(), target, wide.len());
                let _ = GlobalUnlock(memory);
                const CF_UNICODETEXT: u32 = 13;
                SetClipboardData(CF_UNICODETEXT, Some(HANDLE(memory.0)))?;
                Ok(())
            })();
            let _ = CloseClipboard();
            result
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec() -> Spec {
        Spec {
            id: "a1b2c3d4e5f6".into(),
            package: "com.whatsapp".into(),
            app_name: "WhatsApp".into(),
            title: "Ahmet".into(),
            body: "Geliyor musun?".into(),
            kind: Kind::Normal,
            silent: false,
            popup: true,
            dismissible: true,
            buttons: vec![],
            reply: None,
            context_actions: vec![],
            copy: None,
            progress: None,
            quiet_if_focused: vec![],
            display_timestamp: None,
        }
    }

    fn button(id: &str, label: &str) -> Button {
        Button { id: id.into(), label: label.into() }
    }

    mod document {
        use super::*;

        #[test]
        fn a_message() {
            assert_eq!(
                xml_for(&spec()),
                r#"<toast launch="open"><visual><binding template="ToastGeneric"><text hint-maxLines="1">Ahmet</text><text>Geliyor musun?</text></binding></visual></toast>"#
            );
        }

        #[test]
        fn a_message_cannot_write_its_own_markup() {
            let xml = xml_for(&Spec {
                title: r#"</text><action content="x" arguments="answer"/>"#.into(),
                body: "a & b <c> 'd' \"e\"".into(),
                ..spec()
            });
            assert!(!xml.contains(r#"<action content="x""#));
            assert!(xml.contains("&lt;/text&gt;"));
            assert!(xml.contains("a &amp; b &lt;c&gt; &apos;d&apos; &quot;e&quot;"));
        }

        #[test]
        fn characters_xml_cannot_hold_are_dropped() {
            assert_eq!(xml_text("a\u{0}b\u{7}c\u{1b}d\u{FFFE}e\nf 😀 ğ", 100), "abcde\nf 😀 ğ");
        }

        #[test]
        fn long_text_is_cut_by_characters() {
            assert_eq!(xml_text(&"ş".repeat(500), 400).chars().count(), 400);
        }

        #[test]
        fn silent_on_the_phone_is_silent_here() {
            assert!(xml_for(&Spec { silent: true, ..spec() }).contains(r#"<audio silent="true"/>"#));
        }

        #[test]
        fn without_a_banner_there_is_no_sound_either() {
            assert!(xml_for(&Spec { popup: false, ..spec() }).contains(r#"<audio silent="true"/>"#));
        }

        #[test]
        fn a_call_rings() {
            let xml = xml_for(&Spec { kind: Kind::Call, buttons: vec![button("answer", "Aç"), button("decline", "Reddet")], ..spec() });
            assert!(xml.contains(r#"scenario="incomingCall""#));
            assert!(xml.contains("Notification.Looping.Call"));
            assert!(xml.contains(r#"<action content="Aç" arguments="answer" activationType="foreground"/>"#));
            assert!(xml.contains(r#"<action content="Reddet" arguments="decline" activationType="foreground"/>"#));
        }

        #[test]
        fn a_call_under_do_not_disturb_does_not_ring() {
            let xml = xml_for(&Spec { kind: Kind::Call, silent: true, ..spec() });
            assert!(!xml.contains("Looping"));
            assert!(xml.contains(r#"<audio silent="true"/>"#));
        }

        #[test]
        fn an_alarm_without_buttons_still_stays_on_screen() {
            let xml = xml_for(&Spec { kind: Kind::Alarm, ..spec() });
            assert!(xml.contains(r#"scenario="reminder""#));
            assert!(xml.contains(r#"arguments="dismiss" activationType="system""#));
        }

        #[test]
        fn progress_is_a_fraction() {
            let at = |value, indeterminate| xml_for(&Spec { progress: Some(Progress { value, indeterminate }), ..spec() });
            assert!(at(0.3, false).contains(r#"<progress value="0.30""#));
            assert!(at(7.0, false).contains(r#"<progress value="1.00""#));
            assert!(at(f64::NAN, false).contains(r#"<progress value="indeterminate""#));
            assert!(at(0.0, true).contains(r#"<progress value="indeterminate""#));
        }

        #[test]
        fn a_button_id_that_could_break_the_markup_is_left_out() {
            let xml = xml_for(&Spec { buttons: vec![button(r#"x" evil="1"#, "Kötü"), button("copy", "482913 · Kopyala")], ..spec() });
            assert!(!xml.contains("evil"));
            assert!(xml.contains("482913 · Kopyala"));
        }

        #[test]
        fn windows_takes_five_buttons_at_most() {
            let many = (0..9).map(|i| button(&format!("a-{i}"), "b")).collect();
            assert_eq!(xml_for(&Spec { buttons: many, ..spec() }).matches("<action content").count(), 5);
        }

        fn answer(placeholder: &str) -> Option<Reply> {
            Some(Reply { id: "reply".into(), placeholder: placeholder.into(), label: "Gönder".into() })
        }

        #[test]
        fn a_text_field_stands_before_every_button_and_has_its_own() {
            let xml = xml_for(&Spec { reply: answer("Yanıt yaz"), buttons: vec![button("a-0", "Okundu say")], ..spec() });
            assert!(xml.contains(concat!(
                r#"<actions><input id="reply" type="text" placeHolderContent="Yanıt yaz"/>"#,
                r#"<action content="Gönder" arguments="reply" activationType="foreground" hint-inputId="reply"/>"#,
                r#"<action content="Okundu say""#
            )));
        }

        #[test]
        fn a_text_field_counts_as_one_of_the_five() {
            let many: Vec<Button> = (0..9).map(|i| button(&format!("a-{i}"), "b")).collect();
            let xml = xml_for(&Spec { reply: answer(""), buttons: many, context_actions: vec![button("open_pc", "PC")], ..spec() });
            assert_eq!(xml.matches("<action content").count(), 5);
        }

        #[test]
        fn a_placeholder_is_cut_and_cannot_write_markup_and_a_call_has_no_field() {
            let xml = xml_for(&Spec { reply: answer(&format!("\"/><input id=\"x{}", "ş".repeat(100))), ..spec() });
            assert_eq!(xml.matches("<input").count(), 1);
            assert_eq!(xml.matches('ş').count(), 60 - 15);
            assert!(!xml_for(&Spec { kind: Kind::Call, reply: answer(""), ..spec() }).contains("<input"));
        }

        #[test]
        fn a_menu_entry_goes_in_the_context_menu_and_leaves_the_buttons_alone() {
            let xml = xml_for(&Spec {
                buttons: vec![button("a-0", "Go to Community"), button("a-1", "Mute Community")],
                context_actions: vec![button("open_pc", "PC'de aç (reddit.com)")],
                ..spec()
            });
            assert!(xml.contains(r#"<action content="Go to Community" arguments="a-0" activationType="foreground"/>"#));
            assert!(xml.contains(r#"<action content="Mute Community" arguments="a-1" activationType="foreground"/>"#));
            assert!(xml.contains(
                r#"<action content="PC&apos;de aç (reddit.com)" arguments="open_pc" placement="contextMenu" activationType="foreground"/>"#
            ));
            // after the buttons, inside the one <actions> block
            assert_eq!(xml.matches("<actions>").count(), 1);
            assert!(xml.find("a-1").unwrap() < xml.find("open_pc").unwrap());
            assert!(!xml.contains(r#"activationType="system""#));
        }

        #[test]
        fn a_menu_entry_alone_still_makes_an_actions_block() {
            let xml = xml_for(&Spec { context_actions: vec![button("open_pc", "PC'de aç")], ..spec() });
            assert!(xml.contains("<actions><action content=\"PC&apos;de aç\" arguments=\"open_pc\" placement=\"contextMenu\""));
            assert_eq!(xml.matches("<action content").count(), 1);
        }

        #[test]
        fn without_a_menu_entry_nothing_changes() {
            assert!(!xml_for(&spec()).contains("contextMenu"));
            assert!(!xml_for(&Spec { buttons: vec![button("copy", "Kopyala")], ..spec() }).contains("contextMenu"));
        }

        #[test]
        fn a_menu_entry_id_that_could_break_the_markup_is_left_out() {
            let xml = xml_for(&Spec { context_actions: vec![button(r#"x" evil="1"#, "Kötü")], ..spec() });
            assert!(!xml.contains("evil"));
            assert!(!xml.contains("<actions>"));
        }

        #[test]
        fn a_menu_entry_label_is_cut_and_cannot_write_markup() {
            let xml = xml_for(&Spec { context_actions: vec![button("open_pc", &format!("<b>{}", "ş".repeat(100)))], ..spec() });
            assert!(!xml.contains("<b>"));
            assert!(xml.contains("&lt;b&gt;"));
            // 60 characters of the label, "<b>" being three of them, then escaped
            let content = xml.split(r#"content=""#).nth(1).unwrap().split('"').next().unwrap();
            assert_eq!(content.matches('ş').count(), 57);
        }

        #[test]
        fn an_alarm_keeps_its_dismiss_button_next_to_a_menu_entry() {
            let xml = xml_for(&Spec { kind: Kind::Alarm, context_actions: vec![button("open_pc", "PC'de aç")], ..spec() });
            assert!(xml.contains(r#"arguments="dismiss" activationType="system""#));
            assert_eq!(xml.matches("<actions>").count(), 1);
        }

        #[test]
        fn a_notification_put_up_later_keeps_its_own_time() {
            let at = |time: &str| xml_for(&Spec { display_timestamp: Some(time.into()), ..spec() });
            assert!(at("2026-12-16T18:24:14.000Z").starts_with(r#"<toast launch="open" displayTimestamp="2026-12-16T18:24:14.000Z">"#));
            for bad in ["", "yesterday", r#"2026-12-16T18:24:14Z" scenario="incomingCall"#] {
                assert!(at(bad).starts_with(r#"<toast launch="open"><visual>"#), "{bad}");
            }
        }

        #[cfg(windows)]
        #[test]
        fn windows_itself_accepts_every_document() {
            use windows::core::HSTRING;
            use windows::Data::Xml::Dom::XmlDocument;
            let hostile = "]]> <!-- &#x0; \u{0} <?xml 😀".to_string();
            for case in [
                spec(),
                Spec { kind: Kind::Call, buttons: vec![button("answer", "Aç"), button("decline", "Reddet")], ..spec() },
                Spec { kind: Kind::Alarm, ..spec() },
                Spec { display_timestamp: Some("2026-12-16T18:24:14.000Z".into()), popup: false, ..spec() },
                Spec { progress: Some(Progress { value: 0.5, indeterminate: false }), popup: false, ..spec() },
                Spec { title: hostile.clone(), body: hostile.clone(), buttons: vec![button("a-0", &hostile)], ..spec() },
                Spec { buttons: vec![button("a-0", "Go to Community")], context_actions: vec![button("open_pc", "PC'de aç (reddit.com)")], ..spec() },
                Spec { context_actions: vec![button("open_pc", &hostile)], ..spec() },
                Spec { reply: answer(&hostile), buttons: vec![button("a-0", "b")], ..spec() },
                Spec { kind: Kind::Alarm, context_actions: vec![button("open_pc", "PC'de aç")], ..spec() },
            ] {
                let document = XmlDocument::new().unwrap();
                document.LoadXml(&HSTRING::from(xml_for(&case))).unwrap();
            }
        }
    }

    mod input {
        use super::*;

        #[test]
        fn ids() {
            assert!(valid_id("a1b2c3d4e5f6"));
            for bad in ["", "a b", "a/b", "a\"b", "ş", &"a".repeat(65)] {
                assert!(!valid_id(bad), "{bad}");
            }
        }

        #[test]
        fn only_digits_reach_the_clipboard() {
            assert!(valid_code("482913"));
            for bad in ["", "123", "48 2913", "482913\r\ncalc", "abcdef", "1234567890123"] {
                assert!(!valid_code(bad), "{bad}");
            }
        }

        #[test]
        fn each_phone_app_is_its_own_windows_app() {
            assert_eq!(aumid_of("com.whatsapp"), "OpenDeX.App.com.whatsapp");
            assert_eq!(aumid_of("android"), "OpenDeX.App.android");
            assert_eq!(aumid_of(r"..\..\evil"), "OpenDeX.App.android");
        }
    }

    /// The rule that deletes notifications on the phone.
    mod removed_by_the_user {
        use super::*;

        const APP: &str = "OpenDeX.App.com.whatsapp";

        fn holding(tags: &[&str]) -> HashMap<String, HashSet<String>> {
            HashMap::from([(APP.to_string(), tags.iter().map(|t| t.to_string()).collect())])
        }

        fn with(id: &str, dismissible: bool) -> Tracker {
            let mut t = Tracker::default();
            t.put(id, APP.into(), dismissible, None, 0);
            t
        }

        #[test]
        fn seen_then_gone_for_long_enough() {
            let mut t = with("a", true);
            assert!(t.judge(&holding(&["a"]), 700).is_empty());
            assert!(t.judge(&holding(&[]), 1_400).is_empty()); // gone, but only just
            assert!(t.judge(&holding(&[]), 2_100).is_empty());
            assert_eq!(t.judge(&holding(&[]), 2_900), ["a"]);
        }

        #[test]
        fn said_once() {
            let mut t = with("a", true);
            t.judge(&holding(&["a"]), 700);
            t.judge(&holding(&[]), 1_400);
            assert_eq!(t.judge(&holding(&[]), 3_000), ["a"]);
            assert!(t.judge(&holding(&[]), 9_000).is_empty());
        }

        #[test]
        fn never_seen_is_never_removed() {
            // Windows accepted it and put it nowhere: notifications off, a policy, a broken platform.
            let mut t = with("a", true);
            for now in (700..120_000).step_by(700) {
                assert!(t.judge(&holding(&[]), now).is_empty(), "at {now} ms");
            }
            assert!(t.map.is_empty());
        }

        #[test]
        fn notifications_switched_off_after_it_was_seen() {
            let mut t = with("a", true);
            t.judge(&holding(&["a"]), 700);
            for now in (1_400..60_000).step_by(700) {
                assert!(t.judge(&HashMap::new(), now).is_empty());
            }
            // Switched on again, and Windows has thrown the card away in the meantime: still not the user's doing.
            assert!(t.judge(&holding(&[]), 61_000).is_empty());
            assert!(t.judge(&holding(&[]), 70_000).is_empty());
        }

        #[test]
        fn a_read_that_fails_once_restarts_the_clock() {
            let mut t = with("a", true);
            t.judge(&holding(&["a"]), 700);
            t.judge(&holding(&[]), 1_400);
            t.judge(&HashMap::new(), 2_100);
            assert!(t.judge(&holding(&[]), 9_000).is_empty());
        }

        #[test]
        fn a_flicker() {
            let mut t = with("a", true);
            t.judge(&holding(&["a"]), 700);
            t.judge(&holding(&[]), 1_400);
            t.judge(&holding(&["a"]), 2_100);
            assert!(t.judge(&holding(&[]), 2_800).is_empty());
            assert!(t.judge(&holding(&[]), 3_500).is_empty());
        }

        #[test]
        fn pushed_out_by_windows_per_app_limit() {
            let crowd: Vec<String> = (0..20).map(|i| format!("n{i}")).collect();
            let crowd: Vec<&str> = crowd.iter().map(String::as_str).collect();
            let mut t = with("a", true);
            t.judge(&holding(&["a"]), 700);
            assert!(t.judge(&holding(&crowd), 1_400).is_empty());
            assert!(t.judge(&holding(&crowd), 60_000).is_empty());
        }

        #[test]
        fn expired_after_days() {
            let mut t = with("a", true);
            t.judge(&holding(&["a"]), 700);
            assert!(t.judge(&holding(&[]), TOO_OLD_MS + 1).is_empty());
            assert!(t.judge(&holding(&[]), TOO_OLD_MS + 10_000).is_empty());
        }

        #[test]
        fn a_call_or_a_download_is_nothing_to_delete() {
            let mut t = with("a", false);
            t.judge(&holding(&["a"]), 700);
            t.judge(&holding(&[]), 1_400);
            assert!(t.judge(&holding(&[]), 9_000).is_empty());
            assert!(t.map.is_empty());
        }

        #[test]
        fn taken_away_by_us() {
            let mut t = with("a", true);
            t.judge(&holding(&["a"]), 700);
            t.map.remove("a");
            t.judge(&holding(&[]), 1_400);
            assert!(t.judge(&holding(&[]), 9_000).is_empty());
        }

        #[test]
        fn clicked() {
            let mut t = Tracker::default();
            let generation = t.put("a", APP.into(), true, None, 0);
            t.judge(&holding(&["a"]), 700);
            t.judge(&holding(&[]), 1_400); // Windows removes a clicked card before its event arrives
            assert!(t.take_current("a", generation).is_some());
            assert!(t.judge(&holding(&[]), 9_000).is_empty());
        }

        #[test]
        fn a_click_on_the_card_that_was_replaced() {
            let mut t = Tracker::default();
            let first = t.put("a", APP.into(), true, Some("111111".into()), 0);
            let second = t.put("a", APP.into(), true, Some("222222".into()), 500);
            assert!(t.take_current("a", first).is_none());
            assert_eq!(t.take_current("a", second).unwrap().copy.as_deref(), Some("222222"));
        }

        #[test]
        fn clear_all_in_the_notification_center() {
            let mut t = Tracker::default();
            for id in ["a", "b", "c"] {
                t.put(id, APP.into(), true, None, 0);
            }
            t.judge(&holding(&["a", "b", "c"]), 700);
            t.judge(&holding(&[]), 1_400);
            assert_eq!(t.judge(&holding(&[]), 3_000), ["a", "b", "c"]);
        }

        #[test]
        fn one_app_that_cannot_be_read_does_not_hide_anothers_removal() {
            let other = "OpenDeX.App.org.telegram.messenger";
            let mut t = with("a", true);
            t.put("b", other.into(), true, None, 0);
            let mut both = holding(&["a"]);
            both.insert(other.into(), HashSet::from(["b".to_string()]));
            t.judge(&both, 700);
            t.judge(&holding(&[]), 1_400);
            assert_eq!(t.judge(&holding(&[]), 3_000), ["a"]);
            assert!(t.map.contains_key("b"));
        }
    }
}
