// OpenDeX on a Linux dock. The right-click menu is the desktop entry's actions: the user's own copy of the installed entry carries
// the recent phone apps. The unread count is the launcher API KDE's and Ubuntu's docks read (com.canonical.Unity.LauncherEntry).

use std::collections::HashMap;
use std::path::Path;

use tauri::{AppHandle, Manager};
use zbus::zvariant::Value;

use super::Entry;

/// What `tauri build` calls the installed entry (productName).
const ENTRY: &str = "OpenDeX.desktop";

/// `installed` with its actions replaced by `entries`.
fn with_actions(installed: &str, program: &Path, entries: &[Entry]) -> String {
    let main: Vec<&str> = installed
        .split("\n[Desktop Action ")
        .next()
        .unwrap_or_default()
        .lines()
        .filter(|line| !line.starts_with("Actions=") && !line.trim().is_empty())
        .collect();
    let names: Vec<String> = (0..entries.len()).map(|i| format!("a{i}")).collect();
    let mut out = format!("{}\nActions={};\n", main.join("\n"), names.join(";"));
    for (name, entry) in names.iter().zip(entries) {
        let title = entry.title.replace(['\n', '\r'], " ").replace('\\', "\\\\");
        out.push_str(&format!("\n[Desktop Action {name}]\nName={title}\nExec={}\n", crate::app_links::exec_line(program, &entry.arguments)));
    }
    out
}

/// Nothing for an AppImage or a build that was not installed: there is no entry to extend, and none is made unasked.
pub fn set_menu(app: &AppHandle, entries: &[Entry]) -> Result<(), String> {
    let Some(installed) = ["/usr/share/applications", "/usr/local/share/applications"]
        .iter()
        .find_map(|folder| std::fs::read_to_string(Path::new(folder).join(ENTRY)).ok())
    else {
        return Ok(());
    };
    let program = crate::platform::program().map_err(|e| e.to_string())?;
    let own = app.path().data_dir().map_err(|e| e.to_string())?.join("applications").join(ENTRY);
    let text = with_actions(&installed, &program, entries);
    if std::fs::read_to_string(&own).is_ok_and(|before| before == text) {
        return Ok(());
    }
    std::fs::create_dir_all(own.parent().ok_or("no folder")?).map_err(|e| e.to_string())?;
    std::fs::write(own, text).map_err(|e| e.to_string())
}

pub fn set_badge(package: &str, count: u32) -> Result<(), String> {
    let send = || -> zbus::Result<()> {
        // One connection for the life of the program: a dock forgets the count when its sender leaves the bus.
        static BUS: std::sync::OnceLock<zbus::blocking::Connection> = std::sync::OnceLock::new();
        let bus = match BUS.get() {
            Some(bus) => bus,
            None => {
                let _ = BUS.set(zbus::blocking::Connection::session()?);
                BUS.get().ok_or_else(|| zbus::Error::Failure("no bus".into()))?
            }
        };
        let what: HashMap<&str, Value> = HashMap::from([("count", Value::from(i64::from(count))), ("count-visible", Value::from(count > 0))]);
        let entry = format!("application://{}.desktop", crate::app_links::entry_id(package));
        bus.emit_signal(None::<&str>, "/com/opendex/desktop", "com.canonical.Unity.LauncherEntry", "Update", &(entry, what))
    };
    send().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_installed_entry_keeps_its_lines_and_gets_new_actions() {
        let installed = "[Desktop Entry]\nName=OpenDeX\nExec=opendex\nActions=old;\n\n[Desktop Action old]\nName=Old\nExec=x\n";
        let entry = Entry { title: "Panel".into(), arguments: "--panel".into(), package: None };
        let text = with_actions(installed, Path::new("/usr/bin/opendex"), &[entry]);
        assert_eq!(
            text,
            "[Desktop Entry]\nName=OpenDeX\nExec=opendex\nActions=a0;\n\n[Desktop Action a0]\nName=Panel\nExec=\"/usr/bin/opendex\" \"--panel\"\n"
        );
    }
}
