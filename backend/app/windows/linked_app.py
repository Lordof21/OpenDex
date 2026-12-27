"""An app opened from INSIDE a window fills that window.

A link tapped in one app starts another on the same virtual display (YouTube's description → Chrome). HyperOS likes to open it
there as a freeform window measured for the PHONE: device 2026-12-25, Chrome got a 1220×1952 box on a 1920×936 display, drawn at
70 % — a small window over YouTube with its lower half off the screen, and no way to move it. On the phone such an app covers the
one below and Back returns to it; here it does the same.

Judged from the daemon's pushed task snapshots, once per task: only a task of ANOTHER package on a window's own display, and only
when the phone says it is freeform. It is put behind the app and opened again fullscreen (task_windowing.reopen_fullscreen): a
change of mode alone would leave the 70 % drawing. The Workspace display is left alone — freeform is what its windows are.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import TYPE_CHECKING, Any
from collections.abc import Awaitable, Callable

from ..events import EventBus, cancel_and_wait
from .display_ids import known_display_id
from .mirror_packages import is_internal_package, is_launcher_package
from .task_windowing import FREEFORM, FULLSCREEN, reopen_fullscreen

if TYPE_CHECKING:
    from .window_manager import WindowSession

log = logging.getLogger(__name__)

ATTEMPTS = 2


def _busy(session: WindowSession) -> bool:
    """The window's own app is being moved, rebuilt or closed: whatever is on its display now is not the user's doing."""
    st = session.state
    task = getattr(session, "lifecycle_task", None)
    return bool(
        is_internal_package(st.package) or st.workspace_id == "eco" or st.frozen or st.minimized or st.handoff_to_phone
        or st.stealth_phase or getattr(session, "teleporting", False) is True or (task is not None and not task.done())
    )


class LinkedAppFill:
    def __init__(
        self,
        events: EventBus,
        sessions: dict[str, WindowSession],
        daemon_getter: Callable[[], Any],
        *,
        sleep: Callable[[float], Awaitable[Any]] = asyncio.sleep,
    ) -> None:
        self._sessions = sessions
        self._daemon = daemon_getter
        self._sleep = sleep
        self._judged: set[tuple[str, int]] = set()         # (display, task): asked once while it stays there
        self._work: dict[tuple[str, int], asyncio.Task] = {}
        events.on("device_tasks_update", self._on_tasks)

    async def _on_tasks(self, ok: bool = True, tasks: list[dict[str, Any]] | None = None, **_: Any) -> None:
        if not ok or not tasks:
            return
        windows = {known_display_id(s): s for s in list(self._sessions.values()) if not _busy(s)}
        windows.pop(None, None)
        here: set[tuple[str, int]] = set()
        for task in tasks:
            display, task_id = str(task.get("display")), task.get("id")
            if not isinstance(task_id, int):
                continue
            here.add((display, task_id))
            session, package = windows.get(display), task.get("package") or ""
            if (
                session is None or not task.get("visible") or not package or package == session.state.package
                or is_launcher_package(package) or (display, task_id) in self._judged
            ):
                continue
            self._judged.add((display, task_id))
            self._work[display, task_id] = asyncio.create_task(
                self._fill(session.state.window_id, display, task_id, package), name=f"linked-app-{task_id}")
        self._judged &= here
        self._work = {key: work for key, work in self._work.items() if not work.done()}

    async def _fill(self, window_id: str, display: str, task_id: int, package: str) -> None:
        daemon = self._daemon()
        if daemon is None:
            return
        began = time.monotonic()
        try:
            for attempt in range(1, ATTEMPTS + 1):
                info = await daemon.task_info(task_id)
                if not info or str(info.get("display")) != display or info.get("mode") != FREEFORM:
                    return
                opened = await reopen_fullscreen(daemon, task_id, self._sleep)
                after = await daemon.task_info(task_id) if opened else None
                if after and after.get("mode") == FULLSCREEN:
                    log.info(
                        "🔗 [LinkedApp] %s bağlantıdan küçük pencere olarak açıldı → pencereyi doldurdu (win=%s task=%s deneme=%d %.0f ms)",
                        package, window_id, task_id, attempt, (time.monotonic() - began) * 1000,
                    )
                    return
            log.warning("[LinkedApp] %s küçük pencere olarak kaldı (win=%s task=%s)", package, window_id, task_id)
        except Exception as exc:  # noqa: BLE001 — the app stays usable in its small window
            log.warning("[LinkedApp] %s pencereyi dolduramadı: %s", package, exc)

    async def shutdown(self) -> None:
        work, self._work = list(self._work.values()), {}
        for task in work:
            await cancel_and_wait(task)
