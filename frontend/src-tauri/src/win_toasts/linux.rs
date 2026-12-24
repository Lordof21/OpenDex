// Phone notifications on a Linux desktop: org.freedesktop.Notifications. Each phone app has an identity of its own there too, a
// desktop entry (app_links/linux.rs), so GNOME and KDE group by app and show its name and icon.
//
// The server says why a card closed. Only "the user dismissed it" from a server known to mean it deletes anything on the phone.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, Sender};


use tauri::{AppHandle, Emitter};
use zbus::blocking::{Connection, Proxy};
use zbus::zvariant::Value;

use super::{Kind, Msg, Spec, Tracker, COPY, EVENT, OPEN};

const NAME: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";
/// NotificationClosed's reasons: its time was up; the user closed it.
const EXPIRED: u32 = 1;
const DISMISSED: u32 = 2;
/// The servers whose "dismissed" is the user's doing (read in their source). Others have been seen to say it for an expired card.
const TRUSTED: [&str; 2] = ["gnome-shell", "Plasma"];

struct Server {
    proxy: Proxy<'static>,
    name: String,
    markup: bool,
}

fn connect() -> zbus::Result<Server> {
    let bus = Connection::session()?;
    let proxy = Proxy::new(&bus, NAME, PATH, NAME)?;
    let (name, _vendor, _version, _spec): (String, String, String, String) = proxy.call("GetServerInformation", &())?;
    let abilities: Vec<String> = proxy.call("GetCapabilities", &())?;
    Ok(Server { proxy, name, markup: abilities.iter().any(|a| a == "body-markup") })
}

/// The answers of the server, handed to the worker as messages.
fn listen(server: &Server, tx: Sender<Msg>) -> zbus::Result<()> {
    let closed = server.proxy.receive_signal("NotificationClosed")?;
    let pressed = server.proxy.receive_signal("ActionInvoked")?;
    let to_worker = tx.clone();
    std::thread::spawn(move || {
        for signal in closed {
            if let Ok((server_id, reason)) = signal.body().deserialize::<(u32, u32)>() {
                let _ = to_worker.send(Msg::Closed { server_id, reason });
            }
        }
    });
    std::thread::spawn(move || {
        for signal in pressed {
            if let Ok((server_id, key)) = signal.body().deserialize::<(u32, String)>() {
                let _ = tx.send(Msg::Pressed { server_id, key });
            }
        }
    });
    Ok(())
}

pub fn run(app: AppHandle, tx: Sender<Msg>, rx: Receiver<Msg>) {
    let mut worker = Worker { app, tx, tracker: Tracker::default(), server: None, cards: HashMap::new(), hushed: false };
    for message in rx {
        worker.handle(message);
    }
}

struct Worker {
    app: AppHandle,
    tx: Sender<Msg>,
    tracker: Tracker,
    server: Option<Server>,
    /// Our id → the server's.
    cards: HashMap<String, u32>,
    hushed: bool,
}

