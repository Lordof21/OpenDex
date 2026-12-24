// A phone app as a Linux app: a desktop entry (`opendex-<package>.desktop`). The one file gives the app its place in the desktop's
// search, its own notifications (win_toasts/linux.rs) and, on X11, its own button in the dock (the window's WM_CLASS names it).

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, WebviewWindow};

use super::Shortcut;

pub const SHORTCUT: &str = "desktop";
const HIDDEN: &str = "NoDisplay=true";

/// `opendex-com.whatsapp`: the desktop entry's name and the window class.
pub fn entry_id(package: &str) -> String {
    format!("opendex-{package}")
}

fn applications(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().data_dir().map_err(|e| e.to_string())?.join("applications"))
}

pub fn start_folder(app: &AppHandle) -> Result<PathBuf, String> {
    applications(app)
}

pub fn search_file(folder: &Path, _stem: &str, package: &str) -> PathBuf {
    folder.join(format!("{}.{SHORTCUT}", entry_id(package)))
}

/// The file managers' own "scripts" and "services" menus.
pub fn send_to_paths(app: &AppHandle, title: &str) -> Vec<PathBuf> {
    let (Ok(data), Ok(config)) = (app.path().data_dir(), app.path().config_dir()) else { return Vec::new() };
    let mut out: Vec<PathBuf> = [data.join("nautilus"), data.join("nemo"), config.join("caja")]
        .into_iter()
        .filter(|manager| manager.is_dir()) // the file manager is in use
        .map(|manager| manager.join("scripts").join(title))
        .collect();
    if data.join("dolphin").is_dir() || std::env::var("XDG_CURRENT_DESKTOP").is_ok_and(|d| d.contains("KDE")) {
        out.push(data.join("kio/servicemenus/opendex-send.desktop"));
    }
    out
}

pub fn delete(path: &Path) {
    let _ = std::fs::remove_file(path);
}

