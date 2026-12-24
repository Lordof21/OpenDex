// OpenDeX on the Windows taskbar: the menu of a right click (Jump List: tasks and the recent phone apps) and the unread
// badge of an app window's button. The page says what to show; nothing here decides.

use serde::Deserialize;
use tauri::AppHandle;
#[cfg(not(target_os = "linux"))]
use tauri::Manager;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod mac;

#[cfg(windows)]
const BADGE_SIDE: u32 = 32;
const RECENT_MAX: usize = 6;

#[derive(Deserialize, Clone)]
pub struct RecentApp {
    package: String,
    name: String,
}

/// The menu's words, in the interface's language.
#[derive(Deserialize, Clone)]
pub struct JumpLabels {
    #[cfg_attr(not(windows), allow(dead_code))] // only a Jump List has a heading
    recent: String,
    dex: String,
    panel: String,
    screenshot: String,
}

/// One entry of the menu: what it says, what it starts the program with, whose icon it wears.
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub title: String,
    pub arguments: String,
    pub package: Option<String>,
}

fn tasks(labels: &JumpLabels) -> Vec<Entry> {
    [
        (&labels.dex, crate::launch::DEX_FLAG),
        (&labels.panel, crate::launch::PANEL_FLAG),
        (&labels.screenshot, crate::launch::SCREENSHOT_FLAG),
    ]
    .into_iter()
    .map(|(title, flag)| Entry { title: title.clone(), arguments: flag.to_string(), package: None })
    .collect()
}

fn recent_entries(apps: &[RecentApp]) -> Vec<Entry> {
    apps.iter()
        .filter(|a| crate::app_links::is_package(&a.package))
        .take(RECENT_MAX)
        .map(|a| Entry {
            title: if a.name.trim().is_empty() { a.package.clone() } else { a.name.clone() },
            arguments: crate::launch::open_app_arguments(&a.package, &a.name),
            package: Some(a.package.clone()),
        })
        .collect()
}

#[tauri::command]
pub fn set_jump_list(app: AppHandle, labels: JumpLabels, recent: Vec<RecentApp>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let icons = |package: &str| crate::app_links::icon_file(&app, package);
        com::write(&exe, &labels.recent, &recent_entries(&recent), &tasks(&labels), &icons).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let entries: Vec<Entry> = recent_entries(&recent).into_iter().chain(tasks(&labels)).collect();
        #[cfg(target_os = "macos")]
        mac::set_menu(&app, entries);
        #[cfg(target_os = "linux")]
        linux::set_menu(&app, &entries)?;
        Ok(())
    }
}

