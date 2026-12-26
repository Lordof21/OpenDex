"""WindowManager, what is done to an open window: resize, freeze, focus / launch, restart, FPS budget."""
from __future__ import annotations

import contextlib
import time

from ...device.device_manager import DeviceNotBoundError
from ...events import spawn_background
from ...schemas import (
    EncoderStressTestResult,
    ProjectSettings,
    VisibilityState,
    WindowHandle,
)
from .. import web_reload
from ..density_reconciler import RefreshOutcome
from ..display_ids import is_virtual_display_id, known_display_id
from ..encoder_stress_test import run_encoder_stress_test
from ..app_presence import lock_unanswered
from ..app_restart import AppRestartOutcome, restart_app
from ..cdp_refresh import (
    capture_window_place,
    has_window_place,
    settle_window_place,
    update_window_place,
)
from ..display_limits import cap_display_size
from ..mirror_packages import is_mirror_package
from ..resize_gate import ResizeGate
from ..scrcpy_launcher import serialize_start_app
from .session import WindowSession


class ResizeLaunchMixin:
    # ------------------------------------------------------------------ freeze & resize
    # See session_reconfigure.py — SessionReconfigurer owns the video pump,
    # freeze/unfreeze, and resize (flex + legacy) mechanics.

    async def freeze_window(self, window_id: str, reason: str = "minimized") -> None:
        async with self._lock:
            await self._reconfigure.freeze(window_id, reason)

    async def unfreeze_window(self, window_id: str) -> None:
        async with self._lock:
            await self._reconfigure.unfreeze(window_id)

    async def resize_window(
        self, window_id: str, width: int, height: int, dpi: int | None = None,
        *, project: ProjectSettings | None = None,
    ) -> WindowHandle:
        """``project``: the settings the caller already read (the HTTP endpoint does) — passed down so one resize reads
        them once, not once per layer.

        Goes through the window's resize gate first (resize_gate.py), OUTSIDE the global lock: a calm resize passes at
        once; one that a newer request for the same window overtook answers ``superseded=True`` and touches nothing."""
        async with self._resize_gate(window_id).slot() as go:
            if not go:
                async with self._lock:
                    session = self._sessions.get(window_id)
                    if session is None:
                        raise KeyError(window_id)
                    return session.handle(superseded=True)
            # A browser window: where its page is, read BEFORE the display changes — outside the global lock (it asks the phone's
            # browser), inside the window's own gate (one resize of this window at a time).
            place = await self._browser_place_before_resize(window_id, width, height, dpi)
            async with self._lock:
                handle = await self._reconfigure.resize(window_id, width, height, dpi, project=project)
                session = self._sessions.get(window_id)
                if session is not None and session.dpi and not getattr(handle, "superseded", False):
                    # A browser window's tabs follow the window's size: its real scale, and the site (mobile / desktop) its size class needs
                    package = session.state.package
                    update_window_place(package, session.target_display_w, session.target_display_h, session.dpi, resume=place)
                    if place is not None:
                        # ... and its page goes back to where the user was reading (in the background: a resize never waits for a page)
                        spawn_background(settle_window_place(package, place), name=f"browser-place-{window_id}")
                return handle

    async def _rebuild_silent_window(self, window_id: str) -> None:
        """The window's encoder runs and delivers nothing (first_frame.py): its server and display anew, the app stays."""
        async with self._lock:
            session = self._sessions.get(window_id)
            if session is not None and not session.closing and not session.state.frozen:
                await self._reconfigure.freeze(window_id, reason="budget")
                await self._reconfigure.unfreeze(window_id)

    async def _browser_place_before_resize(self, window_id: str, width: int, height: int, dpi: int | None) -> dict | None:
        """What the page in front of a browser window shows, when this resize is going to change it (cdp_refresh.capture_window_place).
        None for every other window, for a window whose app is on the phone (its display is not being resized now) and for a request
        that changes nothing. Never raises."""
        session = self._sessions.get(window_id)
        if session is None or session.state.handoff_to_phone or not has_window_place(session.state.package):
            return None
        target = cap_display_size(width, height)
        if target == (session.target_display_w, session.target_display_h) and (dpi is None or dpi == session.dpi):
            return None
        return await capture_window_place(session.state.package, target[0], target[1], dpi or session.dpi)

    def _resize_gate(self, key: str) -> ResizeGate:
        gate = self._resize_gates.get(key)
        if gate is None:
            gate = self._resize_gates[key] = ResizeGate(self._settings.RESIZE_MIN_INTERVAL_S)
        return gate

    async def refresh_window_density_outcome(self, window_id: str) -> RefreshOutcome | None:
        """The user's explicit "refresh this window": a state-preserving restart of the app's PROCESS under the window's
        CURRENT density (density_reconciler.py, ``force``). None: no such window. The restart plus its verification can
        take seconds, so the global window lock is NOT held for it."""
        async with self._lock:
            session = self._sessions.get(window_id)
            if session is None:
                return None
            package = session.state.package
            display = session.state.display_id or None
        return await self._density.settle(package, before=None, display=display, reason="manual", force=True)

    async def refresh_window_density(self, window_id: str) -> bool:
        outcome = await self.refresh_window_density_outcome(window_id)
        return bool(outcome and outcome.refreshed)

    async def restart_window_app(self, window_id: str) -> AppRestartOutcome | None:
        """Hub → "Uygulamayı yeniden başlat" (app_restart.py): rebuild the APP inside the same window — process restart, else a
        cold start when nothing runs. None: no such window. Like the density refresh it takes seconds, so the global window lock
        is held only to read the session, never for the restart."""
        async with self._lock:
            session = self._sessions.get(window_id)
            if session is None:
                return None
            eco = session.state.workspace_id == "eco"
            display = self._eco_workspace.display_id if eco else known_display_id(session)
            display = str(display) if is_virtual_display_id(display) else None
        return await restart_app(
            session, density=self._density, display=display,
            start_app=self._start_app, task_on_display=self._task_on_display,
        )

    async def _package_of(self, window_id: str) -> str | None:
        async with self._lock:
            session = self._sessions.get(window_id)
            return session.state.package if session is not None else None

    async def web_reload_available(self, window_id: str) -> bool | None:
        """Does the window's app have a web page to reload (a Chromium DevTools socket of its own)? None: no such window."""
        package = await self._package_of(window_id)
        return None if package is None else await web_reload.can_reload(self._adb, self._serial, package)

    async def reload_window_page(self, window_id: str) -> web_reload.WebReloadOutcome | None:
        """Hub → "Sayfayı yenile" (web_reload.py): a normal reload of the foreground browser tab. None: no such window. The
        DevTools round trips take a moment, so the global window lock is held only to read the session."""
        package = await self._package_of(window_id)
        return None if package is None else await web_reload.reload_page(self._adb, self._serial, package)

    async def _start_app(self, session: WindowSession) -> None:
        """The app's launcher intent into the window (what a click on a window with no app task sends)."""
        if session.control is not None:
            await session.control.send(serialize_start_app(session.state.package))

    async def _task_on_display(self, package: str, display: str) -> bool:
        if not (self._adb and self._serial):
            return False
        from app.device.deep_navigator import find_task_id_for_package

        return bool(await find_task_id_for_package(self._adb, package, display_id=display, serial=self._serial))

    # ------------------------------------------------------------------ budget
    # See budget_reallocator.py — BudgetReallocator owns the visibility/focus
    # -driven FPS budget algorithm and live quality-settings application.

    async def set_visibility(self, window_id: str, state: VisibilityState) -> None:
        async with self._lock:
            await self._budget.set_visibility(window_id, state)

    async def set_away(self, away: bool) -> None:
        """The PC is locked, asleep or in privacy mode (True), or the user is back (False)."""
        await self._reconfigure.set_away(away)

    async def set_display_mode(self, window_id: str, mode: str) -> None:
        async with self._lock:
            await self._budget.set_display_mode(window_id, mode)

    async def focus_window(self, window_id: str) -> None:
        async with self._lock:
            await self._budget.focus(window_id)
            session = self._sessions.get(window_id)
            # Telefonda duran uygulamanın penceresi (Workspace üyesi ya da kendi penceresi): başlığa dokunmak / yeniden
            # boyutlamak odağı getirir, ama VD'nin control soketine START_APP göndermek uygulamayı telefondan geri çekerdi
            # ("PC'ye geri al"a basılmadan DeX'e gelirdi; Workspace'te ayrıca defter kaydı OLMADAN). Geri dönüş yalnızca
            # kullanıcının "geri al" eylemiyle (reclaim / phone_to_workspace) olur.
            on_phone = bool(session and session.state.handoff_to_phone)
            launchable = bool(session and session.control and not on_phone and not is_mirror_package(session.state.package))
        if launchable:
            await self._launch_if_absent(session)          # outside the lock: it asks the phone

    def hold_launch(self, package: str, seconds: float = 10.0) -> None:
        """For `seconds`, focusing `package`'s window sends no launcher START_APP. A tapped notification opens its target by firing its
        own PendingIntent into the window's display; a focus that lands first — the window has no task yet, so `_launch_if_absent`
        would start the app's main page — races it, and the launcher intent arriving last leaves the app on its home screen
        (Gmail's inbox instead of the mail)."""
        self._launch_held[package] = time.monotonic() + seconds

    def release_launch_hold(self, package: str) -> None:
        """Immediately releases any launch hold on `package`."""
        self._launch_held.pop(package, None)

    def hold_handoff(self, package: str, seconds: float = 5.0) -> None:
        """Suspends continuity handoff-to-phone for `package` during window creation / navigation."""
        if hasattr(self, "_handoff") and self._handoff:
            self._handoff.hold(f"pkg_{package}", lease_s=seconds)

    def release_handoff_hold(self, package: str) -> None:
        """Immediately releases handoff hold on `package`."""
        if hasattr(self, "_handoff") and self._handoff:
            self._handoff.release(f"pkg_{package}")

    async def start_app_in_window(self, package: str) -> bool:
        """Starts `package`'s own launcher page in its window (START_APP), whatever hold_launch says. For a notification that is no
        longer on the phone: there is no target left to open, and the window must not stay a black display."""
        session = self.get_session_by_package(package)
        if session is None or session.control is None or is_mirror_package(package):
            return False
        with contextlib.suppress(Exception):
            await session.control.send(serialize_start_app(package))
            return True
        return False

    def _launch_is_held(self, package: str) -> bool:
        until = self._launch_held.get(package)
        if until is None:
            return False
        if time.monotonic() >= until:
            self._launch_held.pop(package, None)
            return False
        return True

    async def _launch_if_absent(self, session: WindowSession) -> None:
        """Focus (every click on a window) must not LAUNCH anything on an app that is already there. START_APP is the app's
        LAUNCHER intent: on a running app whose task stands on a deeper screen — the chat a notification just opened —
        it lands on the app's main page ("returns to the home page"). So the intent is sent only when the app has no
        task on this window's display (the user closed it inside the window, or it never started). When that cannot be
        told (the display id is not known yet), the old behaviour stays. A held package (hold_launch) is never launched."""
        if self._launch_is_held(session.state.package) or lock_unanswered(session):
            return  # a locked app is started by its lock; START_APP here would pull a lock that was sent to the phone back again
        window_id = session.state.window_id
        if window_id in self._launch_checks:
            return  # the same click's other focus call is already asking (one click arrived as two focus requests)
        self._launch_checks.add(window_id)
        try:
            display = known_display_id(session)
            if display and self._task_listed(session.state.package, display):
                return  # the daemon's pushed task list already shows it there: nothing to ask the phone
            if display and self._adb and self._serial:
                with contextlib.suppress(Exception):
                    from app.device.deep_navigator import find_task_id_for_package

                    if await find_task_id_for_package(self._adb, session.state.package, display_id=display, serial=self._serial):
                        return
            with contextlib.suppress(Exception):
                if session.control is not None:
                    await session.control.send(serialize_start_app(session.state.package))
        finally:
            self._launch_checks.discard(window_id)

    def _task_listed(self, package: str, display: str | int) -> bool:
        """`package` has a task on `display` in the daemon's live task list (TaskStackListener push — the same root task
        list find_task reads). Only a PRESENT answer is trusted: a task whose name the platform reports as "unknown" is
        in the list without a package, so "not listed" still asks find_task (which also checks the top activity)."""
        daemon = self._daemon_client
        if daemon is None or not getattr(daemon, "task_push", False) or not daemon.serves(self._serial or ""):
            return False
        tasks = (daemon.last_tasks_state or {}).get("tasks") or []
        return any(
            isinstance(t, dict) and t.get("package") == package and str(t.get("display")) == str(display) for t in tasks
        )

    async def reallocate(self) -> None:
        """Runs the budget algorithm and applies the result."""
        async with self._lock:
            await self._budget.reallocate()

    async def apply_fps_allocation(self, allocation: dict[str, int]) -> None:
        async with self._lock:
            await self._budget.apply_fps_allocation(allocation)

    async def apply_quality_settings(self) -> None:
        """Live-applies the current persisted ProjectSettings to every open
        window — see budget_reallocator.py's own docstring."""
        async with self._lock:
            await self._budget.apply_quality_settings()

    # ------------------------------------------------------------------ capacity probing

    async def run_encoder_stress_test(self) -> EncoderStressTestResult:
        """Empirically measures how many concurrent virtual-display/encoder
        sessions this device actually supports (see encoder_stress_test.py).
        Opt-in and manually triggered only — never called from anywhere but
        the dedicated endpoint."""
        async with self._lock:
            if self._serial is None or self._android_id is None or self._profile is None:
                raise DeviceNotBoundError()
            return await run_encoder_stress_test(
                self._adb, self._settings, self._serial, self._android_id,
                self._profile, has_open_sessions=bool(self._sessions),
            )
