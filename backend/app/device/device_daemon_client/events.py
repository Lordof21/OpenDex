"""DeviceDaemonClient, what the daemon pushes: event dispatch, the media cache, in-process subscribers."""
from __future__ import annotations

import asyncio
import contextlib
from typing import TYPE_CHECKING, Any
from collections.abc import Callable

if TYPE_CHECKING:
    pass

from ..media_state import carry_over_art, is_stale_media_event
from .constants import (
    _CACHED_EVENTS, _LIVE_MEDIA_STATES, _MAX_AUTH_RESPAWNS, _JUST_PLAYED_S, _PUSHED_EVENTS, _RECENT_MEDIA_S,
    _SUBSCRIBER_EVENTS, log,
)
from .wire import _payload


class EventsMixin:
    async def _dispatch_event(self, data: dict[str, Any]) -> None:
        """Dispatches incoming daemon events to internal cache and EventBus."""
        evt_type = data.get("type")
        self._unanswered = 0                       # whatever it says, it is there

        # 1. Media update
        if evt_type == "media_update":
            if is_stale_media_event(self.last_media_state, data):
                # Geç kalmış olay (ör. yarışan iki anlık görüntüden eskisi) yenisini ezmemeli. Bu dalın altındaki
                # RPC yanıt eşleştirmesi yine çalışır (bekleyen çağıran takılmaz).
                log.debug(
                    "🎵 [MediaUpdate:STALE] seq=%s < last=%s atlandı", data.get("seq"), self.last_media_state.get("seq"),
                )
            else:
                await self._ingest_media_update(data)

        # 2. Focus update
        elif evt_type == "focus_update":
            await self._events.emit(
                "device_task_focused",
                display_id=data.get("displayId", 0),
                package=data.get("package", ""),
                activity=data.get("activity", ""),
                task_id=data.get("taskId", -1),
            )

        # 3. Volumes / hardware toggles / battery / task snapshots
        elif evt_type in _CACHED_EVENTS:
            attr, event = _CACHED_EVENTS[evt_type]
            setattr(self, attr, data)
            await self._events.emit(event, **_payload(data))

        # 3b. One-shot listener events (task removed, display added/removed)
        elif evt_type in _PUSHED_EVENTS:
            await self._events.emit(_PUSHED_EVENTS[evt_type], **_payload(data))

        # 3c. Notification / thermal pushes → their owners only (see _SUBSCRIBER_EVENTS)
        elif evt_type in _SUBSCRIBER_EVENTS:
            if evt_type == "notifications_update":
                self.last_notifications = data
                self.notification_listener = bool(data.get("ok"))
            elif evt_type == "thermal_update":
                self.thermal_listener = bool(data.get("push", self.thermal_listener))
            if "req_id" not in data:  # an RPC's reply goes to its caller only (it applies the result itself)
                await self._notify_subscribers(evt_type, data)

        # 3d. The phone panel (display 0): only the daemon's change push (no req_id) is news for subscribers — the device
        #     profile follows the user's display size. A `display_get` reply goes to its caller only.
        elif evt_type == "display_update":
            if data.get("ok") and str(data.get("id", 0)) == "0" and "req_id" not in data:
                await self._notify_subscribers(evt_type, data)

        # 3e. Handshake (only a daemon started with our token sends these; see daemon_auth)
        elif evt_type == "auth_required":
            await self._answer_challenge(data.get("nonce"))
        elif evt_type == "auth_failed":
            self._auth_rejections += 1
            self._respawn_for_auth = self._auth_rejections < _MAX_AUTH_RESPAWNS
            if self._auth_rejections >= _MAX_AUTH_RESPAWNS:
                log.error(
                    "❌ [OpenDexDaemon] The daemon rejected our key %d times, even after being restarted with it — "
                    "device shell commands stay on adb until this is resolved (is the jar on the phone older than this "
                    "backend? Rebuild with `py backend/java/build.py`).", self._auth_rejections,
                )
            else:
                log.warning("⚠️ [OpenDexDaemon] The daemon rejected our key (started with another one?) — restarting it.")

        # 4. Greeting — cache the daemon's advertised version/capabilities so a
        # skewed jar (old device, new backend or vice versa) shows up as a log
        # line instead of a silent timeout on whatever command is missing.
        elif evt_type == "greeting":
            proven = self._check_greeting_proof(data)  # raises UnverifiedDaemonError for an impostor
            self._awaiting_greeting = False
            self._auth_rejections = 0
            self._respawn_for_auth = False
            self._shell_losses = 0
            self._shell_suspended_until = 0.0
            self.daemon_version = data.get("version")
            self.daemon_capabilities = set(data.get("capabilities", []))
            self._clock_model.reset()              # maybe another phone (or a rebooted one): another clock
            if not proven:
                # No mutual handshake took place (a daemon without a key — an older jar — or one that merely CLAIMS the
                # capabilities): it is never trusted with a command that may carry a secret.
                self.daemon_capabilities -= {"auth", "shell"}
            self.daemon_build = data.get("build")
            self.notification_listener = bool(data.get("notification_listener"))
            self.thermal_listener = bool(data.get("thermal_listener"))
            log.info(
                "⚡ [OpenDexDaemon] Connected to device daemon on 127.0.0.1:%d (v%s, bildirim dinleyici=%s, termal "
                "dinleyici=%s)",
                self._port,
                self.daemon_version,
                "açık" if self.notification_listener else "yok",
                "açık" if self.thermal_listener else "yok",
            )
            if self._restart_if_stale():
                return
            for expected in ("media_action", "get_focus"):
                if expected not in self.daemon_capabilities:
                    log.warning(
                        "[OpenDexDaemon] Daemon greeting is missing expected capability '%s' "
                        "(version=%s) — device jar may be stale.",
                        expected,
                        self.daemon_version,
                    )
            if "shell" not in self.daemon_capabilities:
                log.info(
                    "[OpenDexDaemon] This daemon (v%s) cannot run shell commands (older jar, or started without a key) — "
                    "device shell commands use adb. Rebuild with `py backend/java/build.py`.", self.daemon_version,
                )
            # Every (re)connect — a new daemon process has none of the previous one's in-memory state (e.g.
            # per-app audio captures), so owners of such state re-establish it from here.
            await self._events.emit(
                "device_daemon_connected",
                version=self.daemon_version,
                capabilities=sorted(self.daemon_capabilities),
                # The daemon's own truth about a panel it blanked (None: jar predates the screen fail-safe).
                screen_blanked=data.get("screen_blanked"),
            )

        # Always route RPC responses matched by req_id
        if "req_id" in data:
            req_id = data["req_id"]
            fut = self._pending_responses.get(req_id)
            if fut is not None and not fut.done():
                fut.set_result(data)
            else:
                log.debug("[OpenDexDaemon] Dropped response for unknown/late req_id=%s", req_id)

    async def _ingest_media_update(self, data: dict[str, Any]) -> None:
        """Medya anlık görüntüsünü önbelleğe alır ve tüm istemcilere yayar. Kapak yalnızca AYNI şarkı için taşınır
        (media_state.carry_over_art): yeni şarkının kapağı gelmediyse boş kalır ve `art_ready=false` ile bildirilir."""
        carry_over_art(self.last_media_state, data)
        self._note_media_activity(data)

        # ── Medya Debug Logları ───────────────────────────────────────────
        prev = self.last_media_state
        new_title = data.get("title", "")
        new_artist = data.get("artist", "")
        new_pos = data.get("position_ms", data.get("position", 0))
        new_play = data.get("is_playing", False)
        new_pkg = data.get("package", "")
        prev_title = prev.get("title", "")
        prev_play = prev.get("is_playing", None)

        # Yeni parça başladı?
        if new_title and new_title != prev_title:
            # What is playing is the user's listening history: the log says a track changed, not which one.
            log.debug(
                "🎵 [MediaUpdate:TRACK_CHANGE] başlık=%d sanatçı=%d karakter (pkg=%s pos=%dms art_ready=%s)",
                len(new_title or ""), len(new_artist or ""), new_pkg, new_pos or 0, data.get("art_ready"),
            )
        # Play/Pause durumu değişti?
        elif prev_play is not None and new_play != prev_play:
            state_label = "▶ PLAYING" if new_play else "⏸ PAUSED"
            log.debug(
                "🎵 [MediaUpdate:PLAY_STATE] %s (pkg=%s pos=%dms)",
                state_label, new_pkg, new_pos or 0,
            )
        elif data.get("active"):
            # Rutin pozisyon güncellemesi — sadece aktif ise logla
            log.debug("🎵 [MediaUpdate:TICK] pos=%dms is_playing=%s pkg=%s", new_pos or 0, new_play, new_pkg)
        # ── /Medya Debug Logları ──────────────────────────────────────────

        self.last_media_state = data
        self.last_media_at = self._clock()
        await self._events.emit("device_media_update", **_payload(data))

    async def _sessions_of(self, package: str) -> list[dict[str, Any]] | None:
        """The media sessions of ``package`` as the phone reports them RIGHT NOW (`media_get`; the pushed cache is the fallback
        when that read fails). [] — it has none. None: unknown (no daemon, unreadable session list): callers that would destroy
        something on "no" must treat unknown as unknown, not as "no session" (the daemon's own contract: `active:false` +
        `error` is "could not read", never "nothing plays")."""
        if not package or not self.is_connected:
            return None
        snapshot: dict[str, Any] | None = None
        with contextlib.suppress(Exception):
            snapshot = await self.refresh_media()
        if snapshot is None:
            snapshot = self.last_media_state
        if snapshot.get("error"):
            return None
        sessions = snapshot.get("sessions")
        if not isinstance(sessions, list):
            # `active:false` without an error is the daemon's promise that the phone has no media session at all.
            sessions = [snapshot] if snapshot.get("active") else []
        wanted = package.lower()
        return [s for s in sessions if isinstance(s, dict) and str(s.get("package", "")).lower() == wanted]

    def _note_media_activity(self, data: dict[str, Any]) -> None:
        """Remembers when each package was last seen playing / buffering / paused, from every snapshot (pushed or read)."""
        sessions = data.get("sessions")
        if not isinstance(sessions, list):
            sessions = [data] if data.get("active") else []
        now = self._clock()
        for s in sessions:
            if isinstance(s, dict) and s.get("package") and (s.get("is_playing") is True or s.get("state") in _LIVE_MEDIA_STATES):
                name = str(s["package"]).lower()
                self._media_live_at[name] = now
                playing = s.get("is_playing") is True or s.get("state") == "PLAYING"
                # BUFFERING goes on from playing, it is no playing of its own: a PAUSED video brought to the front loads for an
                # instant (field log 2026-12-24 18:24:02: PAUSED, BUFFERING, PAUSED in 0.3 s) and was then taken for a playing one.
                if playing or (s.get("state") == "BUFFERING"
                               and now - self._media_playing_at.get(name, float("-inf")) <= _JUST_PLAYED_S):
                    self._media_playing_at[name] = now

    async def holds_media_session(self, package: str) -> bool | None:
        """Does ``package`` hold a live media session — playing, buffering or PAUSED? A paused video is still a session: its page,
        position and queue live in the app's process. None: unknown.

        A session that reads STOPPED but was playing / paused a moment ago counts too: an app moving to another display
        stops its player for an instant (2026-10-27 19:51: YouTube, playing in the background, read STOPPED 0.7 s after
        PLAYING while its window opened — the guard saw "no session" and the density restart killed the video)."""
        sessions = await self._sessions_of(package)
        if sessions is None:
            return None
        if any(s.get("is_playing") is True or s.get("state") in _LIVE_MEDIA_STATES for s in sessions):
            return True
        live_at = self._media_live_at.get(package.lower())
        return bool(sessions) and live_at is not None and self._clock() - live_at <= _RECENT_MEDIA_S

    async def media_paused(self, package: str) -> bool:
        """True only when ``package`` surely has PAUSED media: nothing plays, nothing was seen playing in the last ``_JUST_PLAYED_S``
        (a move or a new audio route pauses a player that is meant to go on), and a session is paused — or was a moment ago: a
        move leaves it STOPPED for an instant."""
        sessions = await self._sessions_of(package)
        if not sessions or any(s.get("is_playing") is True or s.get("state") in ("PLAYING", "BUFFERING") for s in sessions):
            return False
        now, name = self._clock(), package.lower()
        if now - self._media_playing_at.get(name, float("-inf")) <= _JUST_PLAYED_S:
            return False
        return any(s.get("state") == "PAUSED" for s in sessions) or now - self._media_live_at.get(name, float("-inf")) <= _RECENT_MEDIA_S

    @property
    def task_push(self) -> bool:
        """The daemon's TaskStackListener is live (task/focus changes are pushed, not polled)."""
        return self.supports("task_events") and bool(self.last_tasks_state.get("push"))

    @property
    def notification_push(self) -> bool:
        """The daemon's notification listener is live: notifications are pushed, nothing polls `dumpsys notification`."""
        return self.supports("notification_events") and self.notification_listener

    @property
    def thermal_push(self) -> bool:
        """The daemon's thermal status listener is live: nothing polls `dumpsys thermalservice`."""
        return self.supports("thermal_events") and self.thermal_listener

    # ------------------------------------------------------------------ in-process subscribers (see _SUBSCRIBER_EVENTS)

    def subscribe(self, event_type: str, callback: Callable[[dict[str, Any]], Any]) -> Callable[[], None]:
        """Registers `callback(payload)` for a pushed notification/thermal event; returns the unsubscribe function."""
        self._subscribers.setdefault(event_type, []).append(callback)

        def unsubscribe() -> None:
            with contextlib.suppress(ValueError):
                self._subscribers.get(event_type, []).remove(callback)

        return unsubscribe

    async def _notify_subscribers(self, event_type: str, data: dict[str, Any]) -> None:
        for callback in list(self._subscribers.get(event_type, [])):
            try:
                result = callback(data)
                if asyncio.iscoroutine(result):
                    await result
            except Exception:  # noqa: BLE001 — one subscriber must not break the stream
                log.exception("[OpenDexDaemon] %s subscriber failed", event_type)
