// System tray: a left click opens the quick panel (flyout.rs), a right click a short menu.

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App,
};

use crate::{desktop, flyout};

pub fn build_tray(app: &App) -> tauri::Result<()> {
    let panel = MenuItem::with_id(app, "panel", "Paneli aç", true, None::<&str>)?;
    let dex = MenuItem::with_id(app, "dex", "DeX'e geç", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Ayarlar", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "OpenDeX'ten çık", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&panel, &dex, &settings, &quit])?;

    let mut tray = TrayIconBuilder::new()
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("OpenDeX")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "panel" => flyout::show(app),
            "dex" => desktop::show(app, None),
            "settings" => desktop::show(app, Some("settings")),
            "quit" => desktop::request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                flyout::toggle(tray.app_handle(), rect);
            }
        });
    // Without an icon Windows draws an empty, unclickable-looking slot.
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
