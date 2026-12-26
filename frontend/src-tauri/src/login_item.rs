// The programs that start when the user signs in, off Windows: one small file each (OpenDeX itself, start.rs; its remote control
// process, remote.rs). macOS reads ~/Library/LaunchAgents, a Linux desktop ~/.config/autostart. What run_key.rs is for Windows.
//
// Both programs of a Mac are started with `open`: macOS notes a permission under the app that started a program, and only one that
// `open` starts stands for itself.

use std::path::{Path, PathBuf};

/// `id`: the file's name. `name`: what a Linux desktop shows for it.
pub struct Entry {
    pub id: &'static str,
    pub name: &'static str,
}

impl Entry {
    fn path(&self) -> Option<PathBuf> {
        let home = PathBuf::from(std::env::var_os("HOME")?);
        Some(if cfg!(target_os = "macos") {
            home.join("Library").join("LaunchAgents").join(format!("{}.plist", self.id))
        } else {
            let config = std::env::var_os("XDG_CONFIG_HOME").filter(|dir| !dir.is_empty()).map(PathBuf::from);
            config.unwrap_or_else(|| home.join(".config")).join("autostart").join(format!("{}.desktop", self.id))
        })
    }

    fn read(&self) -> Option<String> {
        std::fs::read_to_string(self.path()?).ok()
    }

    fn text(&self, words: &[String]) -> String {
        if cfg!(target_os = "macos") {
            agent(self.id, words)
        } else {
            autostart(self.name, words)
        }
    }

    /// It is there, and the user has not switched it off in the system's own settings.
    pub fn is_on(&self) -> bool {
        self.read().is_some_and(|text| !is_switched_off(&text)) && !(cfg!(target_os = "macos") && is_disabled(&disabled_agents(), self.id))
    }

    pub fn write(&self, words: &[String]) {
        #[cfg(target_os = "macos")]
        launchctl(&["enable", &format!("gui/{}/{}", user(), self.id)]); // whatever the system had noted about it
        self.set(&self.text(words));
    }

    /// The program was moved to another folder: the entry follows, and stays off if it was.
    pub fn follow(&self, words: &[String]) {
        let Some(old) = self.read() else { return };
        let mut new = self.text(words);
        if is_switched_off(&old) {
            new.push_str(OFF);
        }
        if !same_command(&old, &new) {
            self.set(&new);
        }
    }

    fn set(&self, text: &str) {
        let Some(path) = self.path() else { return };
        let written = path.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| std::fs::write(&path, text));
        if let Err(err) = written {
            log::warn!("[startup] could not be entered into the startup programs: {err}");
        }
    }

    pub fn remove(&self) {
        let _ = self.path().map(std::fs::remove_file); // not there: that is what was asked for
    }
}

/// How a Linux desktop writes that the user does not want it.
const OFF: &str = "Hidden=true\n";

fn is_switched_off(text: &str) -> bool {
    text.lines().any(|line| matches!(line.trim(), "Hidden=true" | "X-GNOME-Autostart-enabled=false"))
}

/// The desktop may have added lines of its own. Only what is started counts.
fn same_command(old: &str, new: &str) -> bool {
    let command = |text: &str| -> Vec<String> {
        text.lines().map(str::trim).filter(|line| line.starts_with("Exec=") || line.starts_with("<string>")).map(str::to_string).collect()
    };
    command(old) == command(new)
}

fn agent(id: &str, words: &[String]) -> String {
    let words: String = words.iter().map(|word| format!("    <string>{}</string>\n", escaped(word))).collect();
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \
         \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n  <key>Label</key>\n  <string>{id}</string>\n  \
         <key>AssociatedBundleIdentifiers</key>\n  <string>com.opendex.desktop</string>\n  <key>ProgramArguments</key>\n  <array>\n{words}  \
         </array>\n  <key>RunAtLoad</key>\n  <true/>\n  <key>LimitLoadToSessionType</key>\n  <string>Aqua</string>\n</dict>\n</plist>\n"
    )
}

