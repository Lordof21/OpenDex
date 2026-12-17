# ruff: noqa: F401 — the package re-exports what the single module used to expose
"""Eco Workspace — N adet Android task'ının TEK bir paylaşımlı VirtualDisplay
ve TEK bir MediaCodec/encoder oturumunu paylaşarak freeform pencereler olarak
yaşadığı mod (Karar: Hibrit Pencereleme Faz 3, bkz.
HIBRIT_WINDOWING_VE_TOMURCUK_MIMARISI_PLANI.md §4.1).

Sorumluluk sınırı: bu modül SADECE paylaşımlı VD'nin yaşam döngüsünü ve
içindeki task'ların launch/resize/remove işlemlerini yönetir. WindowManager
tek bir WindowSession ile (workspace_id="eco" işaretli) bunu temsil eder —
TitleBar, focus, minimize gibi her şey mevcut kod yollarından değişmeden
geçer; sadece video KAYNAĞI N görev arasında paylaşılır.

DURUM (gerçek cihaz doğrulaması gerekli): `--activity-launch-bounds` CLI
flag'inin var olup olmadığı ve `dumpsys activity`'nin bounds'u tam olarak bu
regex ile eşleşip eşleşmeyeceği doğrulanmadı. Kod bunu İYİMSER DENE + ÖLÇ +
KANITLANMIŞ FALLBACK'E DÜŞ deseniyle (capability_probe.py'nin encoder_limit
önbellekleme deseninin aynısı) baştan güvenli hale getirdi; ilk gerçek cihaz
turunda tek doğrulanması gereken budur.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import math
import re
import shlex
import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Callable

from ...config import Settings
from ...device import android_shell
from ...device.adb import Adb
from ...device.device_manager import DeviceNotBoundError
from ...device.phone_footprint import WORKSPACE_ITEMS as FOOTPRINT_WORKSPACE_ITEMS
from ...device.phone_footprint import bind_script as footprint_bind_script
from ...device.phone_footprint import normalize_policy as normalize_footprint_policy
from ...events import EventBus, cancel_and_wait, spawn_background
from ...logging_config import window_logger
from ...schemas import DeviceProfile, WindowState
from ...streams.broadcaster import BroadcasterRegistry
from ...storage import settings_db
from ..scrcpy_launcher import ScrcpyServer
from ..spawn_profile import bring_up_server, user_stream_quality
from ..task_movement import move_task_to_display
from ..task_windowing import FREEFORM, TaskWindowingState, read_task_windowing, settle_task_windowing, task_block
from ..workspace_slots import WorkspaceSlots, fit_to_canvas
from .. import surfaceflinger_probe

if TYPE_CHECKING:
    from ..window_manager import WindowSession

from .common import log
from .geometry import (
    ANCHOR_MARKER, ANCHOR_PACKAGE, COLLAPSED_AREA_RATIO, DENSITY_MODES, MINI_SCALE_RATIO_CEILING, MemberCheck, TaskBounds, WorkspaceTask,
    _MAX_ANDROID_DENSITY, _MAX_SCALE, _MIN_SCALE, _SCALE_EPSILON, _same_box, android_density, android_to_visible_bounds, collapse_reason,
    freeform_start_command, is_mini_scale, layout_class, next_freeform_scale, parse_mini_task_info, visible_to_android_bounds,
)
from .manager import EcoWorkspaceManager
