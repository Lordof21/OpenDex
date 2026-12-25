// System tray: a left click opens the quick panel (flyout.rs), a right click a short menu.

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Wry,
};

use crate::{desktop, flyout, standby, texts::text, window_icon};

pub const ID: &str = "opendex";

/// The right-click menu while OpenDeX runs (standby.rs swaps in its own).
pub fn running_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let panel = MenuItem::with_id(app, "panel", text("panel"), true, None::<&str>)?;
    let dex = MenuItem::with_id(app, "dex", text("dex"), true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", text("settings"), true, None::<&str>)?;
    let wait = MenuItem::with_id(app, "wait", text("wait"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", text("quit"), true, None::<&str>)?;
    Menu::with_items(app, &[&panel, &dex, &settings, &wait, &quit])
}

/// Which phone is connected, or nothing: what the icon says when the mouse rests on it.
#[tauri::command]
pub fn set_tray_note(app: AppHandle, note: Option<String>) {
    let note: String = note.unwrap_or_default().chars().filter(|c| !c.is_control()).take(80).collect();
    if let Some(tray) = app.tray_by_id(ID).filter(|_| !standby::active()) {
        let _ = tray.set_tooltip(Some(if note.is_empty() { "OpenDeX" } else { &note }));
    }
}

pub fn build_tray(app: &App) -> tauri::Result<()> {
    let menu = running_menu(app.handle())?; // on Linux the only thing a click on the icon opens
    let mut tray = TrayIconBuilder::with_id(ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("OpenDeX")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "panel" => flyout::show(app),
            "dex" => desktop::show(app, None),
            "settings" => desktop::show(app, Some("settings")),
            "wait" => desktop::request_quit(app, true),
            "quit" => desktop::request_quit(app, false),
            "wake" => standby::wake(app, Vec::new()),
            "exit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                if standby::active() {
                    standby::toggle_panel(tray.app_handle(), rect);
                } else {
                    flyout::toggle(tray.app_handle(), rect);
                }
            }
        });
    // Without an icon Windows draws an empty, unclickable-looking slot.
    if let Some(icon) = window_icon::tray_image(app.handle()) {
        tray = tray.icon(icon).icon_as_template(cfg!(target_os = "macos"));
    }
    tray.build(app)?;
    #[cfg(windows)]
    window_icon::follow_theme(app.handle());
    Ok(())
}