impl Worker {
    fn handle(&mut self, message: Msg) {
        match message {
            Msg::Show(spec, reply) => {
                let result = if self.hushed { Ok(false) } else { self.show(&spec).map_err(|e| e.to_string()) };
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
            Msg::Pressed { server_id, key } => self.pressed(server_id, key),
            Msg::Closed { server_id, reason } => self.closed(server_id, reason),
        }
    }

    fn server(&mut self) -> zbus::Result<&Server> {
        if self.server.is_none() {
            let server = connect()?;
            listen(&server, self.tx.clone())?;
            self.server = Some(server);
        }
        Ok(self.server.as_ref().unwrap())
    }

    /// False: it is not put up (nothing would show it quietly).
    fn show(&mut self, spec: &Spec) -> zbus::Result<bool> {
        let replaces = self.cards.get(&spec.id).copied().unwrap_or(0);
        let entry = crate::app_links::ensure_identity(&self.app, &spec.package, &spec.app_name);
        let icon = crate::app_links::icon_file(&self.app, &spec.package).map(|p| p.with_extension("png")).filter(|p| p.is_file());
        let server = self.server()?;
        // GNOME lists a low-urgency card without a banner. The others would put a banner up all the same: then nothing is shown,
        // unless it changes a card that is there (a download).
        let gnome = server.name == "gnome-shell";
        if !spec.popup && !gnome && replaces == 0 {
            return Ok(false);
        }
        let card = card_of(spec, server.markup, entry, icon);
        let shown: zbus::Result<u32> = server.proxy.call(
            "Notify",
            &(card.app.as_str(), replaces, card.icon.as_str(), card.title.as_str(), card.body.as_str(), &card.actions, card.hints(), card.timeout),
        );
        let server_id = match shown {
            Ok(id) => id,
            Err(err) => {
                self.server = None; // the shell restarted: the next one connects again
                return Err(err);
            }
        };
        self.tracker.put(&spec.id, spec.package.clone(), spec.dismissible, spec.copy.clone(), 0);
        self.cards.insert(spec.id.clone(), server_id);
        Ok(true)
    }

    fn take_down(&mut self, id: &str) {
        let Some(server_id) = self.cards.remove(id) else { return };
        if let Some(server) = &self.server {
            let _: zbus::Result<()> = server.proxy.call("CloseNotification", &(server_id,));
        }
    }

    fn remove(&mut self, id: &str) {
        self.tracker.map.remove(id);
        self.take_down(id);
    }

    fn clear(&mut self) {
        let ids: HashSet<String> = self.cards.keys().chain(self.tracker.map.keys()).cloned().collect();
        ids.iter().for_each(|id| self.remove(id));
    }

    fn id_of(&self, server_id: u32) -> Option<String> {
        self.cards.iter().find(|(_, known)| **known == server_id).map(|(id, _)| id.clone())
    }

    /// Arrives before the card's own "closed", which then finds nothing.
    fn pressed(&mut self, server_id: u32, key: String) {
        let Some(id) = self.id_of(server_id) else { return };
        let Some(tracked) = self.tracker.map.remove(&id) else { return };
        self.take_down(&id);
        if key == COPY {
            if let Some(code) = tracked.copy {
                if let Err(err) = crate::clipboard::write_text(&self.app, &code) {
                    log::warn!("[toasts] could not copy the code: {err}");
                }
            }
            return;
        }
        let action = if key == "default" { OPEN.to_string() } else { key };
        let _ = self.app.emit_to("main", EVENT, serde_json::json!({ "id": id, "action": action }));
    }

    fn closed(&mut self, server_id: u32, reason: u32) {
        if reason == EXPIRED {
            return; // KDE keeps it in its history, where it can still be clicked, and still be taken away by us
        }
        let Some(id) = self.id_of(server_id) else { return };
        let trusted = self.server.as_ref().is_some_and(|s| TRUSTED.contains(&s.name.as_str()));
        self.cards.remove(&id);
        let Some(tracked) = self.tracker.map.remove(&id) else { return };
        if by_the_user(reason, trusted) && tracked.dismissible {
            let _ = self.app.emit_to("main", EVENT, serde_json::json!({ "id": id, "action": "dismissed" }));
        }
    }
}

fn by_the_user(reason: u32, trusted: bool) -> bool {
    trusted && reason == DISMISSED
}

struct Card {
    app: String,
    icon: String,
    title: String,
    body: String,
    /// key, label, key, label…
    actions: Vec<String>,
    timeout: i32,
    urgency: u8,
    category: &'static str,
    entry: Option<String>,
    silent: bool,
    percent: Option<i32>,
}

impl Card {
    fn hints(&self) -> HashMap<&str, Value<'_>> {
        let mut hints = HashMap::from([("urgency", Value::from(self.urgency)), ("category", Value::from(self.category))]);
        if let Some(entry) = &self.entry {
            hints.insert("desktop-entry", Value::from(entry.as_str()));
        }
        if !self.icon.is_empty() {
            hints.insert("image-path", Value::from(self.icon.as_str()));
        }
        if self.silent {
            hints.insert("suppress-sound", Value::from(true));
        } else {
            hints.insert("sound-name", Value::from(if self.category == "call.incoming" { "phone-incoming-call" } else { "message-new-instant" }));
        }
        if let Some(percent) = self.percent {
            hints.insert("value", Value::from(percent));
        }
        hints
    }
}

