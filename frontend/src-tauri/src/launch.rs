// What a shortcut, a pinned taskbar button or "Send to" asks of OpenDeX: `--open-app <package> [--name <app name>]` and
// `--send <files…>`, and from the taskbar menu `--dex`, `--panel`, `--screenshot`. The shell only checks and queues the
// request (the desktop and the panel it opens itself); the main window carries it out (links/launches.js).

use std::path::Path;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

pub const OPEN_FLAG: &str = "--open-app";
pub const NAME_FLAG: &str = "--name";
pub const SEND_FLAG: &str = "--send";
pub const DEX_FLAG: &str = "--dex";
pub const PANEL_FLAG: &str = "--panel";
pub const SCREENSHOT_FLAG: &str = "--screenshot";
const LAUNCH_EVENT: &str = "opendex://launch";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Launch {
    OpenApp { package: String, name: String },
    Send { paths: Vec<String> },
    Screenshot,
    Dex,
    Panel,
}

#[derive(Default)]
pub struct LaunchQueue(Mutex<Vec<Launch>>);

/// The arguments of an app shortcut. The name is only a label (shown while the phone is not there yet).
pub fn open_app_arguments(package: &str, name: &str) -> String {
    let name: String = name.chars().filter(|c| !c.is_control() && *c != '"' && *c != '\\').take(80).collect();
    format!("{OPEN_FLAG} {package} {NAME_FLAG} \"{name}\"")
}

/// The request in a command line (without the program itself). Only files that exist are sent.
pub fn parse(args: &[String]) -> Option<Launch> {
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        if arg == SEND_FLAG {
            let paths: Vec<String> = rest.cloned().filter(|p| Path::new(p).is_absolute() && Path::new(p).exists()).collect();
            return (!paths.is_empty()).then_some(Launch::Send { paths });
        }
        match arg.as_str() {
            DEX_FLAG => return Some(Launch::Dex),
            PANEL_FLAG => return Some(Launch::Panel),
            SCREENSHOT_FLAG => return Some(Launch::Screenshot),
            _ => {}
        }
        if arg == OPEN_FLAG {
            let package = rest.next().filter(|p| crate::app_links::is_package(p))?.clone();
            let name = match (rest.next().map(String::as_str), rest.next()) {
                (Some(NAME_FLAG), Some(name)) => name.chars().filter(|c| !c.is_control()).take(80).collect(),
                _ => String::new(),
            };
            return Some(Launch::OpenApp { package, name });
        }
    }
    None
}

/// Queues what a command line asks for and tells the page. False when it asks for nothing.
pub fn receive(app: &AppHandle, args: &[String]) -> bool {
    let Some(launch) = parse(args) else {
        return false;
    };
    match launch {
        Launch::Dex => crate::desktop::show(app, None),
        Launch::Panel => crate::flyout::show(app),
        launch => app.state::<LaunchQueue>().0.lock().unwrap().push(launch),
    }
    let _ = app.emit_to("main", LAUNCH_EVENT, ());
    true
}

/// A launch the page has not taken in this time (it never came up): the window is shown so the user sees why.
pub fn show_if_not_taken(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(20));
        if !app.state::<LaunchQueue>().0.lock().unwrap().is_empty() {
            crate::desktop::show(&app, None);
        }
    });
}

/// Lets the already running OpenDeX bring the new window in front: only the process the user just started may allow it.
pub fn allow_foreground() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY};
        let _ = AllowSetForegroundWindow(ASFW_ANY);
    }
}

#[tauri::command]
pub fn take_launches(app: AppHandle) -> Vec<Launch> {
    std::mem::take(&mut *app.state::<LaunchQueue>().0.lock().unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn reads_an_app_shortcut() {
        assert_eq!(
            parse(&args(&["--open-app", "com.whatsapp", "--name", "WhatsApp"])),
            Some(Launch::OpenApp { package: "com.whatsapp".into(), name: "WhatsApp".into() })
        );
        assert_eq!(
            parse(&args(&["--open-app", "com.whatsapp"])),
            Some(Launch::OpenApp { package: "com.whatsapp".into(), name: String::new() })
        );
    }

    #[test]
    fn refuses_what_is_not_a_package_and_ignores_other_starts() {
        assert_eq!(parse(&args(&["--open-app", "x; calc.exe"])), None);
        assert_eq!(parse(&args(&["--open-app"])), None);
        assert_eq!(parse(&args(&[])), None);
        assert_eq!(parse(&args(&["--something"])), None);
    }

    #[test]
    fn sends_only_files_that_are_there() {
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        assert_eq!(
            parse(&args(&["--send", &exe, "relative.txt", "C:\\no\\such\\file"])),
            Some(Launch::Send { paths: vec![exe] })
        );
        assert_eq!(parse(&args(&["--send"])), None);
    }

    #[test]
    fn reads_the_taskbar_menu() {
        assert_eq!(parse(&args(&["--dex"])), Some(Launch::Dex));
        assert_eq!(parse(&args(&["--panel"])), Some(Launch::Panel));
        assert_eq!(parse(&args(&["--screenshot"])), Some(Launch::Screenshot));
    }

    #[test]
    fn the_written_arguments_cannot_break_out_of_their_quotes() {
        assert_eq!(open_app_arguments("com.x", "A \"B\" \\"), "--open-app com.x --name \"A B \"");
    }
}
