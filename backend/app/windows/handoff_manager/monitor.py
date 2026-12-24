"""HandoffManager, noticing a move nobody asked us for: focus events, pump ends and the watchdog loop."""
from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

from ...device import device_queries
from ...events import spawn_background
from ...logging_config import window_logger
from ...telemetry import markers as load_markers
from ..mirror_packages import is_internal_package, is_launcher_package

if TYPE_CHECKING:
    from ..window_manager import WindowSession

from .common import log


def _lock_being_answered(s: "WindowSession") -> bool:
    """The window's app lock is being answered (window_lifecycle_coordinator.wait_for_app_lock_unlock). "Kilidi telefonda aç" puts the
    lock's page on the phone's screen, so the unlocked app shows up THERE for a moment and the waiter brings it to the window. Taken
    for a handoff, that moment sent the app back to the phone right behind the waiter's move (field log 2026-12-24 00:05:03.859:
    moved to display 315 at 03.973, back to display 0 at 04.159)."""
    waiters = getattr(s, "applock_waiters", 0)
    return isinstance(waiters, int) and waiters > 0


class MonitorMixin:
    def _watched_sessions(self) -> list["WindowSession"]:
        """Windows whose app can wander to the phone: real apps (not our pseudo-windows, not a launcher), streaming.
        A frozen window (minimized, or waiting to be rebuilt after a link drop) or a closing window has no live display,
        so its app being on the phone is not a handoff."""
        return [
            s for s in list(self._sessions.values())
            if not (is_internal_package(s.state.package) or is_launcher_package(s.state.package))
            and not s.state.minimized and not s.state.frozen and getattr(s, "closing", False) is not True
        ]

    async def _observe(
        self,
        s: "WindowSession",
        *,
        on_phone: bool,
        on_vd: bool,
        serial: str | None,
        source: str,
        task_id: str | int | None = None,
    ) -> None:
        """ONE observation of where `s`'s app is showing — from a focus event (`source="display0"`) or the dumpsys
        watchdog (`source="watchdog"`). Both paths used to carry their own copy of this decision."""
        pkg = s.state.package
        if on_phone and not on_vd and _lock_being_answered(s):
            log.debug("🛡️ [HANDOFF IGNORED] %s kilidi açılıyor; uygulamayı pencereye bekleyici alacak (kaynak=%s)", pkg, source)
            return
        if s.state.workspace_id == "eco":
            if self.is_package_held(pkg):
                return      # a drop being healed, a transport switch, a move of our own: not the user's doing
            if on_phone and not on_vd and not s.state.handoff_to_phone and self._on_eco_member_on_phone is not None:
                self._on_eco_member_on_phone(s.state.window_id)
            return

        if on_phone and not on_vd:
            if self.is_package_held(pkg) or s.state.window_id in self._active_transitions:
                log.debug("🛡️ [HANDOFF IGNORED] %s için handoff koruması aktif (kaynak=%s)", pkg, source)
                return
            if s.state.handoff_to_phone:
                return
            s.state.handoff_to_phone = True
            load_markers.record("handoff", package=pkg, detail=source)
            log.info("🎯 [HANDOFF / %s] %s telefonda açıldı — görüntü telefona devrediliyor", source.upper(), pkg)
            if serial:
                spawn_background(self._to_phone_locked(s, serial, task_id, source), f"to-phone-{pkg}")
            await self._events.emit(
                "app_handoff_to_phone",
                window_id=s.state.window_id,
                package=pkg,
                display_id="0",
            )
        elif on_vd and s.state.handoff_to_phone:
            if self.is_package_held(pkg) or s.state.window_id in self._active_transitions:
                log.debug("🛡️ [CONTINUITY IGNORED] %s için handoff koruması aktif (kaynak=%s)", pkg, source)
                return
            s.state.handoff_to_phone = False
            log.info("💻 [CONTINUITY / GERİ ALINDI (%s)] %s PC sanal ekranına geri döndü!", source, pkg)
            if serial:
                spawn_background(self._back_on_vd(s, serial, task_id), f"land-vd-{pkg}")
            await self._events.emit("app_handoff_resolved", window_id=s.state.window_id, package=pkg)

    async def _to_phone_locked(self, s: "WindowSession", serial: str, task_id: str | int | None, source: str) -> None:
        """The event-driven handoff's display work, under the lifecycle lock: skipped when the window was closed or
        reclaimed (handoff_to_phone cleared) while it waited."""
        async with self._locked():
            if self._sessions.get(s.state.window_id) is not s or not s.state.handoff_to_phone or getattr(s, "closing", False) is True:
                return
            if s.state.window_id in self._active_transitions or self.is_package_held(s.state.package):
                log.debug("🛡️ [_to_phone_locked IGNORED] %s için geçiş aktif veya paket kilitli", s.state.package)
                return
            # The user's own launch (or Android's) already started moving the app, but it still plays at this instant: what the
            # rebuild on the phone then stops goes on from where it stopped, exactly as for a handoff from the PC.
            playing = await self._playback.capture(s.state.package)
            await self._execute_to_phone(
                s, s.state.package, self._resolve_display_id(s), serial, task_id=task_id, source=source,
            )
            self._resume_playback(playing, "0")

    async def on_pump_ended(self, s: "WindowSession") -> None:
        """A dedicated window's video pump ended (SessionReconfigurer reports it). Pumps also end on every
        resize/reconfigure, so only a task of the app actually standing on the phone's display counts as a handoff.
        No display work here: the focus event / watchdog that sees the same move runs it.

        A pump that ended while its server is still ALIVE was closed by us (reclaim, resize, reconfigure): the virtual
        display still exists, so nothing can have pushed the app to the phone. Only a dead server — its display
        destroyed, Android evacuating the task to display 0 — is a handoff. (Without this, a reclaim that finished
        before the old pump's end was reported marked the window "on the phone" again right after bringing it back.)"""
        serial = self._serial_getter()
        if (
            self.paused
            or getattr(s, "closing", False) is True
            or self.is_package_held(s.state.package)
            or s.state.window_id in self._active_transitions
            or not serial
            or s.state.frozen
            or s.state.minimized
            or s.state.workspace_id == "eco"
            or s.state.handoff_to_phone
            or _lock_being_answered(s)
        ):
            return
        if s.server.is_alive:
            return
        from app.device.deep_navigator import find_task_id_for_package
        if not await find_task_id_for_package(self._adb, s.state.package, display_id="0", serial=serial):
            return
        if s.state.handoff_to_phone or getattr(s, "closing", False) is True:
            return
        s.state.handoff_to_phone = True
        window_logger(__name__, s.state.window_id).info(
            "📱 [VIDEO PUMP CLOSED -> HANDOFF] %s telefon ekranında (Display 0) tespit edildi!", s.state.package,
        )
        await self._events.emit(
            "app_handoff_to_phone",
            window_id=s.state.window_id,
            package=s.state.package,
            display_id="0",
        )

    async def _on_device_task_focused(self, display_id: int = 0, package: str = "", **kwargs: Any) -> None:
        """Instant event-driven handoff detection (< 1ms latency, 0 CPU)."""
        if self.paused or not package or not self._sessions:
            return
        if self.is_package_held(package):
            log.debug("🛡️ [HANDOFF IGNORED] %s için handoff koruması aktif (display_id=%s)", package, display_id)
            return
        serial = self._serial_getter()
        for s in self._watched_sessions():
            if s.state.package != package:
                continue
            if s.state.window_id in self._active_transitions:
                log.debug("🛡️ [HANDOFF IGNORED] %s penceresi için aktif geçiş var (display_id=%s)", s.state.window_id, display_id)
                continue
            await self._observe(
                s,
                on_phone=display_id == 0,
                on_vd=str(display_id) == str(s.server.display_id or ""),
                serial=serial,
                source="display0",
                task_id=kwargs.get("task_id"),
            )

    WATCHDOG_INTERVAL_S = 10.0
    WATCHDOG_INTERVAL_PUSH_S = 60.0

    def _watchdog_interval(self) -> float:
        """With the daemon's TaskStackListener live, focus changes are pushed within ~100 ms and this poll is only a
        safety net. It asks the daemon's task list; `dumpsys window` only without the daemon."""
        daemon = self._daemon_client_getter()
        return self.WATCHDOG_INTERVAL_PUSH_S if getattr(daemon, "task_push", False) else self.WATCHDOG_INTERVAL_S

    async def run_monitor_loop(self) -> None:
        """
        KESİNTİSİZ CİHAZLARARASI GEÇİŞ (Continuity & Handoff Fallback Watchdog)
        Primary path is event-driven via _on_device_task_focused (focus_update pushed by the daemon).
        This loop is a secondary fail-safe: every 10 s, every 60 s while task events are pushed.
        """
        while True:
            try:
                await asyncio.sleep(self._watchdog_interval())
                serial = self._serial_getter()
                if self.paused or not serial or not self._sessions:
                    continue

                visible = await device_queries.visible_packages_by_display(self._adb, serial, timeout_s=1.2)
                if not visible:
                    continue
                for s in self._watched_sessions():
                    pkg = s.state.package
                    if self.is_package_held(pkg) or s.state.window_id in self._active_transitions:
                        continue
                    await self._observe(
                        s,
                        on_phone=pkg in visible.get("0", ()),
                        on_vd=pkg in visible.get(str(s.server.display_id or ""), ()),
                        serial=serial,
                        source="watchdog",
                    )
            except asyncio.CancelledError:
                break
            except Exception as exc:
                log.debug("handoff monitor loop error: %s", exc)
                await asyncio.sleep(5.0)
