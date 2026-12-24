// Global shortcuts off Windows (Windows registers its own: presence.rs, standby.rs).
//
// macOS and an X11 session: tauri-plugin-global-shortcut. A Wayland session gives no program the keyboard; there the desktop's
// portal is asked (org.freedesktop.portal.GlobalShortcuts, GNOME 48+ and KDE Plasma), which shows the user a dialog the first time.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[cfg_attr(target_os = "macos", allow(dead_code))] // macOS has no portal
pub struct Keys {
    /// As the plugin reads it.
    pub accelerator: &'static str,
    /// As the portal reads it (the XDG "shortcuts" notation).
    pub trigger: &'static str,
    /// What the desktop's own dialog says the shortcut does.
    pub description: &'static str,
}

pub type Action = fn(&AppHandle);

static HELD: Mutex<Option<HashMap<&'static str, &'static str>>> = Mutex::new(None);

/// Gives the shortcut `id` these keys (None: takes it away). False when another program holds them.
pub fn set(app: &AppHandle, id: &'static str, keys: Option<&'static Keys>, action: Action) -> bool {
    #[cfg(target_os = "linux")]
    if crate::platform::wayland_session() {
        return portal::set(app, id, keys, action);
    }
    let shortcuts = app.global_shortcut();
    let mut held = HELD.lock().unwrap();
    let held = held.get_or_insert_with(HashMap::new);
    if let Some(old) = held.remove(id) {
        let _ = shortcuts.unregister(old);
    }
    let Some(keys) = keys else {
        return true;
    };
    let registered = shortcuts.on_shortcut(keys.accelerator, move |app, _, event| {
        if event.state() == ShortcutState::Pressed {
            action(app);
        }
    });
    match registered {
        Ok(()) => {
            held.insert(id, keys.accelerator);
            true
        }
        Err(err) => {
            log::warn!("[hotkeys] {}: {err}", keys.accelerator);
            false
        }
    }
}

#[cfg(target_os = "linux")]
mod portal {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Mutex;

    use tauri::AppHandle;
    use zbus::blocking::{Connection, Proxy};
    use zbus::zvariant::{ObjectPath, OwnedObjectPath, OwnedValue, Value};

    use super::{Action, Keys};

    const BUS: &str = "org.freedesktop.portal.Desktop";
    const ROOT: &str = "/org/freedesktop/portal/desktop";
    const SHORTCUTS: &str = "org.freedesktop.portal.GlobalShortcuts";
    type Options<'a> = HashMap<&'a str, Value<'a>>;
    type Results = HashMap<String, OwnedValue>;

    /// Shortcut id → the round it was bound in: a newer round (other keys, or none) ends the older one's thread.
    static ROUNDS: Mutex<Option<HashMap<&'static str, u32>>> = Mutex::new(None);
    static NEXT: AtomicU32 = AtomicU32::new(1);

    fn current(id: &'static str) -> u32 {
        ROUNDS.lock().unwrap().as_ref().and_then(|r| r.get(id).copied()).unwrap_or(0)
    }

    pub fn set(app: &AppHandle, id: &'static str, keys: Option<&'static Keys>, action: Action) -> bool {
        let round = NEXT.fetch_add(1, Ordering::SeqCst);
        ROUNDS.lock().unwrap().get_or_insert_with(HashMap::new).insert(id, round);
        let Some(keys) = keys else {
            return true;
        };
        let app = app.clone();
        // Its own thread: the portal answers when the user has answered its dialog. "Taken" is therefore not known here.
        std::thread::spawn(move || {
            if let Err(err) = listen(&app, id, round, keys, action) {
                log::warn!("[hotkeys] the desktop gave no shortcut ({id}): {err}");
            }
        });
        true
    }

    /// A portal call: its answer comes as a signal on a request object whose address is known beforehand.
    fn ask(bus: &Connection, token: &str, call: impl FnOnce() -> zbus::Result<()>) -> zbus::Result<Results> {
        let sender = bus.unique_name().map(|n| n.trim_start_matches(':').replace('.', "_")).unwrap_or_default();
        let path = format!("{ROOT}/request/{sender}/{token}");
        let request = Proxy::new(bus, BUS, path, "org.freedesktop.portal.Request")?;
        let mut answers = request.receive_signal("Response")?;
        call()?;
        let answer = answers.next().ok_or_else(|| zbus::Error::Failure("no answer".into()))?;
        let (code, results): (u32, Results) = answer.body().deserialize()?;
        if code != 0 {
            return Err(zbus::Error::Failure(format!("refused ({code})")));
        }
        Ok(results)
    }

    fn listen(app: &AppHandle, id: &'static str, round: u32, keys: &Keys, action: Action) -> zbus::Result<()> {
        let bus = Connection::session()?;
        // An unsandboxed program has to say who it is (xdg-desktop-portal 1.20+; an older one does not know the call).
        if let Ok(registry) = Proxy::new(&bus, BUS, ROOT, "org.freedesktop.host.portal.Registry") {
            let _: zbus::Result<()> = registry.call("Register", &(crate::app_links::DESKTOP_ID, Options::new()));
        }
        let portal = Proxy::new(&bus, BUS, ROOT, SHORTCUTS)?;
        let (create, bind) = (format!("opendex_c{round}"), format!("opendex_b{round}"));
        let results = ask(&bus, &create, || {
            let options: Options = HashMap::from([
                ("handle_token", Value::from(create.as_str())),
                ("session_handle_token", Value::from(create.as_str())),
            ]);
            portal.call::<_, _, OwnedObjectPath>("CreateSession", &(options,)).map(drop)
        })?;
        let session: String = results
            .get("session_handle")
            .and_then(|v| <&str>::try_from(v).ok())
            .map(str::to_string)
            .ok_or_else(|| zbus::Error::Failure("no session".into()))?;
        let session_path = ObjectPath::try_from(session.as_str())?;
        let mut presses = portal.receive_signal("Activated")?;
        ask(&bus, &bind, || {
            let details: Options =
                HashMap::from([("description", Value::from(keys.description)), ("preferred_trigger", Value::from(keys.trigger))]);
            let options: Options = HashMap::from([("handle_token", Value::from(bind.as_str()))]);
            portal
                .call::<_, _, OwnedObjectPath>("BindShortcuts", &(&session_path, vec![(id, details)], "", options))
                .map(drop)
        })?;
        for press in presses.by_ref() {
            if current(id) != round {
                break;
            }
            let (from, pressed, _at, _options): (OwnedObjectPath, String, u64, Results) = press.body().deserialize()?;
            if from.as_str() == session && pressed == id {
                action(app);
            }
        }
        if let Ok(ours) = Proxy::new(&bus, BUS, session_path, "org.freedesktop.portal.Session") {
            let _: zbus::Result<()> = ours.call("Close", &());
        }
        Ok(())
    }
}
