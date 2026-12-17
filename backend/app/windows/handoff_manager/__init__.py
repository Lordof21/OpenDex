"""PC ⟷ phone continuity: handoff, reclaim, and the background focus watchdog
(Karar: Display Migration Continuity).

Split out of window_manager.py's "continuity, handoff & reclaim" section.
Owns no session lifecycle of its own — it reads/mutates the SAME
``WindowSession`` dict WindowManager owns (passed in by reference, never
copied) and defers back into WindowManager for two things outside its scope:
the currently-bound device serial (``serial_getter`` — WindowManager's own
``self._serial`` can change across a device switch, so this is read fresh on
every call rather than captured once at construction) and unfreezing a
session whose encoder has actually stopped (``unfreeze_locked``).

Callers (WindowManager.handoff_window_to_phone / reclaim_window) are
responsible for holding the device-wide lifecycle lock for the duration of
these calls, same as every other ``_locked``-suffixed WindowManager operation.
"""
from __future__ import annotations

import asyncio

from ...device import android_shell
from . import deps
from .common import Geometry, Landing, is_web_rendered_app, log
from .manager import HandoffManager

__all__ = ["Geometry", "HandoffManager", "Landing", "android_shell", "asyncio", "deps", "is_web_rendered_app", "log"]
