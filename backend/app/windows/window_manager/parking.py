"""WindowManager, parking apps on the phone's own display so they outlive their virtual display."""
from __future__ import annotations

import asyncio
import contextlib

from ...device import android_shell
from ...events import spawn_background
from ...logging_config import window_logger
from ..density_reconciler import Snapshot
from ..display_ids import is_virtual_display_id, known_display_id
from ..mirror_packages import is_internal_package, is_mirror_package
from ..task_movement import move_task_to_display
from .common import log
from .session import WindowSession


class ParkingMixin:
    async def _rebuild_after_transport_switch_locked(self) -> None:
        windows, self._switch_windows = self._switch_windows or {}, None
        workspace, self._switch_workspace = self._switch_workspace, []
        try:
            for wid, task_id in windows.items():
                session = self._sessions.get(wid)
                if session is None or not session.state.frozen:
                    continue
                try:
                    await self._reconfigure.unfreeze(wid)
                    disp = await session.server.wait_for_display_id()
                    if task_id and is_virtual_display_id(disp) and self._serial:
                        with contextlib.suppress(Exception):
                            await move_task_to_display(self._adb, task_id, disp, serial=self._serial, daemon=self._daemon_client)
                        with contextlib.suppress(Exception):
                            await android_shell.bring_task_to_front(
                                self._adb, self._serial, session.state.package, disp, task_id=task_id, daemon=self._daemon_client,
                            )
                except Exception:
                    # Stays frozen with its last frame: restoring it from the taskbar retries the unfreeze.
                    log.exception("[TRANSPORT] %s yeni taşıyıcıda yeniden kurulamadı — donmuş kalıyor", wid)
            await self._return_workspace(workspace)
        finally:
            self._handoff.release("transport")

    async def _park_on_phone(self, session: WindowSession) -> str | None:
        """Moves the window's task onto display 0 so it outlives its virtual display; the task id (None: the phone
        mirror, or no task found)."""
        pkg, disp = session.state.package, known_display_id(session)
        if is_mirror_package(pkg) or not disp or not self._serial:
            return None
        from ...device.deep_navigator import find_task_id_for_package

        task_id = await find_task_id_for_package(self._adb, pkg, display_id=disp, serial=self._serial)
        if task_id:
            with contextlib.suppress(Exception):
                await move_task_to_display(self._adb, task_id, "0", serial=self._serial, daemon=self._daemon_client)
        return task_id

    async def _park_on_phone_quietly(self, session: WindowSession) -> tuple[str | None, bool]:
        """`_park_on_phone` for a close: the move and the lowering are ONE daemon call (`park_task`), so the closed window's frame
        never shows on the phone. (task id, lowered). A jar without `park_task` (or one that refuses it) takes the old path:
        move, then lowering from here — the caller lowers when this says it is not."""
        daemon = self._daemon_client
        supports = getattr(daemon, "supports", None)
        pkg, disp = session.state.package, known_display_id(session)
        if not (callable(supports) and supports("park_task")) or is_mirror_package(pkg) or not disp or not self._serial:
            return await self._park_on_phone(session), False
        from ...device.deep_navigator import find_task_id_for_package

        task_id = await find_task_id_for_package(self._adb, pkg, display_id=disp, serial=self._serial)
        if not task_id:
            return None, False
        reply = await daemon.park_task(task_id, 0)
        if isinstance(reply, dict) and reply.get("ok"):
            return task_id, bool(reply.get("lowered"))
        with contextlib.suppress(Exception):   # refused: the plain move, lowered by the caller
            await move_task_to_display(self._adb, task_id, "0", serial=self._serial, daemon=daemon)
        return task_id, False

    @staticmethod
    def _closable_task_is_live(session: WindowSession) -> bool:
        """The window still has an app on its own virtual display that a close would destroy: not the phone mirror or an
        internal window, not a window whose server is gone / frozen (its display and tasks are already gone) and not one whose
        app was handed to the phone (it is there already)."""
        state = session.state
        return bool(
            not (is_internal_package(state.package) or is_mirror_package(state.package))
            and session.server.is_alive and not state.frozen and not state.handoff_to_phone
            and is_virtual_display_id(known_display_id(session))
        )

    async def _keep_app_on_phone(
        self, session: WindowSession, bracket: tuple[Snapshot | None, float | None] = (None, None),
    ) -> bool:
        """X on a window: the app's task goes to the phone's background instead of being destroyed with the display, so the
        next open finds it where an app left on the phone is (warm move, state intact) rather than starting it cold.

        Moved onto display 0 (the density was equalised to the phone's just before: no density shock), then lowered below
        the phone's other tasks so the app is BACKGROUNDED — stopped, its state saved, in Recents — and not left on top of the
        phone screen, while the app the user is using there stays in front (field report 2026-10-16: Home closed it).
        Playback is NOT touched: a video or music that goes on, goes on (the user closed the window, not the app — as with an app
        left on the phone), and one that was paused stays paused with its page and position: pausing it here would also take
        away its media-session protection from the density restart on the next open ("Media is never cut"). No density settle
        is scheduled now: for a backgrounded app that would be a process kill. `bracket` (process snapshot + clock mark taken
        before the density moved) is handed to ParkedAppRefresher, which refreshes the app when the user opens it on the phone
        (a browser by a live CDP nudge, the rest by the density reconciler). True: the task is on the phone now.
        Never raises (a failed park falls back to the old behaviour: the display takes the task with it)."""
        pkg = session.state.package
        wlog = window_logger(__name__, session.state.window_id)
        try:
            self.hold_handoff(pkg, seconds=8.0)   # the app showing up on display 0 is OUR move, not a handoff by the user
            from ...device.deep_navigator import find_task_id_for_package

            # The move puts the task on TOP of the phone screen, and every millisecond it stays there is a frame of the closed
            # window flashing on the phone (field report 2026-10-17: ~220 ms when it was verified first and lowered after a
            # settle sleep). The daemon's `park_task` moves and lowers in one call (nothing to draw in between); a jar without
            # it lowers from here AT ONCE — straight after the move returns, before anything else is asked of the phone — and
            # only then checks. Lowering puts back whatever the user was using there; Home (the fallback of a jar without
            # `task_reorder`) would send that app to the background and show the launcher.
            playback = getattr(self._handoff, "playback", None)
            playing = False
            if playback is not None:
                with contextlib.suppress(Exception):
                    playing = (await playback.note_playing(pkg)) is True
            task_id, lowered = await self._park_on_phone_quietly(session)
            if not task_id:
                wlog.info("[WindowManager:CLOSE] %s için taşınacak görev bulunamadı — ekranıyla birlikte kapanıyor", pkg)
                return False
            daemon = self._daemon_client
            if daemon is not None and not lowered:
                for attempt in range(2):
                    if await daemon.reorder_task(task_id, front=False):
                        lowered = True
                        break
                    await asyncio.sleep(0.05)   # the move had not landed in the stack yet
            # `_park_on_phone` does not raise on a refused move: only a task SEEN on display 0 counts as kept (otherwise the
            # display takes it with it and the leftover process must still be discarded).
            if str(await find_task_id_for_package(self._adb, pkg, display_id="0", serial=self._serial)) != str(task_id):
                wlog.warning("[WindowManager:CLOSE] %s görevi %s display 0'da görünmüyor — taşıma olmadı, ekranıyla birlikte kapanıyor",
                             pkg, task_id)
                return False
            if not lowered:
                await self._adb.shell(
                    "am start --display 0 -a android.intent.action.MAIN -c android.intent.category.HOME",
                    serial=self._serial, timeout_s=3.0,
                )
            wlog.info("📥 [WindowManager:CLOSE] %s (görev %s) telefonun arka planına alındı — sonraki açılış kaldığı yerden devam eder",
                      pkg, task_id)
            self._parked_apps.park(pkg, task_id, *bracket)
            if playing:   # it goes on playing behind the phone's app; a player the move stopped is started again
                spawn_background(playback.resume_after_route_change(pkg), name=f"closed-playback-{pkg}")
            return True
        except Exception as exc:  # noqa: BLE001 — the close itself must go through
            wlog.warning("[WindowManager:CLOSE] %s telefona alınamadı (%s) — ekranıyla birlikte kapanıyor", pkg, exc)
            return False

    async def _park_workspace_on_phone(self) -> list[str]:
        """Every live Workspace member's task onto display 0 and parked (its slot kept); the last one releases the
        shared display. The members to return, in order."""
        parked: list[str] = []
        for wid in self._eco_workspace.live_task_ids():
            task = self._eco_workspace.get_task(wid)
            if task is not None and self._serial:
                with contextlib.suppress(Exception):
                    await move_task_to_display(self._adb, task.task_id, "0", serial=self._serial, daemon=self._daemon_client)
            await self._eco_workspace.park_task(wid)
            parked.append(wid)
        return parked

    async def _return_workspace(self, members: list[str]) -> None:
        for wid in members:
            try:
                await self._teleporter.phone_to_workspace(wid, announce=False)
            except Exception:
                log.exception("[TRANSPORT] Workspace üyesi %s geri alınamadı — telefonda park halinde kalıyor", wid)
