// Lock and sleep on Linux: logind says when the machine sleeps, the desktop's screen saver says when the screen is locked.

use std::sync::Once;

use tauri::AppHandle;
use zbus::blocking::{Connection, MessageIterator, Proxy};
use zbus::message::Type;
use zbus::MatchRule;

use super::{change, Change};

static WATCHING: Once = Once::new();

pub fn watch(app: &AppHandle) {
    WATCHING.call_once(|| {
        let (sleep, lock) = (app.clone(), app.clone());
        std::thread::spawn(move || {
            if let Err(err) = watch_sleep(&sleep) {
                log::warn!("[presence] no sleep notifications: {err}");
            }
        });
        std::thread::spawn(move || {
            if let Err(err) = watch_lock(&lock) {
                log::warn!("[presence] no lock notifications: {err}");
            }
        });
    });
}

fn watch_sleep(app: &AppHandle) -> zbus::Result<()> {
    let bus = Connection::system()?;
    let logind = Proxy::new(&bus, "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager")?;
    for signal in logind.receive_signal("PrepareForSleep")? {
        change(app, Change::Asleep(signal.body().deserialize()?));
    }
    Ok(())
}

/// `ActiveChanged(bool)`: GNOME, Cinnamon and MATE each under their own name, KDE and the rest under the freedesktop one.
fn is_screen_saver(interface: &str) -> bool {
    matches!(
        interface,
        "org.gnome.ScreenSaver" | "org.freedesktop.ScreenSaver" | "org.cinnamon.ScreenSaver" | "org.mate.ScreenSaver" | "org.kde.screensaver"
    )
}

fn watch_lock(app: &AppHandle) -> zbus::Result<()> {
    let bus = Connection::session()?;
    let rule = MatchRule::builder().msg_type(Type::Signal).member("ActiveChanged")?.build();
    for message in MessageIterator::for_match_rule(rule, &bus, None)? {
        let message = message?;
        if message.header().interface().is_some_and(|i| is_screen_saver(i.as_str())) {
            if let Ok(locked) = message.body().deserialize::<bool>() {
                change(app, Change::Locked(locked));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn other_programs_active_changed_is_not_a_lock() {
        assert!(super::is_screen_saver("org.gnome.ScreenSaver"));
        assert!(!super::is_screen_saver("org.example.Tabs"));
    }
}