/// One argument of an `Exec=` line: quoted, with the characters a shell would read escaped, and `%` doubled (it starts a field code).
fn quoted(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars().filter(|c| !c.is_control()) {
        match c {
            // The value is unescaped once as a string and once as a quoted argument.
            '"' | '`' | '$' => out.extend(['\\', '\\', c]),
            '\\' => out.push_str("\\\\\\\\"),
            '%' => out.push_str("%%"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub fn exec_line(program: &Path, arguments: &str) -> String {
    let mut parts = vec![quoted(&program.to_string_lossy())];
    parts.extend(crate::launch::split(arguments).iter().map(|a| quoted(a)));
    parts.join(" ")
}

fn entry(shortcut: &Shortcut, package: Option<&str>, hidden: bool) -> String {
    let mut lines = vec![
        "[Desktop Entry]".to_string(),
        "Type=Application".into(),
        format!("Name={}", shortcut.title.replace(['\n', '\r'], " ").replace('\\', "\\\\")),
        format!("Exec={}", exec_line(shortcut.target, shortcut.arguments)),
        format!("TryExec={}", shortcut.target.display()), // OpenDeX is gone: the entry is not shown
        "Terminal=false".into(),
        "Categories=Network;RemoteAccess;".into(),
    ];
    if let Some(icon) = shortcut.icon.map(|i| i.with_extension("png")).filter(|i| i.is_file()) {
        lines.push(format!("Icon={}", icon.display()));
    }
    if let Some(package) = package {
        lines.push(format!("StartupWMClass={}", entry_id(package)));
    }
    if hidden {
        lines.push(HIDDEN.into());
    }
    lines.join("\n") + "\n"
}

fn send_script(program: &Path) -> String {
    let program = program.to_string_lossy().replace('\'', r"'\''");
    // One path per line, taken as they are (no word splitting at spaces, no wildcards).
    format!(
        "#!/bin/sh\nset -f\nIFS='\n'\nexec '{program}' {} ${{NAUTILUS_SCRIPT_SELECTED_FILE_PATHS:-${{NEMO_SCRIPT_SELECTED_FILE_PATHS:-$CAJA_SCRIPT_SELECTED_FILE_PATHS}}}}\n",
        crate::launch::SEND_FLAG
    )
}

fn service_menu(program: &Path, title: &str) -> String {
    format!(
        "[Desktop Entry]\nType=Service\nMimeType=application/octet-stream;\nActions=send\n\n[Desktop Action send]\nName={title}\nIcon=opendex\nExec={} %F\n",
        exec_line(program, crate::launch::SEND_FLAG)
    )
}

pub fn write_shortcut(path: &Path, shortcut: &Shortcut) -> Result<(), String> {
    let sends = shortcut.arguments == crate::launch::SEND_FLAG;
    let text = if !sends {
        let args = crate::launch::split(shortcut.arguments);
        entry(shortcut, args.get(1).map(String::as_str), false)
    } else if path.extension().is_some_and(|e| e == SHORTCUT) {
        service_menu(shortcut.target, shortcut.title)
    } else {
        send_script(shortcut.target)
    };
    std::fs::write(path, text).map_err(|e| e.to_string())?;
    // Scripts must be executable to run, launchers on the desktop and KDE's service menus to be trusted.
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    if !sends {
        // GNOME starts a file on the desktop only once it is marked as trusted. Elsewhere the mark means nothing.
        let _ = std::process::Command::new("gio").args(["set"]).arg(path).args(["metadata::trusted", "true"]).output();
    }
    Ok(())
}

/// The app's desktop entry for its notifications and window: the one the search uses, or a hidden one made now.
pub fn ensure_identity(app: &AppHandle, package: &str, name: &str) -> Option<String> {
    if !super::is_package(package) {
        return None;
    }
    let id = entry_id(package);
    let path = applications(app).ok()?.join(format!("{id}.{SHORTCUT}"));
    if !path.exists() {
        let target = crate::platform::program().ok()?;
        let icon = super::icon_file(app, package);
        let arguments = crate::launch::open_app_arguments(package, name);
        let shortcut = Shortcut { target: &target, arguments: &arguments, icon: icon.as_deref(), app_id: None, title: name };
        std::fs::create_dir_all(path.parent()?).ok()?;
        std::fs::write(&path, entry(&shortcut, Some(package), true)).ok()?;
    }
    Some(id)
}

/// An X11 window's class is what a dock matches with `StartupWMClass`. On Wayland the whole program has one id: nothing happens.
pub fn identify(window: &WebviewWindow, package: &str) -> Result<(), String> {
    use gtk::glib::translate::ToGlibPtr;
    use gtk::glib::Cast;
    use gtk::prelude::WidgetExt;
    let id = std::ffi::CString::new(entry_id(package)).map_err(|e| e.to_string())?;
    let handle = window.clone();
    window
        .run_on_main_thread(move || {
            let surface = handle.gtk_window().ok().and_then(|w| w.window()).and_then(|w| w.downcast::<gdkx11::X11Window>().ok());
            let (Some(surface), Ok(xlib)) = (surface, x11_dl::xlib::Xlib::open()) else { return };
            let Ok(display) = surface.upcast_ref::<gtk::gdk::Window>().display().downcast::<gdkx11::X11Display>() else { return };
            let mut class = x11_dl::xlib::XClassHint { res_name: id.as_ptr() as *mut _, res_class: id.as_ptr() as *mut _ };
            // SAFETY: GTK's own live connection and window, on GTK's thread; the strings outlive the call, which copies them.
            unsafe {
                let connection = gdkx11::ffi::gdk_x11_display_get_xdisplay(display.to_glib_none().0);
                (xlib.XSetClassHint)(connection as *mut _, surface.xid(), &mut class);
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_cannot_break_out_of_the_exec_line() {
        let arguments = crate::launch::open_app_arguments("com.x", "A $(rm) `x` 50%");
        assert_eq!(
            exec_line(Path::new("/opt/Open DeX/opendex"), &arguments),
            r#""/opt/Open DeX/opendex" "--open-app" "com.x" "--name" "A \\$(rm) \\`x\\` 50%%""#
        );
    }

    #[test]
    fn an_entry_names_its_window() {
        let shortcut = Shortcut { target: Path::new("/usr/bin/opendex"), arguments: "--open-app com.whatsapp --name \"W\"", icon: None, app_id: None, title: "WhatsApp (Telefon)" };
        let text = entry(&shortcut, Some("com.whatsapp"), true);
        assert!(text.contains("\nStartupWMClass=opendex-com.whatsapp\n") && text.ends_with("NoDisplay=true\n"), "{text}");
    }

    #[test]
    fn files_with_spaces_are_one_argument() {
        assert!(send_script(Path::new("/usr/bin/opendex")).contains("exec '/usr/bin/opendex' --send ${NAUTILUS_SCRIPT_SELECTED_FILE_PATHS:-"));
    }
}
