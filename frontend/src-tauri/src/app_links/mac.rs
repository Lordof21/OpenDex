// A phone app as a Mac app: a tiny bundle that asks OpenDeX to open it (`opendex://open-app/…`). In ~/Applications/OpenDeX it is
// found by Spotlight and Launchpad and can be kept in the Dock. A window of OpenDeX itself cannot take another identity on macOS.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

use super::Shortcut;

pub const SHORTCUT: &str = "app";
/// In every bundle written here, so nothing else is ever deleted.
const MARK: &str = "com.opendex.phone-app.";

pub fn start_folder(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().home_dir().map_err(|e| e.to_string())?.join("Applications").join("OpenDeX"))
}

/// "Open With › OpenDeX" is declared in Info.plist (CFBundleDocumentTypes) and always there: nothing to write.
pub fn send_to_paths(_app: &AppHandle, _title: &str) -> Vec<PathBuf> {
    Vec::new()
}

pub fn delete(path: &Path) {
    let ours = std::fs::read_to_string(path.join("Contents/Info.plist")).is_ok_and(|text| text.contains(MARK));
    if ours {
        let _ = std::fs::remove_dir_all(path);
    }
}

fn xml(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn info_plist(package: &str, title: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>{MARK}{package}</string>
<key>CFBundleName</key><string>{title}</string>
<key>CFBundleDisplayName</key><string>{title}</string>
<key>CFBundleExecutable</key><string>open</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
"#,
        package = package.replace('_', "-"),
        title = xml(title),
    )
}

/// An `.icns` holding one PNG of 256×256 ("ic08").
fn icns(png: &[u8]) -> Vec<u8> {
    let mut out = b"icns".to_vec();
    out.extend_from_slice(&(16 + png.len() as u32).to_be_bytes());
    out.extend_from_slice(b"ic08");
    out.extend_from_slice(&(8 + png.len() as u32).to_be_bytes());
    out.extend_from_slice(png);
    out
}

pub fn write_shortcut(path: &Path, shortcut: &Shortcut) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let launch = crate::launch::parse(&crate::launch::split(shortcut.arguments));
    let Some(crate::launch::Launch::OpenApp { package, name }) = launch else {
        return Err("not an app shortcut".into());
    };
    let write = || -> std::io::Result<()> {
        let contents = path.join("Contents");
        std::fs::create_dir_all(contents.join("MacOS"))?;
        std::fs::create_dir_all(contents.join("Resources"))?;
        std::fs::write(contents.join("Info.plist"), info_plist(&package, shortcut.title))?;
        // The address holds no quote: the package is checked, the name is percent-encoded.
        let program = contents.join("MacOS").join("open");
        std::fs::write(&program, format!("#!/bin/sh\nexec /usr/bin/open '{}'\n", crate::launch::app_url(&package, &name)))?;
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755))?;
        if let Some(png) = shortcut.icon.map(|icon| icon.with_extension("png")).and_then(|png| std::fs::read(png).ok()) {
            std::fs::write(contents.join("Resources/icon.icns"), icns(&png))?;
        }
        Ok(())
    };
    write().map_err(|e| e.to_string())
}

pub fn search_file(folder: &Path, stem: &str, _package: &str) -> PathBuf {
    folder.join(format!("{stem}.{SHORTCUT}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_written_app_is_ours_and_only_ours_is_deleted() {
        let dir = std::env::temp_dir().join(format!("opendex-app-{}", std::process::id()));
        let path = dir.join("A & B (Telefon).app");
        let arguments = crate::launch::open_app_arguments("com.x_y.z", "A & B");
        write_shortcut(&path, &Shortcut { target: Path::new("/x"), arguments: &arguments, icon: None, app_id: None, title: "A & B" }).unwrap();
        let script = std::fs::read_to_string(path.join("Contents/MacOS/open")).unwrap();
        assert!(script.contains("'opendex://open-app/com.x_y.z?name=A%20%26%20B'"), "{script}");
        assert!(std::fs::read_to_string(path.join("Contents/Info.plist")).unwrap().contains("com.opendex.phone-app.com.x-y.z"));
        let other = dir.join("Other.app");
        std::fs::create_dir_all(other.join("Contents")).unwrap();
        std::fs::write(other.join("Contents/Info.plist"), "<plist/>").unwrap();
        delete(&path);
        delete(&other);
        assert!(!path.exists() && other.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_icns_states_its_length() {
        let out = icns(&[7; 10]);
        assert_eq!(u32::from_be_bytes(out[4..8].try_into().unwrap()) as usize, out.len());
    }
}