fn card_of(spec: &Spec, markup: bool, entry: Option<String>, icon: Option<PathBuf>) -> Card {
    let cut = |text: &str, max: usize| text.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect::<String>();
    let mut body = cut(&spec.body, 400);
    if markup {
        body = body.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;"); // the phone's text is text
    }
    let mut actions = vec!["default".to_string(), String::new()];
    for button in spec.buttons.iter().take(5).chain(spec.context_actions.iter().take(3)).filter(|b| super::valid_id(&b.id)) {
        actions.extend([button.id.clone(), cut(&button.label, 60)]);
    }
    let ringing = spec.kind != Kind::Normal;
    Card {
        app: spec.app_name.clone(),
        icon: icon.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
        title: cut(&spec.title, 200),
        body,
        actions,
        timeout: if ringing { 0 } else { -1 }, // 0: stays until answered; -1: as the desktop does it
        urgency: if ringing { 2 } else if spec.popup { 1 } else { 0 },
        category: if spec.kind == Kind::Call { "call.incoming" } else { "im.received" },
        entry,
        silent: spec.silent || !spec.popup,
        percent: spec
            .progress
            .as_ref()
            .filter(|p| !p.indeterminate && p.value.is_finite())
            .map(|p| (p.value.clamp(0.0, 1.0) * 100.0).round() as i32),
    }
}

/// A desktop without a notification server shows nothing.
pub fn enabled_globally() -> bool {
    connect().is_ok()
}

pub fn open_settings() {
    let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default().to_lowercase();
    let (program, page) =
        if desktop.contains("kde") { ("systemsettings", "kcm_notifications") } else { ("gnome-control-center", "notifications") };
    if let Err(err) = std::process::Command::new(program).arg(page).spawn() {
        log::warn!("[toasts] {program}: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Button, Progress};
    use super::*;

    fn spec() -> Spec {
        serde_json::from_value(serde_json::json!({
            "id": "a1", "package": "com.whatsapp", "appName": "WhatsApp", "title": "Ahmet", "body": "a <b> & c", "popup": true, "dismissible": true
        }))
        .unwrap()
    }

    #[test]
    fn a_message_cannot_write_its_own_markup() {
        assert_eq!(card_of(&spec(), true, None, None).body, "a &lt;b&gt; &amp; c");
        assert_eq!(card_of(&spec(), false, None, None).body, "a <b> & c");
    }

    #[test]
    fn a_click_is_the_default_action_and_the_menu_follows_the_buttons() {
        let button = |id: &str| Button { id: id.into(), label: id.to_uppercase() };
        let card = card_of(&Spec { buttons: vec![button("a-0"), button("x y")], context_actions: vec![button("open_pc")], ..spec() }, true, None, None);
        assert_eq!(card.actions, ["default", "", "a-0", "A-0", "open_pc", "OPEN_PC"]);
    }

    #[test]
    fn a_call_stays_and_a_quiet_card_makes_no_banner() {
        let call = card_of(&Spec { kind: Kind::Call, ..spec() }, true, None, None);
        assert_eq!((call.timeout, call.urgency), (0, 2));
        let quiet = card_of(&Spec { popup: false, progress: Some(Progress { value: 0.305, indeterminate: false }), ..spec() }, true, None, None);
        assert_eq!((quiet.urgency, quiet.silent, quiet.percent), (0, true, Some(31)));
    }

    #[test]
    fn only_a_trusted_server_deletes_on_the_phone() {
        assert!(by_the_user(2, true));
        for (reason, trusted) in [(1, true), (3, true), (4, true), (2, false)] {
            assert!(!by_the_user(reason, trusted));
        }
    }
}
