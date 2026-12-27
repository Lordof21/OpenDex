"""Resource budget allocation: visibility/focus-driven FPS
reallocation (freeze windows that lose encoder budget, unfreeze ones that
gain it) and live-applying persisted quality settings to already-open
windows.

Split out of window_manager.py. Freezing/unfreezing a session is delegated
back to session_reconfigure.py via injected callbacks — this module owns the
*decision* of which windows should run vs. pause, not the actual encoder
teardown/rebuild mechanics.
"""
from __future__ import annotations

import logging
from typing import TYPE_CHECKING
from collections.abc import Awaitable, Callable

from ..config import Settings
from ..events import EventBus
from ..logging_config import window_logger
from ..schemas import VisibilityState
from ..storage import settings_db
from . import resource_budget
from .eco_workspace.geometry import ANCHOR_MARKER
from .spawn_profile import resolution_aware_bitrate

if TYPE_CHECKING:
    from ..schemas import DeviceProfile, ProjectSettings
    from .window_manager import WindowSession

log = logging.getLogger(__name__)


def shared_stream(sessions: list[WindowSession]) -> bool:
    """Is the Workspace's shared display being encoded? Its one stream belongs to the anchor session."""
    return any(s.state.workspace_id == ANCHOR_MARKER and s.server.is_alive for s in sessions)


