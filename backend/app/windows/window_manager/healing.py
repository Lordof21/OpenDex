"""WindowManager, surviving the link: in-place rebuild after a drop and USB <-> Wi-Fi migration."""
from __future__ import annotations

import asyncio
import contextlib

from ...device import daemon_registry
from ...events import cancel_and_wait
from ...logging_config import window_logger
from ...schemas import ProjectSettings
from ..scrcpy_launcher import end_lingering_servers
from ..display_ids import is_virtual_display_id, known_display_id
from .common import log
from .session import WindowSession


class HealingMixin:
    # ------------------------------------------------------------------ link recovery

    def _needs_heal(self, session: WindowSession) -> bool:
        """A standalone window that should be streaming but whose server is gone. Minimized windows are frozen on
        purpose, a phone-parked one lives on the phone on purpose, Workspace members follow the shared display."""
        state = session.state
        return (
            state.workspace_id is None and not session.closing and not state.minimized
            and not state.handoff_to_phone and not session.server.is_alive
        )

    def video_packets(self) -> int | None:
        """Media packets received from the phone so far over every streaming window — the link's pulse for
        ConnectionSupervisor (it changes while video flows). None: nothing is streaming, so nothing can stall."""
        total = None
        for s in self._sessions.values():
            broadcaster = self._broadcasters.get(s.state.window_id)
            if broadcaster is not None and s.server.is_alive and not (s.state.frozen or s.state.minimized):
                total = (total or 0) + broadcaster.packets_total
        return total

    def _display_server_alive(self, session: WindowSession) -> bool:
        """Is the scrcpy server that owns this window's virtual display alive? A standalone window's is its own; a Workspace
        member's is the shared Workspace server (the member's own server object is never started)."""
        if session.state.workspace_id == "eco":
            server = self._eco_workspace.server
            return server is not None and server.is_alive
        return session.server.is_alive

    def _workspace_dead(self) -> bool:
        eco = self._eco_workspace
        return bool(eco.live_task_ids()) and (eco.server is None or not eco.server.is_alive)

    def _unreturned_members(self) -> list[str]:
        """Workspace members a heal parked and has not brought back yet (its return failed, or the link went again half way).
        They used to be forgotten there: parked on the phone, the heal reported as done. A member the user closed or handed to
        the phone is no longer waited for."""
        def waiting(wid: str) -> bool:
            session, task = self._sessions.get(wid), self._eco_workspace.get_task(wid)
            return bool(session is not None and task is not None and task.parked
                        and not session.closing and not session.state.handoff_to_phone)

        return [wid for wid in self._heal_members if waiting(wid)]

    async def _heal_workspace(self) -> None:
        if self._workspace_dead():
            live = self._eco_workspace.live_task_ids()
            self._heal_members = self._unreturned_members() + [w for w in live if w not in self._heal_members]
            for wid in live:      # booked as parked only: the tasks stay where the drop left them and move straight to the new display
                await self._eco_workspace.park_task(wid)
        waiting = self._unreturned_members()
        if waiting:
            await self._return_workspace(waiting)

    async def _revive_workspace_locked(self) -> None:
        """Before anything joins the Workspace: a shared display that died is rebuilt with the members it had. The next join used
        to put a fresh display in its place, and the heal, seeing a live server, never brought the old members back."""
        if self._switch_windows is not None or not self._workspace_dead():
            return
        self._handoff.hold("heal")
        try:
            await self._heal_workspace()
        finally:
            self._handoff.release("heal")

    async def _refresh_workspace_quality_locked(self, project: ProjectSettings) -> None:
        """New quality settings: the shared display is built anew with them and its members return to their places on it
        (the same way as on a transport switch). Nothing to do when the Workspace already streams like that."""
        if self._switch_windows is not None or not self._eco_workspace.live_task_ids():
            return
        if self._eco_workspace.streams_with(project):
            return
        self._handoff.hold("quality")
        try:
            await self._return_workspace(await self._park_workspace_on_phone())
        finally:
            self._handoff.release("quality")

    async def heal_links(self) -> int:
        """The adb link to the phone came back after a drop (ConnectionSupervisor saw its transport cycle). A scrcpy
        server serves exactly as long as its adb session, so every one ended with the old link; the apps did not: the
        patched server keeps their display for a while (display_linger), and when adbd itself restarted they landed on
        the phone's screen (vd_destroy_content=false). Rebuild what died IN PLACE — same window ids,
        same geometry, the frontend keeps the last frame meanwhile; each app's own task moves onto the fresh display:
          * a standalone window: frozen, then unfrozen (as on a taskbar restore);
          * the Workspace: its members parked and returned onto a fresh shared display (the transport-switch path:
            a task that is gone is started anew in its remembered slot);
          * the session audio restarts.
        Idempotent: a healthy window is left exactly as it is (every scrcpy start also wakes the phone). Returns how many
        are STILL dead — the supervisor retries while that is not 0."""
        async with self._heal_lock:
            # Before the wait for the lock: the phone reports the apps its dead displays dropped on it as soon as it is back, and a
            # Workspace member seen there meanwhile was taken for one the user had moved to the phone (device 2026-12-24 18:53).
            self._handoff.hold("heal")
            try:
                async with self._lock:
                    serial = self._serial
                    if serial is None or self._switch_windows is not None:
                        return 0
                    dead_windows = [s for s in self._sessions.values() if self._needs_heal(s)]
                # ONE window per lock hold: a rebuild that hangs on a dead link used to keep the device lock for every
                # window in turn (and the Workspace and the audio after them) — a close or an open of any window
                # waited behind all of it. Between windows the lock is free for whoever queued.
                for session in dead_windows:
                    async with self._lock:
                        if (
                            self._switch_windows is not None
                            or self._sessions.get(session.state.window_id) is not session
                            or not self._needs_heal(session)  # closed, or healed by a restore, meanwhile
                        ):
                            continue
                        await self._heal_window(session)
                async with self._lock:
                    if self._switch_windows is None:
                        await self._heal_workspace()
                        if not self._session_audio.running:
                            with contextlib.suppress(Exception):
                                await self._session_audio.migrate_transport(serial)
            finally:
                self._handoff.release("heal")
            dead = sum(self._needs_heal(s) for s in self._sessions.values()) + int(self._workspace_dead())
            dead += len(self._unreturned_members())
            if dead == 0:
                self._heal_members = []
                await end_lingering_servers(self._adb, serial)
                self._handoff.release("link_drop")
            return dead

    async def tell_stuck(self) -> None:
        """The supervisor has stopped trying: these windows wait for the user, and must not go on saying that they come back by themselves."""
        for session in list(self._sessions.values()):
            if self._needs_heal(session):
                self._stuck.add(session.state.window_id)
                await self._events.emit("window_frozen", window_id=session.state.window_id, reason="stuck")

    def stuck_windows(self) -> int:
        self._stuck = {wid for wid in self._stuck if (session := self._sessions.get(wid)) is not None and self._needs_heal(session)}
        return len(self._stuck)

    async def _heal_window(self, session: WindowSession) -> None:
        """Rebuilds one window in place, as its own task: closing the window aborts it (``session.heal_task``) and a rebuild
        that never finishes is abandoned after HEAL_WINDOW_TIMEOUT_S — the lock is not held hostage by a dead link."""
        window_id = session.state.window_id
        task = asyncio.get_running_loop().create_task(self._rebuild_in_place(session), name=f"heal-{window_id}")
        session.heal_task = task
        try:
            done, _ = await asyncio.wait({task}, timeout=self.HEAL_WINDOW_TIMEOUT_S)
            if not done:
                window_logger(__name__, window_id).warning(
                    "[LINK] yerinde yeniden kurma %.0f sn içinde bitmedi — bırakıldı, denetçi yeniden dener",
                    self.HEAL_WINDOW_TIMEOUT_S,
                )
                await cancel_and_wait(task)
        except asyncio.CancelledError:
            await cancel_and_wait(task)
            raise
        finally:
            session.heal_task = None

    async def _rebuild_in_place(self, session: WindowSession) -> None:
        window_id = session.state.window_id
        try:
            if not session.state.frozen:
                await self._reconfigure.freeze(window_id, reason="link")
            await self._reconfigure.unfreeze(window_id)
        except Exception:
            # Stays frozen with its last frame (a failed unfreeze leaves the session as it was): the supervisor retries,
            # and so does restoring the window from the taskbar.
            window_logger(__name__, window_id).exception("[LINK] yerinde yeniden kurulamadı — donmuş kalıyor")

    def get_display_for_session(self, session: WindowSession) -> str | None:
        """Resolves the virtual display ID for this session (handling both Eco Workspace and dedicated displays)."""
        eco = getattr(session.state, "workspace_id", None) == "eco"
        display = self._eco_workspace.display_id if eco else known_display_id(session)
        return str(display) if is_virtual_display_id(display) else None

    async def is_package_visible_on_display(self, package: str, display_id: str | None) -> tuple[bool, bool]:
        """Returns (alive, visible) for the given package on display_id.
        If the app was closed/finished at root, alive will be False or visible will be False.
        """
        if not (self._adb and self._serial):
            return False, False

        daemon = daemon_registry.live("find_task")
        if daemon is not None:
            disp = int(display_id) if display_id and str(display_id).isdigit() else None
            try:
                found = await daemon.find_task(package, disp) if disp is not None else await daemon.find_task(package)
                if found and found.get("found"):
                    return True, bool(found.get("visible", True))
                return False, False
            except Exception as e:
                log.debug("[is_package_visible_on_display] daemon check failed: %s", e)

        # Fallback via deep_navigator / adb
        from app.device.deep_navigator import find_task_id_for_package
        try:
            task_id = await find_task_id_for_package(self._adb, package, display_id=display_id, serial=self._serial)
            if not task_id:
                return False, False
            raw = await self._adb.shell("dumpsys activity activities", serial=self._serial, timeout_s=2.0)
            for line in raw.splitlines():
                if f"Task{{{task_id}" in line or (package in line and "Task{" in line):
                    visible = "visible=true" in line
                    return True, visible
            return True, True
        except Exception as e:
            log.debug("[is_package_visible_on_display] check failed: %s", e)
            return True, True

    async def migrate_transport(self, old_serial: str, new_serial: str) -> None:
        """Wi-Fi <-> USB geçişi sırasında açık olan tüm pencereleri ve
        sistem sesini yeni seri numarasına kesintisiz aktarır.

        Kritik İnvaryant: Tüm yaşam döngüsü operasyonları gibi bu metot da
        `self._lock` holding altında çalışır; resize veya minimize ile yarışamaz.
        """
        async with self._lock:
            # 1. Sistem Sesini (Session Audio) Yeni Taşıyıcıya Aktar
            if self._session_audio:
                with contextlib.suppress(Exception):
                    await self._session_audio.migrate_transport(new_serial)

            if self._switch_windows is not None:
                # `adb tcpip`: the windows were parked on the phone before adbd restarted — rebuild them here.
                log.info("🔄 [WindowManager] Taşıyıcı aktarımı (%s -> %s): park edilen pencereler yeniden kuruluyor", old_serial, new_serial)
                await self._rebuild_after_transport_switch_locked()
                return

            # Workspace members share the anchor's server: they move with the shared display (step 4), never alone.
            active_sessions = [
                s for s in self._sessions.values()
                if not s.state.frozen and s.server.is_alive and s.state.workspace_id is None
            ]
            log.info(
                "🔄 [WindowManager] Taşıyıcı aktarımı başlatıldı (%s -> %s). Aktif pencere sayısı: %d",
                old_serial, new_serial, len(active_sessions),
            )

            # 2. UX: Tüm pencereler için derhal KUYRUKTA olayı fırlat (Rolling reveal yanılgısını önler)
            for s in active_sessions:
                await self._events.emit(
                    "migration_queued",
                    window_id=s.state.window_id,
                    old_serial=old_serial,
                    new_serial=new_serial,
                )

            # 3. Pencereleri TEK TEK taşı: her taşıma bir encoder'ı kapatıp yenisini açar ve cihaz aynı anda iki
            # teardown/setup görmemeli (modül docstring'i — HyperOS'ta native "Aborted").
            results: list[bool | BaseException] = []
            for s in active_sessions:
                window_id = s.state.window_id
                await self._events.emit("migration_started", window_id=window_id, new_serial=new_serial)
                try:
                    ok = await self._reconfigure.migrate_session_transport(window_id, new_serial)
                except Exception as exc:
                    log.exception("🔄 [WindowManager] %s yeni taşıyıcıya taşınamadı", window_id)
                    results.append(exc)
                    await self._events.emit("migration_failed", window_id=window_id, new_serial=new_serial)
                    continue
                results.append(ok)
                await self._events.emit(
                    "migration_completed" if ok else "migration_failed", window_id=window_id, new_serial=new_serial,
                )
            log.info("🔄 [WindowManager] Taşıyıcı aktarımı bitti. Sonuçlar: %s", results)

            # 4. The shared Workspace display still runs on the OLD transport's server: park its apps on the phone and
            # return them onto a fresh shared display over the new transport (the phone→Workspace path).
            if self._eco_workspace.live_task_ids():
                self._handoff.hold("transport")
                try:
                    await self._return_workspace(await self._park_workspace_on_phone())
                finally:
                    self._handoff.release("transport")

    # ------------------------------------------------------------------ transport switch that restarts adbd (`adb tcpip`)

    async def quiesce_for_transport_switch(self) -> int:
        """`adb tcpip` restarts the phone's adbd, which kills every scrcpy server started over USB — and a virtual
        display that dies with its server takes its apps with it (scrcpy destroys a removed display's content). So,
        BEFORE the restart, under the lifecycle lock: each live window's app is moved onto the phone's own screen
        (display 0) and its server stopped cleanly — a standalone window becomes a frozen session (the frontend keeps
        its last frame), a Workspace member a parked one. Handoff detection is paused meanwhile: those apps on the
        phone are our move, not a handoff. migrate_transport (or, if the switch fails, rebuild_after_transport_switch)
        brings every one back on the transport bound by then. Returns how many windows were parked."""
        async with self._lock:
            if self._switch_windows is not None:
                return 0
            self._switch_windows = {}
            self._handoff.hold("transport")
            for s in list(self._sessions.values()):
                if s.state.workspace_id is not None or s.state.frozen or not s.server.is_alive:
                    continue
                wid = s.state.window_id
                self._switch_windows[wid] = await self._park_on_phone(s)
                await self._reconfigure.freeze(wid, reason="transport")
            self._switch_workspace = await self._park_workspace_on_phone()
            parked = len(self._switch_windows) + len(self._switch_workspace)
            log.info("🔌 [TRANSPORT] adbd yeniden başlamadan önce %d pencere telefona park edildi", parked)
            return parked

    async def rebuild_after_transport_switch(self) -> None:
        """The switch failed after quiesce_for_transport_switch: bring the parked windows back on the current (old)
        transport."""
        async with self._lock:
            await self._rebuild_after_transport_switch_locked()
