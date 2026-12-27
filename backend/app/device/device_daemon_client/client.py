"""DeviceDaemonClient: its state, assembled with the mixins that hold its methods."""
from __future__ import annotations

import asyncio
import time
from typing import TYPE_CHECKING, Any
from collections.abc import Awaitable, Callable

if TYPE_CHECKING:
    from ..adb import Adb
    from ...events import EventBus

from .. import daemon_auth
from ..device_clock import DeviceClockModel
from .constants import (
    DEFAULT_DAEMON_PORT,
)
from .audio import AudioMixin
from .connection import ConnectionMixin
from .device import DeviceMixin
from .events import EventsMixin
from .rpc import RpcMixin
from .shell import ShellMixin
from .tasks import TasksMixin


class DeviceDaemonClient(
    ConnectionMixin, RpcMixin, EventsMixin, ShellMixin, TasksMixin, AudioMixin, DeviceMixin,
):
    """Production-grade async TCP client for the on-device OpenDeX Daemon (opendex-tools.jar).

    Eliminates periodic shell polling (dumpsys) by providing:
      1. Real-time Task & Display focus notifications (replaces 1.0s dumpsys loops).
      2. Push-based MediaSession updates (replaces slow ART app_process invocations).
      3. Sub-millisecond RPC for playback controls (play, pause, next, prev, seek).
    """

    def __init__(
        self,
        adb: Adb,
        events: EventBus,
        port: int = DEFAULT_DAEMON_PORT,
        token: str | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._adb = adb
        self._events = events
        self._port = port
        # The per-install secret (daemon_auth). Given to the daemon at spawn and used to answer its challenge. Without
        # one (a bare client in a test) the daemon is started without a token: unauthenticated socket, no shell.
        if token is not None and not daemon_auth.is_valid_token(token):
            raise ValueError("daemon token must be 64 hex digits")
        self._token = token
        self._clock = clock

        self._serial: str | None = None
        self._startup_deadline = 0.0
        self._reader: asyncio.StreamReader | None = None
        self._writer: asyncio.StreamWriter | None = None
        self._listen_task: asyncio.Task | None = None
        self._running = False

        # In-memory fast cache
        self.last_media_state: dict[str, Any] = {"active": False}
        self.last_media_at: float | None = None  # when it was received: its positions are that old
        self.last_volumes_state: dict[str, Any] = {"ok": False, "streams": []}
        self.last_hardware_states: dict[str, Any] = {"ok": False, "states": {}}
        self.last_battery_state: dict[str, Any] = {"ok": False, "level": 100}
        self.last_tasks_state: dict[str, Any] = {"ok": False, "tasks": []}
        # The phone panel (display 0) as its apps see it — density/size, PhoneDisplay.java. Refreshed by every
        # `display_get` reply and by the daemon's push when the user changes "Display size" / "Smallest width".
        # package (lower case) → when it was last seen playing / buffering / paused (holds_media_session)
        self._media_live_at: dict[str, float] = {}
        self._media_playing_at: dict[str, float] = {}   # the same, playing / buffering only (media_paused)

        # Set to True after first successful spawn to skip pgrep on reconnects
        self._daemon_known_running: bool = False
        # Awaited with the serial right before a missing daemon is spawned; returns True when it restarted adbd.
        self.before_spawn: Callable[[str], Awaitable[bool]] | None = None

        # Populated from the daemon's "greeting" on connect (see _dispatch_event).
        self.daemon_version: str | None = None
        self.daemon_capabilities: set[str] = set()
        self.daemon_build: str | None = None
        # The push sources live in the connected daemon process (a refused listener = its owner keeps polling).
        self.notification_listener = False
        self.thermal_listener = False
        # A daemon still running bytecode older than the jar on the phone is restarted once per start().
        self._stale_restart_done = False
        self.last_notifications: dict[str, Any] = {"ok": False, "items": []}
        self._subscribers: dict[str, list[Callable[[dict[str, Any]], Any]]] = {}

        # The handshake: a daemon with a token first sends a challenge, and reads NOTHING but the answer until it has
        # passed — a command written in that window would be taken for a (wrong) answer and cost the connection. So the
        # socket counts as connected only once the greeting (which follows a good answer) has arrived.
        self._awaiting_greeting = False
        self._auth_rejections = 0
        self._respawn_for_auth = False
        # (client nonce, server nonce) of the challenge we answered on THIS connection: the greeting that follows must
        # carry the daemon's proof for exactly that pair (mutual authentication — daemon_auth).
        self._challenge: tuple[str, str] | None = None

        # Shell-command routing (see run_shell): a lost reply suspends it for a while.
        self._shell_suspended_until = 0.0
        self._shell_losses = 0

        # RPC response waiters, keyed by the "#<id>" the daemon echoes back in its
        # response (see _send_rpc_full) — NOT a "resolve whichever is pending" guess.
        self._pending_responses: dict[str, asyncio.Future[dict[str, Any]]] = {}
        self._next_req_id = 0
        # command -> [its reply (pending while it is being asked), when the reply came]: see rpc._shared_read
        self._shared_reads: dict[str, list[Any]] = {}

        # The phone's monotonic clock in this process's perf_counter terms ("İkisi" timing; see clock_estimate).
        self._clock_model = DeviceClockModel()
        self._clock_refresh: asyncio.Task | None = None