/// The unread count on an app window's taskbar button; none or 0 takes it away. Windows shows the page's own drawing (32×32 RGBA),
/// a Linux dock the number on that app's icon, macOS the sum of all windows on the one icon OpenDeX has in the Dock.
#[tauri::command(async)]
pub fn set_window_badge(app: AppHandle, label: String, package: String, count: u32, rgba: Option<Vec<u8>>) -> Result<(), String> {
    if !label.starts_with("os-window-") {
        return Err("invalid window".into());
    }
    #[cfg(windows)]
    {
        let image = match rgba {
            Some(pixels) if pixels.len() == (BADGE_SIDE * BADGE_SIDE * 4) as usize => {
                Some(tauri::image::Image::new_owned(pixels, BADGE_SIDE, BADGE_SIDE))
            }
            Some(_) => return Err("invalid badge".into()),
            None => None,
        };
        let window = app.get_webview_window(&label).ok_or("no window")?;
        window.set_overlay_icon(image).map_err(|e| e.to_string())?;
        let _ = (package, count);
    }
    #[cfg(target_os = "linux")]
    {
        let _ = (app, rgba);
        if crate::app_links::is_package(&package) {
            linux::set_badge(&package, count)?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        static COUNTS: std::sync::Mutex<std::collections::BTreeMap<String, u32>> = std::sync::Mutex::new(std::collections::BTreeMap::new());
        let _ = (package, rgba);
        let total: u32 = {
            let mut counts = COUNTS.lock().unwrap();
            counts.insert(label, count);
            counts.retain(|label, _| app.get_webview_window(label).is_some());
            counts.values().sum()
        };
        if let Some(main) = app.get_webview_window("main") {
            main.set_badge_count((total > 0).then_some(i64::from(total))).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(windows)]
mod com {
    use std::path::{Path, PathBuf};

    use windows::core::{Interface, Result, HSTRING, PCWSTR};
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::StructuredStorage::{PropVariantChangeType, PROPVARIANT, PVCHF_DEFAULT};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink};

    use super::Entry;

    fn link(exe: &Path, entry: &Entry, icon: Option<PathBuf>) -> Result<IShellLinkW> {
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(&HSTRING::from(exe))?;
            link.SetArguments(&HSTRING::from(entry.arguments.as_str()))?;
            link.SetIconLocation(&HSTRING::from(icon.as_deref().unwrap_or(exe)), 0)?;
            // A menu entry shows its title property, not a file name.
            let store: IPropertyStore = link.cast()?;
            let source = PROPVARIANT::from(entry.title.as_str());
            let mut title = PROPVARIANT::default();
            PropVariantChangeType(&mut title, &source, PVCHF_DEFAULT, VT_LPWSTR)?;
            store.SetValue(&PKEY_Title, &title)?;
            store.Commit()?;
            Ok(link)
        }
    }

    /// Arguments of the entries the user removed from the menu: Windows refuses a list that brings them back.
    fn removed_arguments(removed: &IObjectArray) -> Vec<String> {
        let count = unsafe { removed.GetCount() }.unwrap_or(0);
        (0..count)
            .filter_map(|i| unsafe { removed.GetAt::<IShellLinkW>(i) }.ok())
            .filter_map(|item| {
                let mut text = [0u16; 1024];
                unsafe { item.GetArguments(&mut text) }.ok()?;
                let end = text.iter().position(|&c| c == 0).unwrap_or(text.len());
                Some(String::from_utf16_lossy(&text[..end]))
            })
            .collect()
    }

    fn collection(
        exe: &Path,
        entries: &[Entry],
        icons: &dyn Fn(&str) -> Option<PathBuf>,
    ) -> Result<IObjectCollection> {
        let items: IObjectCollection = unsafe { CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)? };
        for entry in entries {
            let icon = entry.package.as_deref().and_then(icons);
            let link = link(exe, entry, icon)?;
            unsafe { items.AddObject(&link)? };
        }
        Ok(items)
    }

    pub fn write(
        exe: &Path,
        recent_title: &str,
        recent: &[Entry],
        tasks: &[Entry],
        icons: &dyn Fn(&str) -> Option<PathBuf>,
    ) -> Result<()> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let list: ICustomDestinationList = CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
            let mut slots = 0u32;
            let removed: IObjectArray = list.BeginList(&mut slots)?;
            let removed = removed_arguments(&removed);
            let kept: Vec<Entry> = recent.iter().filter(|e| !removed.contains(&e.arguments)).cloned().collect();
            if !kept.is_empty() {
                let items = collection(exe, &kept, icons)?;
                // Refused when the user turned recent items off in Windows: the tasks still go in.
                let _ = list.AppendCategory(PCWSTR(HSTRING::from(recent_title).as_ptr()), &items.cast::<IObjectArray>()?);
            }
            list.AddUserTasks(&collection(exe, tasks, icons)?.cast::<IObjectArray>()?)?;
            list.CommitList()
        }
    }

    #[cfg(test)]
    pub fn delete() {
        unsafe {
            if let Ok(list) = CoCreateInstance::<_, ICustomDestinationList>(&DestinationList, None, CLSCTX_INPROC_SERVER) {
                let _ = list.DeleteList(PCWSTR::null());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn labels() -> JumpLabels {
        JumpLabels { recent: "Recent".into(), dex: "DeX".into(), panel: "Panel".into(), screenshot: "Shot".into() }
    }

    #[test]
    fn lists_only_real_packages_and_at_most_six() {
        let mut apps: Vec<RecentApp> = (0..9).map(|i| RecentApp { package: format!("com.a.b{i}"), name: format!("A{i}") }).collect();
        apps.insert(0, RecentApp { package: "bad one".into(), name: "x".into() });
        let entries = recent_entries(&apps);
        assert_eq!(entries.len(), 6);
        assert_eq!(entries[0].title, "A0");
        assert_eq!(entries[0].arguments, "--open-app com.a.b0 --name \"A0\"");
        assert_eq!(tasks(&labels()).iter().map(|e| e.arguments.as_str()).collect::<Vec<_>>(), ["--dex", "--panel", "--screenshot"]);
    }

    #[cfg(windows)]
    #[test]
    fn windows_accepts_the_menu() {
        let exe = std::env::current_exe().unwrap();
        let recent = recent_entries(&[RecentApp { package: "com.whatsapp".into(), name: "WhatsApp".into() }]);
        com::write(&exe, "Recent", &recent, &tasks(&labels()), &|_| None).unwrap();
        com::delete(); // the test program's own list, not the app's
    }
}