class BudgetReallocator:
    def __init__(
        self,
        events: EventBus,
        settings: Settings,
        sessions: dict[str, WindowSession],
        *,
        profile_getter: Callable[[], DeviceProfile | None],
        bump_z: Callable[[], int],
        freeze_locked: Callable[[str, str], Awaitable[None]],
        unfreeze_locked: Callable[[str], Awaitable[None]],
        refresh_workspace: Callable[[ProjectSettings], Awaitable[None]] | None = None,
    ) -> None:
        self._events = events
        self._settings = settings
        # SAME dict WindowManager owns — never copied.
        self._sessions = sessions
        self._profile_getter = profile_getter
        self._bump_z = bump_z
        self._freeze_locked = freeze_locked
        self._unfreeze_locked = unfreeze_locked
        # The Workspace's shared display, rebuilt as a whole with new quality settings (its members have no server of their own).
        self._refresh_workspace = refresh_workspace

    async def set_visibility(self, window_id: str, state: VisibilityState) -> None:
        session = self._sessions.get(window_id)
        if session is None:
            return
        session.state.visibility = state
        session.state.minimized = state == VisibilityState.MINIMIZED
        # Where the app is does not change either: one that stands on the phone stays there (handoff_to_phone is left alone).
        # Minimize/restore is a state of the PC window. The app on its virtual display is left exactly as it is: a HOME
        # key sent into the display could navigate the PHONE home on OEM builds, and a START_APP on restore is the app's
        # LAUNCHER intent, which drops a notification's deep-linked screen back onto the app's main page. A window
        # that the budget freezes (its server and display stopped) is relaunched by unfreeze itself, in `reallocate`.
        await self.reallocate()

    async def set_display_mode(self, window_id: str, mode: str) -> None:
        session = self._sessions.get(window_id)
        if session is None:
            return
        session.state.display_mode = mode
        await self.reallocate()

    async def focus(self, window_id: str) -> None:
        for sid, session in self._sessions.items():
            session.state.focused = sid == window_id
        session = self._sessions.get(window_id)
        if session:
            z = self._bump_z()
            session.state.z_index = z
            window_logger(__name__, window_id).info("🎯 [WindowManager:FOCUS] Window %s (%s) ODAKLANDI (z_index=%d)", window_id, session.state.package, z)
        await self.reallocate()

    async def reallocate(self) -> None:
        """Runs the budget algorithm and applies the result."""
        profile = self._profile_getter()
        if profile is None:
            return
        project = await settings_db.get_project_settings()
        # The Workspace is ONE stream however many apps are on it: it takes one place, and nothing on it is ever frozen (that
        # would stop the shared display under every member).
        shared = [s for s in self._sessions.values() if s.state.workspace_id is not None]
        windows = [s.state for s in self._sessions.values() if s.state.workspace_id is None]
        allocation = resource_budget.allocate_fps(
            windows, profile, self._settings, custom_encoder_limit=project.custom_encoder_limit, reserved=1 if shared_stream(shared) else 0,
        )
        for s in shared:
            if not s.state.handoff_to_phone:
                allocation[s.state.window_id] = s.max_fps or self._settings.DEFAULT_MAX_FPS
        await self.apply_fps_allocation(allocation)

    async def apply_fps_allocation(self, allocation: dict[str, int]) -> None:
        """Single-tier until the fps-change cost is measured ("Açık Teknik Risk"):
        an allocation is either freeze (0) or run; intermediate tier values are
        reported but never trigger a live encoder reconfigure."""
        alloc_summary = {
            f"{s.state.package} ({wid[:6]})": f"{fps} FPS{' (FROZEN)' if fps == 0 else ''}"
            for wid, fps in allocation.items()
            if (s := self._sessions.get(wid))
        }
        log.debug("[WindowManager:FPS_ALLOCATION 📊] Allocations: %s", alloc_summary)
        for window_id, fps in allocation.items():
            session = self._sessions.get(window_id)
            if session is None:
                continue
            if session.state.workspace_id is not None:
                pass  # streams through the shared display: never frozen or rebuilt on its own
            elif fps == resource_budget.FROZEN and not session.state.frozen:
                reason = "minimized" if session.state.minimized else "occluded"
                await self._freeze_locked(window_id, reason)
            elif fps > 0 and session.state.frozen:
                await self._unfreeze_locked(window_id)
            if fps > 0:
                # resource_budget's tier constant (e.g. 60) is only an
                # active/frozen signal in single-tier mode — the window's OWN
                # configured fps (from ProjectSettings) is what's
                # actually running and what the UI should report.
                target_fps = session.max_fps or fps
                if session.state.fps != target_fps:
                    session.state.fps = target_fps
                    await self._events.emit("fps_changed", window_id=window_id, fps=target_fps)

    async def apply_quality_settings(self) -> None:
        """Live-applies the current persisted ProjectSettings (
        max_fps/video_bit_rate/max_size) to every OPEN window — called after
        the user saves new values in the Settings panel. Without this, editing
        those fields did nothing at all: nothing ever read them back out.

        Each window is reconfigured (freeze+unfreeze) at its CURRENT size/dpi;
        only the encoder quality parameters change. A window whose reconfigure
        fails is left paused rather than closed — the same "never destroy an
        open window over a settings change" rule as a plain resize failure.
        """
        project = await settings_db.get_project_settings()
        log.info(
            "applying quality settings to open windows: max_fps=%d, video_bit_rate=%d, max_size=%d",
            project.max_fps, project.video_bit_rate, project.max_size
        )
        for window_id in list(self._sessions):
            session = self._sessions.get(window_id)
            if session is None or session.state.workspace_id is not None:
                continue  # Workspace members and their shared display: refreshed together below
            wlog = window_logger(__name__, window_id)
            wlog.info(
                "reconfiguring encoder quality settings for %s: max_size=%d (target_display=%dx%d)",
                session.state.package, project.max_size, session.target_display_w, session.target_display_h
            )
            session.max_fps = project.max_fps
            session.video_bit_rate = resolution_aware_bitrate(
                session.target_display_w, session.target_display_h,
                project.max_fps, project.video_bit_rate, self._settings,
            )
            session.max_size = project.max_size
            if session.state.frozen:
                continue  # already paused/minimized; next unfreeze picks this up naturally
            try:
                await self._freeze_locked(window_id, "budget")
                await self._unfreeze_locked(window_id)
            except Exception:
                log.exception(
                    "quality-settings reconfigure failed for window %s "
                    "(package=%s); left paused for the user to retry",
                    window_id, session.state.package,
                )
                # Not re-raised: one window failing must not stop the
                # settings save from applying to the rest.
        if self._refresh_workspace is not None:
            try:
                await self._refresh_workspace(project)
            except Exception:
                log.exception("quality-settings refresh of the Workspace failed; its apps stay on the phone, ready to come back")
