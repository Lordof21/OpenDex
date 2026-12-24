// Phone notifications on macOS: UNUserNotificationCenter. They all carry OpenDeX's own name and icon (macOS gives one identity per
// app bundle), so the phone app is named in the subtitle, its icon is attached as the picture and its messages form one thread.
//
// What the user removed is found the way it is on Windows: what is listed is read and compared (Tracker::judge).

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::ptr::NonNull;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread};
use objc2_foundation::{NSArray, NSBundle, NSError, NSObject, NSObjectProtocol, NSSet, NSString, NSURL};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification, UNNotificationAction,
    UNNotificationActionOptions, UNNotificationAttachment, UNNotificationCategory, UNNotificationCategoryOptions,
    UNNotificationDefaultActionIdentifier, UNNotificationInterruptionLevel, UNNotificationPresentationOptions, UNNotificationRequest,
    UNNotificationResponse, UNNotificationSettings, UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use tauri::{AppHandle, Emitter, Manager};

use super::{Kind, Msg, Spec, Tracker, COPY, EVENT, OPEN};

const POLL: Duration = Duration::from_millis(1500);
const PATIENCE: Duration = Duration::from_secs(3);

/// None outside an app bundle (`tauri dev`): the centre raises an exception there.
fn centre() -> Option<Retained<UNUserNotificationCenter>> {
    let bundle = NSBundle::mainBundle();
    let packaged = bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app");
    packaged.then(UNUserNotificationCenter::currentNotificationCenter)
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements and the class adds no state.
    #[unsafe(super(NSObject))]
    #[name = "OpenDexToastDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        /// Asked while OpenDeX is the active app, which would otherwise show nothing. A quiet one only joins the list.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _centre: &UNUserNotificationCenter,
            notification: &UNNotification,
            done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            let quiet = notification.request().content().interruptionLevel() == UNNotificationInterruptionLevel::Passive;
            let mut how = UNNotificationPresentationOptions::List;
            if !quiet {
                how |= UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::Sound;
            }
            done.call((how,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(&self, _centre: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
            let request = response.notification().request();
            let argument = response.actionIdentifier();
            let argument = if &*argument == unsafe { UNNotificationDefaultActionIdentifier } { OPEN.to_string() } else { argument.to_string() };
            let generation = request.content().targetContentIdentifier().and_then(|s| s.to_string().parse().ok()).unwrap_or(0);
            super::send(Msg::Activated { id: request.identifier().to_string(), generation, argument });
            done.call(());
        }
    }
);

/// The centre keeps only a weak reference to its delegate.
struct Kept(#[allow(dead_code)] Retained<Delegate>);
// SAFETY: the delegate has no state and is only ever called by the system.
unsafe impl Send for Kept {}
unsafe impl Sync for Kept {}
static DELEGATE: OnceLock<Kept> = OnceLock::new();

/// On the main thread, before the app has finished launching: a click that starts OpenDeX is delivered to the delegate.
pub fn attach() {
    let Some(centre) = centre() else { return };
    let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
    centre.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    let _ = DELEGATE.set(Kept(delegate));
}

struct Worker {
    app: AppHandle,
    tracker: Tracker,
    /// The button sets the centre has been told about, by their key.
    categories: HashMap<String, Retained<UNNotificationCategory>>,
    asked: bool,
    hushed: bool,
    clock: Instant,
}

pub fn run(app: AppHandle, _tx: Sender<Msg>, rx: Receiver<Msg>) {
    let mut worker =
        Worker { app, tracker: Tracker::default(), categories: HashMap::new(), asked: false, hushed: false, clock: Instant::now() };
    worker.clear(); // what a previous run left behind
    let mut next_poll = Instant::now() + POLL;
    loop {
        let message = if worker.tracker.map.is_empty() {
            rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
        } else {
            rx.recv_timeout(next_poll.saturating_duration_since(Instant::now()))
        };
        match message {
            Ok(message) => objc2::rc::autoreleasepool(|_| worker.handle(message)),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if Instant::now() >= next_poll {
            objc2::rc::autoreleasepool(|_| worker.poll());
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
                let result = if self.hushed { Ok(false) } else { self.show(&spec) };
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
            Msg::Activated { id, generation, argument } => self.activated(id, generation, argument),
        }
    }

    /// Asks the user once; afterwards macOS answers by itself.
    fn allowed(&mut self, centre: &UNUserNotificationCenter) -> bool {
        if self.asked {
            return true;
        }
        let (tx, rx) = channel();
        let answer = RcBlock::new(move |granted: Bool, _err: *mut NSError| {
            let _ = tx.send(granted.as_bool());
        });
        let wanted = UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge;
        centre.requestAuthorizationWithOptions_completionHandler(wanted, &answer);
        // The first time this waits for a person: the card is then added anyway and shown if they agree.
        let granted = rx.recv_timeout(PATIENCE).unwrap_or(true);
        self.asked = granted;
        granted
    }

    fn show(&mut self, spec: &Spec) -> Result<bool, String> {
        let Some(centre) = centre() else { return Ok(false) };
        if !self.allowed(&centre) {
            return Err("notifications are switched off for OpenDeX".into());
        }
        let generation = self.tracker.put(&spec.id, spec.package.clone(), spec.dismissible, spec.copy.clone(), self.now());
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&cut(&spec.title, 200)));
        if spec.title != spec.app_name {
            content.setSubtitle(&NSString::from_str(&cut(&spec.app_name, 80)));
        }
        content.setBody(&NSString::from_str(&body_of(spec)));
        content.setThreadIdentifier(&NSString::from_str(&spec.package));
        content.setTargetContentIdentifier(Some(&NSString::from_str(&generation.to_string())));
        content.setInterruptionLevel(if spec.popup { UNNotificationInterruptionLevel::Active } else { UNNotificationInterruptionLevel::Passive });
        if !spec.silent && spec.popup {
            content.setSound(Some(&UNNotificationSound::defaultSound()));
        }
        content.setCategoryIdentifier(&self.category(&centre, spec));
        if let Some(picture) = self.picture(&spec.package) {
            content.setAttachments(&NSArray::from_retained_slice(&[picture]));
        }
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&spec.id), &content, None);
        let (tx, rx) = channel();
        let answer = RcBlock::new(move |err: *mut NSError| {
            let _ = tx.send(unsafe { err.as_ref() }.map(|e| e.localizedDescription().to_string()));
        });
        centre.addNotificationRequest_withCompletionHandler(&request, Some(&answer));
        if let Ok(Some(err)) = rx.recv_timeout(PATIENCE) {
            self.tracker.map.remove(&spec.id);
            return Err(err);
        }
        Ok(true)
    }

    /// Buttons belong to a category the centre must know beforehand. One category per set of buttons.
    fn category(&mut self, centre: &UNUserNotificationCenter, spec: &Spec) -> Retained<NSString> {
        let buttons: Vec<_> = spec
            .buttons
            .iter()
            .take(5)
            .chain(spec.context_actions.iter().take(3))
            .filter(|b| super::valid_id(&b.id))
            .map(|b| (b.id.clone(), cut(&b.label, 60)))
            .collect();
        let key = format!("{buttons:?}");
        let name = NSString::from_str(&key);
        if !self.categories.contains_key(&key) {
            let actions: Vec<_> = buttons
                .iter()
                .map(|(id, label)| {
                    // Copying needs no window; everything else shows something of OpenDeX.
                    let how = if id == COPY || id == "decline" { UNNotificationActionOptions::empty() } else { UNNotificationActionOptions::Foreground };
                    UNNotificationAction::actionWithIdentifier_title_options(&NSString::from_str(id), &NSString::from_str(label), how)
                })
                .collect();
            let category = UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
                &name,
                &NSArray::from_retained_slice(&actions),
                &NSArray::new(),
                UNNotificationCategoryOptions::empty(),
            );
            if self.categories.len() >= 64 {
                self.categories.clear(); // labels carry codes and names: they do not repeat for ever
            }
            self.categories.insert(key, category);
            let all: Vec<_> = self.categories.values().cloned().collect();
            centre.setNotificationCategories(&NSSet::from_retained_slice(&all));
        }
        name
    }

    /// The phone app's icon. The centre MOVES an attached file into its own store, so it gets a copy.
    fn picture(&self, package: &str) -> Option<Retained<UNNotificationAttachment>> {
        let icon = self.app.path().app_local_data_dir().ok()?.join("app-icons").join(format!("{package}.png"));
        let copy: PathBuf = std::env::temp_dir().join(format!("opendex-{package}-{}.png", self.now()));
        std::fs::copy(icon, &copy).ok()?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(&copy.to_string_lossy()));
        unsafe { UNNotificationAttachment::attachmentWithIdentifier_URL_options_error(&NSString::new(), &url, None) }.ok()
    }

    fn remove(&mut self, id: &str) {
        self.tracker.map.remove(id);
        if let Some(centre) = centre() {
            centre.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&[NSString::from_str(id)]));
        }
    }

    fn clear(&mut self) {
        self.tracker.map.clear();
        if let Some(centre) = centre() {
            centre.removeAllDeliveredNotifications();
        }
    }

    fn activated(&mut self, id: String, generation: u64, argument: String) {
        let Some(tracked) = self.tracker.take_current(&id, generation) else { return };
        if argument == COPY {
            if let Some(Err(err)) = tracked.copy.map(|code| crate::clipboard::write_text(&self.app, &code)) {
                log::warn!("[toasts] could not copy the code: {err}");
            }
            return;
        }
        let _ = self.app.emit_to("main", EVENT, serde_json::json!({ "id": id, "action": argument }));
    }

    fn poll(&mut self) {
        if self.tracker.map.is_empty() || !enabled_globally() {
            return;
        }
        let Some(listed) = listed() else { return };
        // An app with nothing listed is an empty list, not an unknown one: the centre did answer.
        let mut present: HashMap<String, HashSet<String>> = self.tracker.aumids().into_iter().map(|app| (app, HashSet::new())).collect();
        for (package, id) in listed {
            present.entry(package).or_default().insert(id);
        }
        for id in self.tracker.judge(&present, self.now()) {
            let _ = self.app.emit_to("main", EVENT, serde_json::json!({ "id": id, "action": "dismissed" }));
        }
    }
}

