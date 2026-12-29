// Python backend as a Tauri sidecar.
//
// spawn_backend: starts the bundled FastAPI process, captures stdout/stderr
// into the app log; if the sidecar dies unexpectedly it is restarted, each time after a longer pause.
// shutdown_backend: asks the backend to end itself (POST /api/system/shutdown)
// so its lifespan cleanup runs (windows close, the phone's scrcpy servers and
// virtual displays stop) and kills it only when it does not end in time — a
// kill is TerminateProcess / SIGKILL and skips that cleanup. If this shell
// dies without asking, the backend notices its OPENDEX_PARENT_PID is gone and
// ends itself the same way (backend/app/lifecycle.py).

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

pub struct BackendProcess(pub Mutex<Option<CommandChild>>);

// The app is quitting: a backend that ends now must not be restarted, and a second shutdown call is a no-op.
static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);
// The sidecar we started has ended (its Terminated event arrived).
static EXITED: AtomicBool = AtomicBool::new(false);
// Started because the last phone turned up (arrival.rs): the backend may then try the way it came last.
static FOR_PHONE: AtomicBool = AtomicBool::new(false);
// Counts the starts that the user asked for: a restart that still waits from before belongs to none of them.
static RUN: AtomicU64 = AtomicU64::new(0);
// Pauses before the restarts in a row, in seconds; the last one stays. One that has run for STABLE begins the row anew.
const PAUSES_S: [u64; 5] = [0, 2, 5, 15, 60];
const STABLE: Duration = Duration::from_secs(300);
// Long enough for the backend's own cleanup (closing windows, stopping the phone's servers); then it is killed.
const GRACEFUL_EXIT: Duration = Duration::from_secs(20);
// Where the backend listens (backend/app/config.py HTTP_PORT, frontend/src/lib/apiToken.js).
const BACKEND_ADDR: &str = "127.0.0.1:8710";

pub fn init(app: &AppHandle) {
    app.manage(BackendProcess(Mutex::new(None)));
}

/// Starting again after a shutdown that did not end the app (standby.rs).
pub fn rearm(for_phone: bool) {
    FOR_PHONE.store(for_phone, Ordering::SeqCst);
    RUN.fetch_add(1, Ordering::SeqCst);
    SHUTTING_DOWN.store(false, Ordering::SeqCst);
}

fn is_backend_alive() -> bool {
    if let Ok(addr) = BACKEND_ADDR.parse::<SocketAddr>() {
        TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
    } else {
        false
    }
}

pub fn spawn_backend(app: AppHandle) {
    if cfg!(debug_assertions) {
        let dev_msg = "[sidecar] DEV modu aktif: Backend sidecar (.exe) calistirilmiyor. Terminaldeki 'python -m app.main' kullaniliyor (127.0.0.1:8710).".to_string();
        log::info!("{dev_msg}");
        let _ = app.emit("backend-log", &dev_msg);
        return;
    }

    if is_backend_alive() {
        let active_msg = "[sidecar] Port 8710 zaten aktif (harici backend bulundu). Sidecar .exe calistirilmiyor.".to_string();
        log::info!("{active_msg}");
        let _ = app.emit("backend-log", &active_msg);
        return;
    }

    spawn_backend_attempt(app, 0);
}

fn pause_before(restart: usize) -> Duration {
    Duration::from_secs(PAUSES_S[restart.min(PAUSES_S.len() - 1)])
}

/// On a thread of its own, because it waits. While another program holds the port nothing is started, but it is not the end either.
fn restart_later(app: AppHandle, restarts: usize) {
    let run = RUN.load(Ordering::SeqCst);
    std::thread::spawn(move || loop {
        std::thread::sleep(pause_before(restarts));
        if SHUTTING_DOWN.load(Ordering::SeqCst) || RUN.load(Ordering::SeqCst) != run {
            return;
        }
        if !is_backend_alive() {
            return spawn_backend_attempt(app, restarts + 1);
        }
        std::thread::sleep(Duration::from_secs(5));
    });
}

/// Where the backend writes its logs: beside its own program on Windows (backend/app/logging_config.py), the system's place for
/// logs elsewhere. In a development run on Windows the folder is the repository's, which this does not know.
pub fn log_folder(app: &AppHandle) -> Option<std::path::PathBuf> {
    if cfg!(windows) {
        std::env::current_exe().ok()?.parent().map(|dir| dir.join("logs"))
    } else {
        app.path().app_log_dir().ok()
    }
}

