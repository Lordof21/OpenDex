// OpenDeX native shell (Tauri, system webview, ~10MB binary).
//
// The main window is the DeX desktop: its panels are DOM elements, the shell only provides the frame, the taskbar
// presence and the system tray. Beside it there are the tray quick panel (flyout.rs) and the popped-out app windows.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_links;
mod arrival;
mod capture;
#[cfg(not(windows))]
mod clipboard;
mod desktop;
mod file_dialog;
mod files;
mod flyout;
mod gpu;
mod open_place;
#[cfg(not(windows))]
mod hotkeys;
mod launch;
#[cfg(any(not(windows), test))]
#[cfg_attr(windows, allow(dead_code))]
mod login_item;
mod pip_edges;
mod pip_ghost;
mod platform;
mod pointer;
mod presence;
mod remote;
mod restart;
#[cfg(unix)]
mod shell_link;
#[cfg(windows)]
mod run_key;
mod sidecar;
mod standby;
mod start;
mod texts;
mod taskbar;
mod tray;
mod webview_memory;
mod win_toasts;
mod window_icon;

use tauri::Manager;

fn main() {
    #[cfg(target_os = "linux")]
    if std::env::args().nth(1).as_deref() == Some(remote::REMOTE_FLAG) {
        return remote::become_remote();
    }
    app_links::claim_shell_identity(); // before the first window exists
    #[cfg(target_os = "linux")]
    platform::prefer_x11();
    // Before anything can create a webview: the user's graphics-card choice becomes a WebView2 switch (gpu.rs).
    gpu::apply_saved_preference();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if launch::parse(&args).is_some() {
        launch::allow_foreground(); // OpenDeX may already be running: it opens the window, this process hands over its turn
    }
    let builder = tauri::Builder::default();
    #[cfg(not(windows))]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());
    builder
        // First: a second launch hands its request (an app shortcut, "Send to") to the running app, or just brings it
        // forward (it may be sitting in the tray).
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let args = args.get(1..).unwrap_or_default();
            if start::is_quiet(args) {
                return; // the start with the system, and OpenDeX is already there
            }
            if standby::active() {
                standby::wake(app, args.to_vec());
            } else if !launch::receive(app, args) {
                desktop::show(app, None);
            }
        }))
        .manage(flyout::FlyoutState::default())
        .manage(app_links::AppWindows::default())
        .manage(launch::LaunchQueue::default())
        .manage(presence::Presence::default())
        .manage(capture::Recordings::default())
        .plugin(window_icon::init())
        .plugin(pip_edges::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Warn)
                .build(),
        )
        // The webview obtains the backend's API token over IPC (apiToken.js), never over HTTP.
        // File manager: the shell token + native pickers (files.rs) — the only way a PC path outside the roots is vouched for.
        .invoke_handler(tauri::generate_handler![
            platform::platform_info,
            webview_memory::webview_memory_level,
            pip_ghost::pip_ghost_show,
            pip_ghost::pip_ghost_hide,
            gpu::gpu_preference,
            gpu::set_gpu_preference,
            restart::restart_app,
            pointer::primary_button_down,
            pip_edges::pip_frame_flush,
            sidecar::api_token,
            files::fs_shell_token,
            files::fs_pick_folder,
            files::fs_pick_files,
            file_dialog::file_dialog_show,
            file_dialog::file_dialog_ask,
            file_dialog::file_dialog_fill,
            file_dialog::file_dialog_hide,
            file_dialog::file_dialog_enabled,
            file_dialog::set_file_dialog_enabled,
            flyout::flyout_show,
            flyout::flyout_hide,
            desktop::show_desktop,
            desktop::hide_desktop,
            desktop::desktop_visible,
            desktop::user_busy,
            desktop::set_close_action,
            desktop::close_ack,
            desktop::quit_app,
            desktop::quit_ack,
            desktop::finish_quit,
            desktop::cancel_quit,
            desktop::reveal_for_question,
            desktop::bring_to_front,
            launch::take_launches,
            app_links::save_app_icon,
            app_links::create_app_shortcut,
            app_links::sync_app_search,
            app_links::set_send_to,
            app_links::identify_app_window,
            presence::set_panic_hotkey,
            presence::set_show_hotkey,
            texts::set_shell_texts,
            open_place::open_network_settings,
            open_place::open_log_folder,
            win_toasts::win_toast_show,
            win_toasts::win_toast_remove,
            win_toasts::win_toast_clear,
            win_toasts::win_toasts_enabled,
            win_toasts::win_toasts_open_settings,
            capture::save_screenshot,
            capture::recording_start,
            capture::recording_append,
            capture::recording_finish,
            capture::capture_folders,
            capture::capture_pick_folder,
            capture::capture_reset_folder,
            capture::capture_reveal,
            taskbar::set_jump_list,
            taskbar::set_window_badge,
            remote::ensure_remote,
            remote::remote_autostart,
            remote::set_remote_autostart,
            standby::standby_hotkey,
            standby::standby_wake,
            standby::standby_exit,
            standby::standby_close_panel,
            standby::standby_phone,
            start::start_options,
            start::set_start_option,
            tray::set_tray_note
        ])
        .setup(move |app| {
            texts::load(app.handle());
            tray::build_tray(app)?;
            #[cfg(not(windows))]
            {
                clipboard::init();
                shell_link::serve(app.handle());
            }
            sidecar::init(app.handle());
            app_links::remove_send_to(app.handle()); // a "Send to" entry left by a run that was killed
            app_links::refresh_shortcuts(app.handle());
            win_toasts::init(app.handle());
            start::init(app.handle());
            remote::init(app.handle());
            if start::starts_quietly(&args) {
                standby::begin(app.handle());
                return Ok(());
            }
            sidecar::spawn_backend(app.handle().clone());
            standby::open_windows(app.handle())?;
            // The main window starts hidden (tauri.conf.json): started from an app shortcut it stays in the tray.
            if launch::receive(app.handle(), &args) {
                launch::show_if_not_taken(app.handle());
            } else if let Some(main) = app.get_webview_window("main") {
                main.show()?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                app_links::release_window(window);
            }
            match window.label() {
                "main" => desktop::on_window_event(window, event),
                flyout::LABEL => flyout::on_window_event(window, event),
                standby::PANEL => standby::on_window_event(window, event),
                _ => {}
            }
            // Only the MAIN window ends the app. The PiP windows (`os-window-*`, `ws-pip-*`) are opened and closed all the time; their
            // `Destroyed` used to shut the backend down too (in the packaged app a closing PiP killed the backend).
            if let tauri::WindowEvent::Destroyed = event {
                if ends_the_app(window.label()) {
                    app_links::remove_send_to(window.app_handle());
                    win_toasts::clear_now();
                    sidecar::shutdown_backend(window.app_handle());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running OpenDeX")
        .run(|_app, event| {
            // macOS: a click on the Dock icon while no window is open, an app shortcut, "Open With".
            #[cfg(target_os = "macos")]
            match &event {
                tauri::RunEvent::Reopen { has_visible_windows: false, .. } => {
                    if standby::active() {
                        standby::wake(_app, Vec::new());
                    } else {
                        desktop::show(_app, None);
                    }
                }
                tauri::RunEvent::Opened { urls } => launch::receive_urls(_app, urls),
                _ => {}
            }
            // In standby every window is gone on purpose; only an explicit exit (with a code) ends the process.
            if let tauri::RunEvent::ExitRequested { api, code: None, .. } = event {
                if standby::active() {
                    api.prevent_exit();
                }
            }
        });
}

/// Whether the destruction of the window with this label ends the app (and so the backend). Only the main window does:
/// every other window is a PiP the user opens and closes while the app keeps running.
fn ends_the_app(label: &str) -> bool {
    label == "main"
}

#[cfg(test)]
mod tests {
    use super::ends_the_app;

    #[test]
    fn only_the_main_window_ends_the_app() {
        assert!(ends_the_app("main"));
        assert!(!ends_the_app("os-window-35f2cd806d7f"));
        assert!(!ends_the_app("ws-pip-task1"));
    }
}