/// (phone app, our id) of everything in Notification Centre; None when it did not answer.
fn listed() -> Option<Vec<(String, String)>> {
    let (tx, rx) = channel();
    let answer = RcBlock::new(move |cards: NonNull<NSArray<UNNotification>>| {
        let list = unsafe { cards.as_ref() }
            .iter()
            .map(|card| {
                let request = card.request();
                (request.content().threadIdentifier().to_string(), request.identifier().to_string())
            })
            .collect();
        let _ = tx.send(list);
    });
    centre()?.getDeliveredNotificationsWithCompletionHandler(&answer);
    rx.recv_timeout(PATIENCE).ok()
}

fn cut(text: &str, max: usize) -> String {
    text.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect()
}

/// macOS draws no progress bar: the percentage is said.
fn body_of(spec: &Spec) -> String {
    let body = cut(&spec.body, 400);
    match spec.progress.as_ref().filter(|p| !p.indeterminate && p.value.is_finite()) {
        Some(p) => format!("%{} {body}", (p.value.clamp(0.0, 1.0) * 100.0).round()).trim_end().to_string(),
        None if body.is_empty() && spec.kind == Kind::Alarm => spec.app_name.clone(),
        None => body,
    }
}

/// Not asked yet counts as on: the question comes with the first notification.
pub fn enabled_globally() -> bool {
    let Some(centre) = centre() else { return false };
    let (tx, rx) = channel();
    let answer = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
        let _ = tx.send(unsafe { settings.as_ref() }.authorizationStatus() != UNAuthorizationStatus::Denied);
    });
    centre.getNotificationSettingsWithCompletionHandler(&answer);
    rx.recv_timeout(PATIENCE).unwrap_or(false)
}

pub fn open_settings() {
    let page = "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.opendex.desktop";
    let _ = std::process::Command::new("open").arg(page).spawn();
}