/// `restarts`: how many there have been in a row.
fn spawn_backend_attempt(app: AppHandle, restarts: usize) {
    if is_backend_alive() {
        log::info!("[sidecar] Port 8710 zaten aktif. Sidecar calistirilmiyor.");
        return;
    }

    let start_msg = format!("[sidecar] Attempting to spawn backend sidecar (restarts={restarts})");
    log::info!("{start_msg}");
    let _ = app.emit("backend-log", &start_msg);

    let sidecar = match app.shell().sidecar("opendex-backend") {
        Ok(s) => s,
        Err(err) => {
            let warn_msg = format!("[sidecar ERROR] Sidecar binary lookup failed: {err}");
            log::warn!("{warn_msg}");
            let _ = app.emit("backend-error", &warn_msg);
            return;
        }
    };

    // The backend watches this PID and ends itself when the shell is gone without asking (crash, Task Manager).
    let mut sidecar = sidecar.env("OPENDEX_PARENT_PID", std::process::id().to_string());
    if FOR_PHONE.load(Ordering::SeqCst) {
        sidecar = sidecar.env("OPENDEX_RETURNING", "1");
    }
    // Off Windows the bundle keeps its resources apart from its programs, and neither place may be written to.
    if cfg!(not(windows)) {
        if let Ok(resources) = app.path().resource_dir() {
            sidecar = sidecar.env("OPENDEX_VENDOR_DIR", resources.join("vendor"));
        }
        if let Some(logs) = log_folder(&app) {
            sidecar = sidecar.env("OPENDEX_LOG_DIR", logs);
        }
    }
    let (mut rx, child) = match sidecar.spawn() {
        Ok(pair) => pair,
        Err(err) => {
            let warn_msg = format!("[sidecar ERROR] Sidecar spawn failed: {err}");
            log::warn!("{warn_msg}");
            let _ = app.emit("backend-error", &warn_msg);
            return;
        }
    };
    let _ = app.emit(
        "backend-log",
        "[sidecar] Backend process spawned successfully",
    );

    if let Some(state) = app.try_state::<BackendProcess>() {
        *state.0.lock().unwrap() = Some(child);
    }
    EXITED.store(false, Ordering::SeqCst);

    let handle = app.clone();
    let started = Instant::now();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(line) | CommandEvent::Stderr(line) => {
                    let text = String::from_utf8_lossy(&line).trim_end().to_string();
                    log::info!("[backend] {}", text);
                    let _ = handle.emit("backend-log", format!("[backend] {}", text));
                }
                CommandEvent::Terminated(status) => {
                    let term_msg = format!(
                        "[sidecar] Backend process exited with code {:?}",
                        status.code
                    );
                    EXITED.store(true, Ordering::SeqCst);
                    if SHUTTING_DOWN.load(Ordering::SeqCst) {
                        log::info!("{term_msg} (app quitting)");
                        break;
                    }
                    log::warn!("{term_msg}");
                    let _ = handle.emit("backend-error", &term_msg);

                    restart_later(handle.clone(), if started.elapsed() >= STABLE { 0 } else { restarts });
                    break;
                }
                _ => {}
            }
        }
    });
}

pub fn shutdown_backend(app: &AppHandle) {
    if SHUTTING_DOWN.swap(true, Ordering::SeqCst) {
        return; // tray "quit" already did it; the window's Destroyed event comes after
    }
    let Some(state) = app.try_state::<BackendProcess>() else {
        return;
    };
    if state.0.lock().unwrap().is_none() {
        return; // not ours: dev mode, or a backend that was already running
    }
    // A sidecar that already ended may have left the port to another program: it must not be sent the token.
    if !EXITED.load(Ordering::SeqCst) && request_shutdown(app) {
        let deadline = Instant::now() + GRACEFUL_EXIT;
        while !EXITED.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    // The guard is a temporary of the `if let` scrutinee; taking the child first drops it before `state` does.
    let child = state.0.lock().unwrap().take();
    if let Some(child) = child {
        if !EXITED.load(Ordering::SeqCst) {
            log::warn!("[sidecar] Backend did not end in time — killing it");
            let _ = child.kill();
        }
    }
}

/// The backend's own cleanup would close the phone's password-less port with nobody to ask. A restart is not leaving: it stays.
pub fn keep_phone_port_through_restart(app: &AppHandle) {
    let _ = post(app, "/api/device/tcpip/exit-choice", r#"{"close":false}"#);
}

/// True when the backend accepted the request to end (202) — it is then ending itself.
fn request_shutdown(app: &AppHandle) -> bool {
    post(app, "/api/system/shutdown", "") == Some(202)
}

/// POST with the API token over a plain loopback socket (no HTTP client dependency). The HTTP status, if any.
fn post(app: &AppHandle, path: &str, body: &str) -> Option<u16> {
    let token = api_token(app.clone())?;
    let addr = BACKEND_ADDR.parse::<SocketAddr>().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(500)).ok()?;
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: {BACKEND_ADDR}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut status = [0u8; 12]; // "HTTP/1.1 202"
    stream.read_exact(&mut status).ok()?;
    std::str::from_utf8(&status[9..12]).ok()?.parse().ok()
}

/// The backend's per-user API token (backend/app/api/auth.py): `~/.opendex/api-token`, written with mode 0600 by
/// the backend on its first start. Read at call time — the file may not exist yet while the sidecar is booting, and
/// the boot splash asks again once `/api/health` answers. In the desktop build the token never travels over HTTP.
#[tauri::command]
pub fn api_token(app: AppHandle) -> Option<String> {
    let path = app
        .path()
        .home_dir()
        .ok()?
        .join(".opendex")
        .join("api-token");
    let text = std::fs::read_to_string(path).ok()?;
    let token = text.trim();
    if token.is_empty() {
        None
    } else {
        Some(token.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pauses_grow_and_the_last_one_stays() {
        let pauses: Vec<u64> = (0..7).map(|restart| pause_before(restart).as_secs()).collect();
        assert_eq!(pauses, [0, 2, 5, 15, 60, 60, 60]);
    }
}
