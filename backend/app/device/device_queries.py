"""Read-only questions about the phone's windows, asked "daemon first, shell as fallback".

Each answer used to be a `dumpsys window` / `dumpsys activity activities` fork — the heaviest dumps system_server has,
several times per window open, AppLock wait, handoff check or Back press. The daemon answers the same questions from
ActivityTaskManager in a few milliseconds; the shell command runs only while no v1.2 daemon is connected (or it
could not answer), so the result never depends on which path was taken.
"""
from __future__ import annotations

import logging
from typing import Any

from . import android_shell, daemon_registry

log = logging.getLogger(__name__)

_FOCUS_GREP = "dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'"


async def focus_text(adb: Any, serial: str, *, timeout_s: float = 1.5) -> str:
    """What has the focus, as text the AppLock classifiers read (`android_shell.is_app_lock`, "is pkg in it"): the
    daemon's focused task as "pkg/activity", else the `mCurrentFocus` / `mFocusedApp` lines. "" when unreadable."""
    daemon = daemon_registry.live("get_focus")
    if daemon is not None:
        focus = await daemon.focus()
        if focus is not None and focus.get("package"):
            return f"{focus['package']}/{focus.get('activity') or ''}"
    return await adb.shell(_FOCUS_GREP, serial=serial, timeout_s=timeout_s) or ""


async def app_lock_visible(adb: Any, serial: str, *, timeout_s: float = 1.5) -> bool:
    """Is an OEM app-lock / credential screen on top of any task (on any display)?"""
    daemon = daemon_registry.live("top_activities")
    if daemon is not None:
        tops = await daemon.top_activities()
        if tops is not None:
            return any(android_shell.is_app_lock(t.get("top")) for t in tops if isinstance(t, dict))
    return android_shell.is_app_lock(await adb.shell("dumpsys activity activities", serial=serial, timeout_s=timeout_s))


async def app_lock_page_on(adb: Any, serial: str, display: str) -> bool:
    """Does an OEM lock page exist on this display, in front or behind something else? Only the daemon can tell; False without it."""
    daemon = daemon_registry.live("top_activities")
    tops = await daemon.top_activities() if daemon is not None else None
    return any(
        isinstance(t, dict) and str(t.get("display")) == str(display) and android_shell.is_app_lock(t.get("top")) for t in tops or []
    )


async def close_app_lock(adb: Any, serial: str, displays: set[str], *, timeout_s: float = 2.0) -> int:
    """Closes the OEM lock page standing on one of `displays`; returns how many. HyperOS keeps ONE lock page and starting the locked app
    again only raises it: a fingerprint dialog the user dismissed is not shown again (device log 2026-12-23 23:10:31: "ask again" did
    nothing). A page that is gone is created anew by the next start, and asks. Nothing is unlocked by this: the app behind it is
    not started. Without the daemon the page cannot be told from others and is left alone."""
    daemon = daemon_registry.live("top_activities")
    tops = await daemon.top_activities() if daemon is not None else None
    closed = 0
    for task in tops or []:
        if isinstance(task, dict) and str(task.get("display")) in displays and android_shell.is_app_lock(task.get("top")):
            await adb.shell(f"am stack remove {int(task['task'])}", serial=serial, timeout_s=timeout_s)
            closed += 1
    return closed


async def lock_state_on_display(adb: Any, serial: str, display: str, pkg: str, *, timeout_s: float = 1.5) -> str | None:
    """What ONE display shows, for the AppLock waiter: "locked" (a lock screen is up there), "unlocked" (``pkg`` is up there and no
    lock), None (neither, or unreadable). The phone's focus is global and can sit on Display 0 while the lock still waits on a
    window's display (field log 2026-12-13: task 4573 AppLockActivity stayed on display 84, focus went to the launcher)."""
    daemon = daemon_registry.live("top_activities")
    if daemon is not None:
        tops = await daemon.top_activities()
        if tops is not None:
            here = [str(t.get("top") or "") for t in tops
                    if isinstance(t, dict) and str(t.get("display")) == str(display) and t.get("visible", True)]
            if any(android_shell.is_app_lock(top) for top in here):
                return "locked"
            if pkg and any(top.startswith(f"{pkg}/") for top in here):
                return "unlocked"
            return None
    raw = await adb.shell("dumpsys activity activities", serial=serial, timeout_s=timeout_s)
    section = android_shell.activities_by_display(raw or "").get(str(display), "")
    return "locked" if android_shell.is_app_lock(section) else None  # a dump cannot tell "up" from "behind": only the lock is believed


async def visible_packages_by_display(adb: Any, serial: str, *, timeout_s: float = 1.2) -> dict[str, set[str]]:
    """{display_id: packages showing there}: the daemon's visible tasks, else the focus lines per display section."""
    daemon = daemon_registry.live("tasks_list")
    if daemon is not None:
        tasks = await daemon.tasks()
        if tasks is not None:
            out: dict[str, set[str]] = {}
            for t in tasks:
                if isinstance(t, dict) and t.get("visible") and t.get("package"):
                    out.setdefault(str(t.get("display")), set()).add(t["package"])
            return out
    raw = await adb.shell("dumpsys window | grep -E 'Display: |mCurrentFocus|mFocusedApp'", serial=serial, timeout_s=timeout_s)
    return android_shell.visible_packages_by_display(raw or "")
