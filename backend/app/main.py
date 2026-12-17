"""Application composition root — where every part is wired together.

Startup order (each step depends on the previous one):
  1. logging_config.setup()
  2. settings_db.init()                 → SQLite schema ready
  3. device bootstrap (background)      → list/wait, ANDROID_ID, profile probe,
                                          thermal + connection supervisor
Shutdown (finally block, never skipped):
  window_manager.close_all() → app_audio.shutdown() → session_audio.stop_session_audio()
  → thermal_monitor.stop() → connection_supervisor.stop()

The server must come up with NO device attached (the UI then shows QR pairing),
so device binding runs as a supervised background task, not inline in lifespan.
"""
from __future__ import annotations

import logging

from .api import auth as api_auth
from .bootstrap.context import AppContext
from .bootstrap.factory import _load_daemon_token, create_app, lifespan
from .bootstrap.process_guard import _is_own_backend_image, _kill_stale_process_on_port
from .bootstrap.transport import TransportSwitchError
from .config import get_settings
from .lifecycle import register_server

__all__ = ["AppContext", "TransportSwitchError", "create_app", "lifespan", "run", "_is_own_backend_image", "_load_daemon_token"]

log = logging.getLogger(__name__)


def run() -> None:
    import uvicorn

    settings = get_settings()
    _kill_stale_process_on_port(settings.HTTP_PORT)
    # A direct callable reference, not the string "app.main:create_app": the
    # string form makes uvicorn re-import the module by name at startup,
    # which PyInstaller's static import analysis (used to decide what a
    # frozen build bundles) cannot see through — a onefile sidecar build
    # would start, then fail with ModuleNotFoundError the moment uvicorn
    # tried that import from inside the frozen bundle. Passing the function
    # itself is equivalent here (no --reload, no multiple workers — the only
    # cases that actually require the string/re-import form) and works
    # identically in both the plain `python -m app.main` and frozen-exe paths.
    try:
        config = uvicorn.Config(
            create_app,
            factory=True,
            host=settings.HTTP_HOST,
            port=settings.HTTP_PORT,
            log_level=settings.LOG_LEVEL.lower(),
            timeout_graceful_shutdown=2,
            # /ws/video, /ws/audio(/{id}) only ever send (server → client), so this bounds /ws/input and /ws/events:
            # small JSON control messages, except one real outlier — a clipboard paste (/ws/input's "clipboard"
            # message), which is arbitrary, uncapped text. The default (16 MB) would just let a client make the
            # backend allocate; settings.WS_MAX_MESSAGE_BYTES keeps a much smaller but still paste-safe ceiling.
            ws_max_size=settings.WS_MAX_MESSAGE_BYTES,
            server_header=False,
        )
        server = uvicorn.Server(config)
        register_server(server)  # POST /api/system/shutdown and the parent watch stop it gracefully
        server.run()
    except api_auth.RemoteBindRefused as exc:
        log.error("🔐 [Auth] %s", exc)
        raise SystemExit(2) from exc


if __name__ == "__main__":
    run()
