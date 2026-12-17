// System tray: a left click opens the quick panel (flyout.rs), a right click a short menu.

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Wry,
};

use crate::{desktop, flyout, standby};

pub const ID: &str = "opendex";

/// The right-click menu while OpenDeX runs (standby.rs swaps in its own).
pub fn running_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let panel = MenuItem::with_id(app, "panel", "Paneli aç", true, None::<&str>)?;
    let dex = MenuItem::with_id(app, "dex", "DeX'e geç", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Ayarlar", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "OpenDeX'ten çık", true, None::<&str>)?;
    Menu::with_items(app, &[&panel, &dex, &settings, &quit])
}

pub fn build_tray(app: &App) -> tauri::Result<()> {
    let menu = running_menu(app.handle())?;
    let mut tray = TrayIconBuilder::with_id(ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("OpenDeX")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "panel" => flyout::show(app),
            "dex" => desktop::show(app, None),
            "settings" => desktop::show(app, Some("settings")),
            "quit" => desktop::request_quit(app),
            "wake" => standby::wake(app, Vec::new()),
            "exit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                // While OpenDeX is off the icon IS the start button (its tooltip says so).
                if standby::active() {
                    standby::wake(tray.app_handle(), Vec::new());
                } else {
                    flyout::toggle(tray.app_handle(), rect);
                }
            }
        });
    // Without an icon Windows draws an empty, unclickable-looking slot.
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