fn escaped(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn autostart(name: &str, words: &[String]) -> String {
    let command: Vec<String> = words.iter().map(|word| quoted(word)).collect();
    format!("[Desktop Entry]\nType=Application\nName={name}\nIcon=opendex\nExec={}\nTerminal=false\nNoDisplay=true\n", command.join(" "))
}

/// One word of an `Exec=` line. The value is unescaped once as a string and once as a quoted word; `%` starts a field code.
fn quoted(word: &str) -> String {
    let mut out = String::from("\"");
    for c in word.chars() {
        match c {
            '\\' => out.push_str("\\\\\\\\"),
            '"' | '`' | '$' => {
                out.push_str("\\\\");
                out.push(c);
            }
            '%' => out.push_str("%%"),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The app that a program of a Mac lies in: `…/OpenDeX.app/Contents/MacOS/opendex`.
pub fn bundle_of(program: &Path) -> Option<PathBuf> {
    program.ancestors().find(|place| place.extension().is_some_and(|end| end == "app")).map(Path::to_path_buf)
}

/// `launchctl print-disabled` has a line for each that somebody has switched off or on: `"com.opendex.desktop" => disabled`.
fn is_disabled(list: &str, id: &str) -> bool {
    let name = format!("\"{id}\"");
    list.lines().filter(|line| line.contains(&name)).any(|line| line.ends_with("disabled") || line.ends_with("true"))
}

#[cfg(target_os = "macos")]
fn disabled_agents() -> String {
    launchctl(&["print-disabled", &format!("gui/{}", user())])
}

#[cfg(not(target_os = "macos"))]
fn disabled_agents() -> String {
    String::new()
}

/// The number of the user, which is the name of the session for launchd. The home folder is always the user's own.
#[cfg(target_os = "macos")]
fn user() -> u32 {
    use std::os::unix::fs::MetadataExt;
    std::env::var_os("HOME").and_then(|home| std::fs::metadata(home).ok()).map_or(0, |about| about.uid())
}

#[cfg(target_os = "macos")]
fn launchctl(arguments: &[&str]) -> String {
    let done = std::process::Command::new("/bin/launchctl").args(arguments).output();
    done.map(|done| String::from_utf8_lossy(&done.stdout).into_owned()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(|word| word.to_string()).collect()
    }

    #[test]
    fn a_linux_entry_keeps_every_word_in_one_piece() {
        let text = autostart("OpenDeX", &words(&["/home/a b/Open$DeX 100%.AppImage", "--standby"]));
        assert!(text.contains("Exec=\"/home/a b/Open\\\\$DeX 100%%.AppImage\" \"--standby\"\n"), "{text}");
        assert!(!is_switched_off(&text));
    }

    #[test]
    fn an_agent_of_a_mac_is_valid_xml() {
        let text = agent("com.opendex.desktop", &words(&["/usr/bin/open", "/Applications/A&B.app"]));
        assert!(text.contains("<string>/Applications/A&amp;B.app</string>"));
        assert!(text.starts_with("<?xml") && text.ends_with("</plist>\n") && text.contains("<key>RunAtLoad</key>\n  <true/>"));
    }

    #[test]
    fn what_the_user_switched_off_in_the_system_is_off() {
        let text = autostart("OpenDeX", &words(&["/usr/bin/opendex"]));
        assert!(is_switched_off(&format!("{text}X-GNOME-Autostart-enabled=false\n")));
        assert!(is_switched_off(&format!("{text}{OFF}")));
        let list = "\tdisabled services = {\n\t\t\"com.opendex.desktop\" => disabled\n\t\t\"com.opendex.desktop.remote\" => enabled\n\t}";
        assert!(is_disabled(list, "com.opendex.desktop"));
        assert!(!is_disabled(list, "com.opendex.desktop.remote"));
    }

    #[test]
    fn lines_that_the_desktop_added_are_no_other_program() {
        let text = autostart("OpenDeX", &words(&["/usr/bin/opendex", "--standby"]));
        assert!(same_command(&format!("{text}X-KDE-autostart-after=panel\n"), &text));
        assert!(!same_command(&autostart("OpenDeX", &words(&["/old/opendex", "--standby"])), &text));
        assert!(!same_command(&agent("a", &words(&["/old"])), &agent("a", &words(&["/new"]))));
    }

    #[test]
    fn a_program_knows_its_app() {
        let app = Path::new("/Applications/OpenDeX.app");
        assert_eq!(bundle_of(&app.join("Contents/MacOS/opendex")).as_deref(), Some(app));
        assert_eq!(bundle_of(Path::new("/usr/bin/opendex")), None);
    }
}
