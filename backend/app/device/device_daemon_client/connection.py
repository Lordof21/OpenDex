"""DeviceDaemonClient, the connection: spawn on the phone, socket, handshake, reconnect, health check."""
from __future__ import annotations

import asyncio
import contextlib
import json
import shlex
import time
from typing import TYPE_CHECKING, Any
from collections.abc import Awaitable, Callable

if TYPE_CHECKING:
    pass

from ...config import get_settings
from ...events import cancel_and_wait, close_writer, spawn_background
from .. import daemon_auth, tools_jar
from ..tools_jar import DEVICE_TOOLS_JAR
from .constants import (
    HEALTH_CHECK_ATTEMPTS, HEALTH_CHECK_INTERVAL_S, STARTUP_WINDOW_S, _DAEMON_SOCKET_NAME,
    _HANDSHAKE_TIMEOUT_S, _MAX_AUTH_RESPAWNS, _DEAD_AFTER_PINGS, _PING_TIMEOUT_S, _RECONNECT_AFTER_LOSS_S, _conn_log_limiter, log,
)
from .wire import UnverifiedDaemonError


class ConnectionMixin:
    @property
    def is_connected(self) -> bool:
        """The socket is open AND the daemon has greeted us (so any handshake is behind us and commands are read)."""
        return self._writer is not None and not self._writer.is_closing() and not self._awaiting_greeting

    async def start(self, serial: str) -> None:
        """Starts the on-device daemon (if needed) and connects the persistent TCP stream."""
        if self._running and self._serial == serial and self.is_connected:
            return

        await self.stop()
        self._serial = serial
        self._running = True
        self._stale_restart_done = False
        self._startup_deadline = self._clock() + STARTUP_WINDOW_S

        log.info("🔌 [OpenDexDaemon] Starting daemon service for serial=%s on port=%d", serial, self._port)
        self._listen_task = asyncio.create_task(self._connection_supervisor(), name=f"daemon-sup-{serial}")

    async def stop(self, kill_remote: bool = False) -> None:
        """Closes the socket and cancels background connection tasks."""
        self._running = False
        if kill_remote and self.is_connected and self._writer:
            with contextlib.suppress(Exception):
                self._writer.write(b"quit\n")
                await self._writer.drain()
                await asyncio.sleep(0.05)

        await cancel_and_wait(self._listen_task)
        self._listen_task = None

        await self._close_socket()
        if kill_remote and self._serial and self._adb:
            with contextlib.suppress(Exception):
                await self._adb.shell_direct("pkill -f OpenDexDaemon", serial=self._serial, timeout_s=2.0)

        self._serial = None
        self._daemon_known_running = False
        self.notification_listener = self.thermal_listener = False
        log.debug("🔌 [OpenDexDaemon] Stopped (kill_remote=%s).", kill_remote)

    _unanswered = 0                                # pings in a row

    async def _close_socket(self) -> None:
        self._unanswered = 0
        self._awaiting_greeting = False
        self._challenge = None
        writer, self._writer, self._reader = self._writer, None, None
        self._reject_pending_responses()
        if writer is not None:
            await close_writer(writer)

    def _reject_pending_responses(self) -> None:
        """Fails every in-flight RPC immediately once the socket is known dead,
        instead of letting each one sit out its own 3.5-4.5s timeout — the
        caller already knows the connection is gone by the time this runs."""
        self._shared_reads.clear()                 # what one connection answered says nothing about the next
        if not self._pending_responses:
            return
        pending = list(self._pending_responses.items())
        self._pending_responses.clear()
        for req_id, fut in pending:
            if not fut.done():
                fut.set_exception(ConnectionError(f"[OpenDexDaemon] socket closed while awaiting req_id={req_id}"))

    async def _ensure_daemon_spawned(self, serial: str) -> None:
        """Ensures adb port forward and spawns the daemon via nohup app_process if not running.
        Skips pgrep check if daemon was already confirmed running (fast-path after first connect).
        """
        try:
            await self._adb.forward(self._port, _DAEMON_SOCKET_NAME, serial=serial)
        except Exception as exc:
            # Not connecting is the safe answer. If the port is held by another program (adb says "address already in
            # use"), whatever we connected to would be that program — and would be sent our commands.
            raise ConnectionError(
                f"adb forward tcp:{self._port} did not succeed — not connecting; another program may hold the port ({exc})"
            ) from exc

        # Fast-path: skip pgrep if we already know the daemon is running
        if self._daemon_known_running and not self._respawn_for_auth:
            return

        # 2. Check if daemon process is already running on device. These three commands (probe, kill, spawn) are the
        # daemon's own lifecycle: they go through adb itself, never through the daemon — it is not there yet, or it is
        # what is being killed (and `pkill -f` run by the daemon's own shell would match that shell as well).
        is_running = False
        if not self._respawn_for_auth:
            try:
                pids = await self._adb.shell_direct("pgrep -f OpenDexDaemon", serial=serial, timeout_s=2.0)
                if pids and any(line.strip().isdigit() for line in pids.strip().splitlines()):
                    is_running = True
                    self._daemon_known_running = True
                    log.debug("[OpenDexDaemon:DIAG] Found running OpenDexDaemon PID(s): %s", pids.strip().replace("\n", ", "))
            except Exception as exc:
                log.debug("[OpenDexDaemon:DIAG] pgrep check error: %s", exc)

        if is_running:
            return

        # The daemon is gone and about to be replaced: the one moment a phone-side fix that restarts adbd costs nothing
        # (usb_stability). adbd's restart may take the adb forward with it — set it up again.
        if self.before_spawn is not None:
            with contextlib.suppress(Exception):
                if await self.before_spawn(serial):
                    await self._adb.forward(self._port, _DAEMON_SOCKET_NAME, serial=serial)

        # 3. Clean up any stale process before spawning (for an auth respawn: the one that rejected our answer — it was
        # started with another token, e.g. before the token file was replaced).
        with contextlib.suppress(Exception):
            await self._adb.shell_direct("pkill -f OpenDexDaemon", serial=serial, timeout_s=2.0)
            await asyncio.sleep(0.2)

        # 4. Spawn daemon via nohup app_process so it survives adb shell session termination
        log.info("🚀 [OpenDexDaemon] Spawning daemon process on device...")
        try:
            await self._adb.shell_direct(
                self._spawn_command(), serial=serial, timeout_s=3.0, stdin=self._spawn_stdin(),
            )
            await asyncio.sleep(0.5)
        except Exception as exc:
            if _conn_log_limiter.should_log("daemon_spawn_failed"):
                log.warning("⚠️ [OpenDexDaemon] Starting the daemon on the device failed: %s", exc)
        self._daemon_known_running = True
        self._respawn_for_auth = False

    def _spawn_command(self) -> str:
        """The daemon's launch line. With a key, the line reads it from STDIN into the daemon's environment
        (`_spawn_stdin`): the key is then in no command line at all — not in adb.exe's argv on this PC, which any program
        of the user can list, and not in `sh -c`'s on the phone. `read` runs in the foreground (inside the `&` list it
        would be handed /dev/null), and an empty read aborts: a daemon that is meant to authenticate must never start
        without its key and silently leave an open socket. Without a key the daemon starts the way it always did
        (unauthenticated socket, no shell)."""
        app = shlex.quote(f"-Dopendex.app={get_settings().PHONE_APP_PACKAGE}")    # Companion.java
        launch = (
            f"CLASSPATH={DEVICE_TOOLS_JAR} nohup app_process {app} / "
            f"com.opendex.tools.OpenDexDaemon {_DAEMON_SOCKET_NAME} > /data/local/tmp/opendex-daemon.log 2>&1 < /dev/null &"
        )
        if not self._token:
            return launch
        return f'IFS= read -r T; [ -n "$T" ] || exit 1; {daemon_auth.TOKEN_ENV}="$T" {launch}'

    def _spawn_stdin(self) -> str | None:
        """What the launch line reads: the key and a line break (never logged by Adb)."""
        return f"{self._token}\n" if self._token else None

    async def _connection_supervisor(self) -> None:
        """Supervises socket connection with automatic reconnect and backoff."""
        backoff = 1.0
        _consecutive_fails = 0
        while self._running:
            serial = self._serial
            if not serial:
                break

            try:
                await self._ensure_daemon_spawned(serial)
                log.debug("[OpenDexDaemon:DIAG] Connecting to 127.0.0.1:%d...", self._port)
                # limit=4MB: prevents LimitOverrunError on large greeting/event payloads
                self._reader, self._writer = await asyncio.wait_for(
                    asyncio.open_connection("127.0.0.1", self._port, limit=4 * 1024 * 1024), timeout=2.0
                )
                self._awaiting_greeting = True

                lines_read = await self._listen_stream()
                await self._close_socket()
                await self._notify_subscribers("daemon_lost", {})   # idle loops that waited on the push wake up now
                
                # Daemon stream ended — reset running flag so next iteration verifies process via pgrep/spawn
                self._daemon_known_running = False

                if self._auth_rejections:
                    # Our answer was refused: the next round replaces the daemon (_ensure_daemon_spawned), up to
                    # _MAX_AUTH_RESPAWNS times; beyond that wait long instead of hammering a daemon that cannot be fixed.
                    wait = 1.0 if self._auth_rejections < _MAX_AUTH_RESPAWNS else 30.0
                    await asyncio.sleep(wait)
                elif lines_read == 0:
                    _consecutive_fails += 1
                    key = "daemon_immediate_eof"
                    if _conn_log_limiter.should_log(key):
                        log.warning(
                            "⚠️ [OpenDexDaemon] Immediate socket EOF (daemon not ready on device), retrying in %.1fs (x%d)",
                            backoff, _consecutive_fails,
                        )
                    await asyncio.sleep(backoff)
                    backoff = min(backoff * 1.5, 5.0)
                else:
                    # A daemon that WAS serving us and is gone (adbd restarted on a screen lock / cable change and took it
                    # along): its replacement is spawned at once — every second here is a second without the phone's push.
                    backoff = 1.0
                    _consecutive_fails = 0
                    await asyncio.sleep(_RECONNECT_AFTER_LOSS_S)
            except asyncio.CancelledError:
                log.debug("[OpenDexDaemon:DIAG] Connection supervisor task cancelled")
                break
            except Exception as exc:
                self._daemon_known_running = False
                _consecutive_fails += 1
                key = f"daemon_conn_fail_{type(exc).__name__}"
                if _conn_log_limiter.should_log(key):
                    log.warning(
                        "⚠️ [OpenDexDaemon] Connection failed (%s: %s), retrying in %.1fs (x%d)",
                        type(exc).__name__, exc, backoff, _consecutive_fails,
                    )
                await self._close_socket()
                await self._notify_subscribers("daemon_lost", {})
                await asyncio.sleep(backoff)
                backoff = min(backoff * 1.5, 5.0)

    async def _listen_stream(self) -> int:
        """Reads incoming newline-delimited JSON events from the daemon. Returns number of lines read."""
        assert self._reader is not None
        lines_read = 0
        while self._running:
            try:
                # Until the greeting a silent daemon is a dead end; afterwards silence is normal (events are pushed).
                line_bytes = await asyncio.wait_for(
                    self._reader.readline(), timeout=_HANDSHAKE_TIMEOUT_S if self._awaiting_greeting else None
                )
            except TimeoutError:
                raise ConnectionError(f"no greeting from the daemon within {_HANDSHAKE_TIMEOUT_S:.0f}s") from None
            if not line_bytes:
                if lines_read > 0:
                    log.warning("🔌 [OpenDexDaemon] Socket EOF (daemon disconnected after %d events)", lines_read)
                break

            lines_read += 1
            line = line_bytes.decode("utf-8", errors="replace").strip()
            if not line:
                continue

            try:
                data = json.loads(line)
            except json.JSONDecodeError as err:
                log.debug("[OpenDexDaemon:DIAG] Malformed JSON from daemon (%s): %s", err, line[:80])
                continue

            log.debug("[OpenDexDaemon:IN] %s", data.get("type", "unknown"))
            try:
                await self._dispatch_event(data)
            except UnverifiedDaemonError:
                raise  # not a hiccup in one event: this connection must end
            except Exception as exc:
                log.warning("[OpenDexDaemon] Error dispatching event %s: %s", data.get("type"), exc)
        return lines_read

    async def _answer_challenge(self, nonce: object) -> None:
        """Proves we hold the daemon's key — one line, an HMAC of its nonce — and hands it a nonce of our own, for the
        proof it owes us in its greeting. The key itself is never sent."""
        writer = self._writer
        if writer is None:
            return
        if not self._token or not daemon_auth.is_nonce(nonce):
            if _conn_log_limiter.should_log("daemon_no_key"):
                log.error("❌ [OpenDexDaemon] The daemon asks for a key we cannot answer with — it will drop the connection.")
            return
        client_nonce = daemon_auth.new_nonce()
        self._challenge = (client_nonce, nonce)
        writer.write((daemon_auth.answer_line(self._token, nonce, client_nonce) + "\n").encode("ascii"))
        await writer.drain()

    def _check_greeting_proof(self, data: dict[str, Any]) -> bool:
        """True when the greeting carries the daemon's proof of the key for the challenge we answered; False when no
        challenge took place on this connection (a daemon without a key). Raises when we DID challenge and the proof is
        missing or wrong: the peer answered our authentication but cannot prove it is the daemon."""
        challenge, self._challenge = self._challenge, None
        if challenge is None or not self._token:
            return False
        client_nonce, server_nonce = challenge
        if daemon_auth.proof_is_valid(self._token, client_nonce, server_nonce, data.get("auth_proof")):
            return True
        if _conn_log_limiter.should_log("daemon_unverified"):
            log.error(
                "❌ [OpenDexDaemon] The peer on 127.0.0.1:%d did not prove that it holds the daemon key — refusing to "
                "use it. Another program on this PC may be listening on that port, or the jar on the phone is older "
                "than this backend (rebuild with `py backend/java/build.py`).", self._port,
            )
        raise UnverifiedDaemonError("the peer on the daemon port did not prove it holds the daemon key")

    async def wait_ready(self, serial: str) -> bool:
        """True once the daemon serves `serial`. It waits only inside the startup window that start() opens — once per
        start — so a phone that never gets a daemon (older jar, no key) costs its callers that window once, not on every
        call. For the loops whose adb fallback must not run before the daemon had its chance: the daemon's push replaces
        them, and a poll that ran first would be repeated by the daemon's own snapshot a moment later."""
        while not self.serves(serial):
            if not self._running or self._serial != serial or self._clock() >= self._startup_deadline:
                return False
            await asyncio.sleep(0.05)
        return True

    async def health_check(
        self,
        serial: str,
        *,
        attempts: int = HEALTH_CHECK_ATTEMPTS,
        interval_s: float = HEALTH_CHECK_INTERVAL_S,
        on_attempt: Callable[[int], Awaitable[None]] | None = None,
    ) -> float | None:
        """Docker-style health check of the daemon start() is bringing up: up to `attempts` tries, each given
        `interval_s` to see the daemon serve `serial` and answer a ping. Returns the round trip in ms (healthy), or None
        (unhealthy: the caller carries on through adb; the supervisor keeps reconnecting in the background and every
        subsystem moves to the daemon once it greets us). `on_attempt(n)` is told before each try (the boot screen shows
        it). A daemon without `ping` (an older jar) is healthy once it serves the device."""
        for attempt in range(1, max(1, attempts) + 1):
            if on_attempt is not None:
                await on_attempt(attempt)
            deadline = self._clock() + interval_s
            while not self.serves(serial):
                if not self._running or self._serial != serial:
                    return None  # stopped / rebound meanwhile: nothing to wait for
                if self._clock() >= deadline:
                    break
                await asyncio.sleep(0.05)
            else:
                if not self.supports("ping"):
                    return 0.0
                rtt = await self.ping()
                if rtt is not None:
                    return rtt
                # Connected but silent: the rest of this try's interval, then the next one.
                while self._clock() < deadline and self._running:
                    await asyncio.sleep(0.05)
        return None

    def supports(self, capability: str) -> bool:
        return self.is_connected and capability in self.daemon_capabilities

    async def ping(self) -> float | None:
        """Round trip to the daemon in ms — the control socket rides the same adb transport as everything else, so this IS
        the link's latency, measured without starting a process. None when not connected / no answer."""
        if not self.supports("ping"):
            return None
        started = time.perf_counter()
        writer = self._writer
        resp = await self._send_rpc_full("ping", "ping", timeout=_PING_TIMEOUT_S, quiet=True)
        if not resp or resp.get("type") != "pong":
            self._unanswered += 1
            if self._unanswered >= _DEAD_AFTER_PINGS and writer is not None and writer is self._writer and not writer.is_closing():
                # The socket ends at adb on this PC, so it stays open when the line behind it has died: every request would wait out
                # its own time limit. Closed, the supervisor connects anew.
                log.warning("⚠️ [OpenDexDaemon] %d ping üst üste yanıtsız — bağlantı yenileniyor", self._unanswered)
                self._unanswered = 0
                writer.close()
            return None
        self._unanswered = 0
        return round((time.perf_counter() - started) * 1000, 1)

    # ------------------------------------------------------------------ stale daemon

    @staticmethod
    def _expected_build() -> str | None:
        return tools_jar.local_md5()

    def _restart_if_stale(self) -> bool:
        """A daemon started from an older jar keeps its bytecode until it exits (it only idles out after 5 min without
        clients). Once per start(): ask it to quit — the supervisor respawns it from the jar now on the phone."""
        if not self._running or not self._serial or self._stale_restart_done:
            return False
        expected = self._expected_build()
        if not expected or self.daemon_build == expected:
            return False
        self._stale_restart_done = True
        log.warning(
            "[OpenDexDaemon] Telefondaki daemon eski derlemeyi çalıştırıyor (build=%s, beklenen=%s) — yeniden başlatılıyor",
            (self.daemon_build or "yok")[:8], expected[:8],
        )
        self._daemon_known_running = False
        spawn_background(self._quit_remote(), "daemon-stale-restart")
        return True

    async def _quit_remote(self) -> None:
        writer = self._writer
        if writer is None or writer.is_closing():
            return
        with contextlib.suppress(Exception):
            writer.write(b"quit\n")
            await writer.drain()
