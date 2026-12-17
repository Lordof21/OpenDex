# ruff: noqa: F401 — the package re-exports what the single module used to expose
"""Window orchestration.

One scrcpy server instance per window (own scid, own virtual display via
``new_display``), plus the shared session audio owned by
:class:`~app.streams.audio_stream.SessionAudio`.

This module is the composition root and public API surface for window
lifecycle (open/close/bind) — the actual heavy logic for the other lifecycle
concerns lives in sibling modules this class composes:
  * session_reconfigure.py — freeze/unfreeze/resize, the video pump
  * budget_reallocator.py  — visibility/focus-driven FPS budget, quality settings
  * handoff_manager.py     — PC<->phone handoff/reclaim, focus watchdog
  * window_lifecycle_coordinator.py — AppLock wait + Stealth DPI + task migration

Every public method above delegates to the matching composed object while
holding ``self._lock`` for the duration of the call.

Concurrency: every public method that touches a window's lifecycle (open,
close, freeze, unfreeze, resize, visibility/focus reallocation) acquires
``self._lock`` exactly once. This is not incidental — it fixes a real crash:
opening two windows in quick succession (each independently triggering an
auto-resize when the "gerçek çözünürlük" setting is on) used to run their
freeze+unfreeze cycles concurrently, since only ``open_window`` was ever
guarded. Two encoder teardown/setup sequences interleaving could transiently
ask the device for more simultaneous MediaCodec sessions than its hardware
limit — observed on a real device as the scrcpy server process dying with a
bare "Aborted" (a native abort, not a clean Java exception). Serializing
every lifecycle operation through one lock guarantees the device never sees
more than one in-flight open/close/reconfigure at a time, regardless of how
many concurrent HTTP requests the frontend fires.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time
import uuid
from dataclasses import dataclass
from collections.abc import Awaitable, Callable
from typing import Any, Literal

from ...config import Settings
from ...device import android_shell, daemon_registry
from ...device.adb import Adb
from ...device.capability_probe import CapabilityProbe
from ...device.device_manager import DeviceManager, DeviceNotBoundError
from ...device.phone_footprint import BIND_ITEMS as FOOTPRINT_BIND_ITEMS
from ...device.phone_footprint import bind_script as footprint_bind_script
from ...device.phone_footprint import normalize_policy as normalize_footprint_policy
from ...events import EventBus, cancel_and_wait, spawn_background
from ...logging_config import window_logger
from ...schemas import (
    DeviceProfile,
    EncoderStressTestResult,
    ProjectSettings,
    VisibilityState,
    WindowHandle,
    WindowState,
)
from ...storage import settings_db
from ...streams.app_audio import AudioWindow
from ...streams.broadcaster import BroadcasterRegistry
from ...streams.audio_stream import SessionAudio
from ...telemetry import markers as load_markers
from .. import resource_budget, web_reload
from ..budget_reallocator import BudgetReallocator
from ..density_reconciler import DensityReconciler, RefreshOutcome, Snapshot
from ..display_ids import is_virtual_display_id, known_display_id
from ..dpi_policy import negotiate_dpi
from ..eco_workspace import ANCHOR_MARKER, EcoWorkspaceManager, MemberCheck
from ..transition_gate import TransitionGate
from ..encoder_stress_test import StressTestBusyError, run_encoder_stress_test  # noqa: F401 (StressTestBusyError re-exported: app/api/v1/endpoints/devices.py imports it from here)
from ..app_presence import AppPresenceMonitor
from ..app_restart import AppRestartOutcome, restart_app
from ..cdp_refresh import (
    capture_window_place,
    has_window_place,
    land_window_watcher_on_phone,
    release_all_browser_watchers,
    settle_window_place,
    stop_browser_auto_attach_watcher,
    update_window_place,
)
from ..display_limits import cap_display_size
from ..handoff_manager import HandoffManager
from ..parked_apps import ParkedAppRefresher
from ..mirror_packages import is_internal_package, is_mirror_package
from ..resize_gate import ResizeGate
from ..session_table import SessionTable
from ..spawn_profile import bring_up_server, spawn_window_server
from ..session_reconfigure import (  # noqa: F401 (FlexResizeUnsupportedError re-exported: tests import it from here)
    FlexResizeUnsupportedError,
    SessionReconfigurer,
    resolution_aware_bitrate,
)
from ..task_movement import move_task_to_display
from ..task_teleporter import TaskTeleporter
from ..window_lifecycle_coordinator import (
    applock_alive_probe,
    applock_display_probe,
    coordinate_window_lifecycle,
    wait_for_app_lock_unlock,
)
from ..scrcpy_launcher import ControlSocket, ScrcpyServer, live_servers, reap_stale_forwards, serialize_start_app
from .common import log
from .manager import WindowManager
from .session import (
    DEFAULT_DISPLAY_H,
    DEFAULT_DISPLAY_W,
    MIN_API_FOR_VIRTUAL_DISPLAY_LAUNCH,
    EncoderLimitError,
    UnsupportedDeviceError,
    WindowSession,
)
