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

from ..config import Settings
from ..device import android_shell, daemon_registry
from ..device.adb import Adb
from ..device.capability_probe import CapabilityProbe
from ..device.device_manager import DeviceManager, DeviceNotBoundError
from ..device.phone_footprint import BIND_ITEMS as FOOTPRINT_BIND_ITEMS
from ..device.phone_footprint import bind_script as footprint_bind_script
from ..device.phone_footprint import normalize_policy as normalize_footprint_policy
from ..events import EventBus, cancel_and_wait, spawn_background
from ..logging_config import window_logger
from ..schemas import (
    DeviceProfile,
    EncoderStressTestResult,
    ProjectSettings,
    VisibilityState,
    WindowHandle,
    WindowState,
)
from ..storage import settings_db
from ..streams.app_audio import AudioWindow
from ..streams.broadcaster import BroadcasterRegistry
from ..streams.audio_stream import SessionAudio
from ..telemetry import markers as load_markers
from . import resource_budget, web_reload
from .budget_reallocator import BudgetReallocator
from .density_reconciler import DensityReconciler, RefreshOutcome, Snapshot
from .display_ids import is_virtual_display_id, known_display_id
from .dpi_policy import negotiate_dpi
from .eco_workspace import ANCHOR_MARKER, EcoWorkspaceManager, MemberCheck
from .transition_gate import TransitionGate
from .encoder_stress_test import StressTestBusyError, run_encoder_stress_test  # noqa: F401 (StressTestBusyError re-exported: app/api/v1/endpoints/devices.py imports it from here)
from .app_presence import AppPresenceMonitor
from .app_restart import AppRestartOutcome, restart_app
from .cdp_refresher import (
    capture_window_place,
    has_window_place,
    land_window_watcher_on_phone,
    release_all_browser_watchers,
    settle_window_place,
    stop_browser_auto_attach_watcher,
    update_window_place,
)
from .display_limits import cap_display_size
from .handoff_manager import HandoffManager
from .parked_apps import ParkedAppRefresher
from .mirror_packages import is_internal_package, is_mirror_package
from .resize_gate import ResizeGate
from .session_table import SessionTable
from .spawn_profile import bring_up_server, spawn_window_server
from .session_reconfigure import (  # noqa: F401 (FlexResizeUnsupportedError re-exported: tests import it from here)
    FlexResizeUnsupportedError,
    SessionReconfigurer,
    resolution_aware_bitrate,
)
from .task_movement import move_task_to_display
from .task_teleporter import TaskTeleporter
from .window_lifecycle_coordinator import (
    applock_alive_probe,
    applock_display_probe,
    coordinate_window_lifecycle,
    wait_for_app_lock_unlock,
)
from .scrcpy_launcher import ControlSocket, ScrcpyServer, live_servers, reap_stale_forwards, serialize_start_app

log = logging.getLogger(__name__)

# Android 10+ restricts activity starts on virtual displays; scrcpy's TRUSTED
# display + shell context lifts it. Below API 29
# there is no pre-check API and starts raise SecurityException — we refuse with
# an actionable error instead of letting the user hit a raw crash.
MIN_API_FOR_VIRTUAL_DISPLAY_LAUNCH = 29

DEFAULT_DISPLAY_W = 1280
DEFAULT_DISPLAY_H = 720


class EncoderLimitError(RuntimeError):
    """All hardware encoder sessions are in use — close/minimize a window first."""


class UnsupportedDeviceError(RuntimeError):
    pass


@dataclass
class WindowSession:
    state: WindowState
    server: ScrcpyServer
    pump_task: asyncio.Task | None = None
    target_display_w: int = DEFAULT_DISPLAY_W  # Requested virtual display width (Android VD size)
    target_display_h: int = DEFAULT_DISPLAY_H  # Requested virtual display height (Android VD size)
    stream_w: int = DEFAULT_DISPLAY_W          # Negotiated video stream width (max_size scaled)
    stream_h: int = DEFAULT_DISPLAY_H          # Negotiated video stream height (max_size scaled)
    # "Sticky" per-session — freeze/unfreeze (budget reallocation, minimize
    # restore) must reuse whatever dpi a resize last set, not silently revert
    # to the phone default. Set properly whenever the session is constructed.
    dpi: int = 0
    # Same stickiness for encoder quality (the Settings panel). Read once
    # from the persisted ProjectSettings when the session is created/last
    # explicitly updated, then reused on every ordinary freeze/unfreeze
    # (minimize-restore, resize) — a trivial minimize should not need a DB
    # round-trip, and it must not silently drift back to some other default.
    max_fps: int = 0
    video_bit_rate: int = 0
    max_size: int = 0
    # Uygulama kilidi: "Tekrar dene" her seferinde `applock_gen`'i artırır → eski bekleyici
    # sessizce çıkar. `lifecycle_task`/`applock_task` eskiden başıboştu; pencere kapanırken İPTAL edilirler
    # (kapanmış pencere için yanlış "kilit açıldı" bildirimi yayınlanmasın).
    applock_gen: int = 0
    lifecycle_task: asyncio.Task | None = None
    applock_task: asyncio.Task | None = None
    # When this window's server was last asked for a keyframe (monotonic; SessionReconfigurer.request_keyframe).
    keyframe_requested_at: float = float("-inf")
    # The app locks the display orientation: a landscape resize comes back rotated (see SessionReconfigurer._resolve_resize_ack).
    rotates_on_resize: bool = False
    # Set while the window's app stands on the PHONE after a pre-landing resized this window's display to the phone's own
    # size and density (handoff_manager.Landing): what the display has to return to before the app comes back.
    landing: Any = None
    # The user closed this window (window_manager.close_window): from that instant it is not listed, never reused by an
    # open, never healed — whatever the teardown behind it is still waiting for (the device lock, a stuck adb call).
    closing: bool = False
    # The in-place rebuild of this window after a link drop (heal_links), so closing it can abort the rebuild.
    heal_task: asyncio.Task | None = None

    def handle(self, **extra: Any) -> WindowHandle:
        """The window as the frontend sees it. An Eco member's stream lives on the ANCHOR (state.ws_url);
        /ws/video/{member_id} does not exist for it."""
        return WindowHandle(
            window_id=self.state.window_id,
            package=self.state.package,
            ws_url=self.state.ws_url or f"/ws/video/{self.state.window_id}",
            display_w=self.stream_w,
            display_h=self.stream_h,
            **extra,
        )

    @property
    def display_w(self) -> int:
        """Negotiated video stream width used for touch coordinate injection."""
        return self.stream_w

    @property
    def display_h(self) -> int:
        """Negotiated video stream height used for touch coordinate injection."""
        return self.stream_h

    @property
    def control(self) -> ControlSocket | None:
        return self.server.sockets.control if self.server.sockets else None


class WindowManager:
    def __init__(
        self,
        adb: Adb,
        settings: Settings,
        events: EventBus,
        broadcasters: BroadcasterRegistry,
        session_audio: SessionAudio,
        capability_probe: CapabilityProbe,
        device_manager: DeviceManager,
        daemon_client: Any = None,
    ) -> None:
        self._adb = adb
        self._settings = settings
        self._events = events
        self._broadcasters = broadcasters
        self._session_audio = session_audio
        self._probe = capability_probe
        self._devices = device_manager
        self._daemon_client = daemon_client
        # What the user lets OpenDeX change on the phone itself (device/phone_footprint.py); None (tests) = everything.
        self._phone_footprint: Any = None
        # Shared by reference with every composed component below; membership changes are observable (per-window
        # audio follows them — see set_app_audio).
        self._sessions: SessionTable = SessionTable()
        self._app_audio_unsubscribe: Any = None
        self._serial: str | None = None
        self._android_id: str | None = None
        self._profile: DeviceProfile | None = None
        self._z_counter = 0
        self._handoff_monitor_task: asyncio.Task | None = None
        self._orphan_reaper_task: asyncio.Task | None = None
        # Serializes ALL window lifecycle operations device-wide — see module
        # docstring. asyncio.Lock is not reentrant, so any method that needs
        # to call another lifecycle operation while already holding it must
        # call the composed object's method directly, never a public wrapper
        # (that would try to reacquire the lock and deadlock).
        self._lock = asyncio.Lock()
        # package -> monotonic deadline: while it runs, focusing that app's window does NOT send the launcher START_APP (see hold_launch).
        self._launch_held: dict[str, float] = {}
        self._launch_checks: set[str] = set()  # windows whose focus "is the app still there?" check is running
        # window_id -> its teardown task, from the moment the user closed it (close_window) until it is gone.
        self._closers: dict[str, asyncio.Task] = {}
        # heal_links runs one window at a time under `_lock` (so a close/open can interleave between windows); this keeps
        # two heals from interleaving with EACH OTHER.
        self._heal_lock = asyncio.Lock()
        # Per-window resize safety belt (resize_gate.py): waited out BEFORE `_lock`, so a window sitting out its
        # interval never delays another window. Keys: window_id (display resize), "task:<window_id>" (Workspace task).
        self._resize_gates: dict[str, ResizeGate] = {}
        self._browser_landings: set[asyncio.Task] = set()   # browsers being put on the phone's tab identity after their window closed
        # Set between quiesce_for_transport_switch and the rebuild: window_id -> the task parked on display 0 (None:
        # none found) for standalone windows, and the Workspace members parked alongside.
        self._switch_windows: dict[str, str | None] | None = None
        self._switch_workspace: list[str] = []
        # async () -> bool (ConnectionSupervisor.link_dropped), set by set_link_probe; None: nothing watches the link.
        self._link_probe: Callable[[], Awaitable[bool]] | None = None

        # The one place that decides when an app PROCESS must be reborn because the density it lives under changed
        # (density_reconciler.py). Shared by every component that changes a density: open/warm transfer, live DPI,
        # handoff, reclaim, Workspace<->phone.
        self._density = DensityReconciler(
            adb, settings,
            serial_getter=lambda: self._serial,
            daemon_getter=lambda: self._daemon_client,
            api_level_getter=lambda: self._profile.android_api if self._profile is not None else None,
        )
        # Keeps the phone's own screen free of the snapshot a resize leaks onto it (transition_gate.py).
        self._transition_gate = TransitionGate(
            adb,
            serial_getter=lambda: self._serial,
            enabled=settings.RESIZE_SUPPRESS_TRANSITION,
            tail_s=settings.RESIZE_TRANSITION_TAIL_S,
            allowed=lambda: self._footprint_allows("transition_animation"),
        )
        self._reconfigure = SessionReconfigurer(
            adb, settings, events, broadcasters, self._sessions,
            serial_getter=lambda: self._serial,
            profile_getter=lambda: self._profile,
            android_id_getter=lambda: self._android_id,
            daemon_client_getter=lambda: self._daemon_client,
            density=self._density,
            transition_gate=self._transition_gate,
            # Lazy lambda: self._eco_workspace is constructed BELOW this
            # point (it itself depends on self._reconfigure.start_video_pump),
            # so it cannot be referenced eagerly here — only by the time this
            # callback actually fires at runtime is it guaranteed to exist.
            # (never during a transport switch: the shared display is being moved on purpose, its members survive)
            on_anchor_pump_terminated=lambda window_id: (
                None if self._switch_windows is not None
                else self._eco_workspace.notify_anchor_pump_terminated(window_id)
            ),
            # Same lazy reason: the handoff decision belongs to HandoffManager, constructed below.
            on_window_pump_ended=lambda session: self._handoff.on_pump_ended(session),
            link_dropped=lambda: self._link_dropped(),
        )
        self._budget = BudgetReallocator(
            events, settings, self._sessions,
            profile_getter=lambda: self._profile,
            bump_z=self._bump_z,
            freeze_locked=self._reconfigure.freeze,
            unfreeze_locked=self._reconfigure.unfreeze,
        )
        self._handoff = HandoffManager(
            adb, settings, events, self._sessions,
            serial_getter=lambda: self._serial,
            unfreeze_locked=self._reconfigure.unfreeze,
            daemon_client_getter=lambda: self._daemon_client,
            on_eco_member_on_phone=self._schedule_eco_member_on_phone,
            lock=self._lock,
            density=self._density,
            resize_display=self._resize_display_for_handoff,
        )
        # Apps parked on the phone by an X on their window are refreshed when the user opens them there (parked_apps.py).
        self._parked_apps = ParkedAppRefresher(
            adb, events, self._density,
            serial_getter=lambda: self._serial,
            has_window=lambda pkg: any(s.state.package == pkg for s in self._sessions.values()),
        )
        self._eco_workspace = EcoWorkspaceManager(
            adb, settings, events, self._sessions,
            serial_getter=lambda: self._serial,
            profile_getter=lambda: self._profile,
            start_video_pump=self._reconfigure.start_video_pump,
            broadcasters=broadcasters,
            daemon_client_getter=lambda: self._daemon_client,
            arrival_hook=self._guard_workspace_arrival,
            footprint_getter=lambda: self._phone_footprint,
        )
        self._teleporter = TaskTeleporter(
            adb, settings, events, self._sessions, self._eco_workspace,
            serial_getter=lambda: self._serial,
            start_video_pump=self._reconfigure.start_video_pump,
            daemon_client_getter=lambda: self._daemon_client,
            density=self._density,
        )
        # "The app of this window was closed on the phone": task snapshots from the daemon.
        self._presence = AppPresenceMonitor(
            events, self._sessions,
            workspace_display_getter=lambda: self._eco_workspace.display_id,
            # A transport switch parks every app on the phone for a few seconds: not "closed by the user".
            is_parked=lambda wid: self._switch_windows is not None or self._is_parked_member(wid),
            close_window=self.close_window,
            behavior_getter=self._app_closed_behavior,
            request_snapshot=self._request_tasks_snapshot,
            # A window whose scrcpy server died with the adb link lost its display and its task: heal_links rebuilds it —
            # it is not "closed on the phone".
            link_dropped=lambda: self._link_dropped(),
            server_alive=self._display_server_alive,
        )

    async def _resize_display_for_handoff(
        self, window_id: str, width: int, height: int, dpi: int, *, in_place_only: bool,
    ) -> bool:
        """HandoffManager's hook: the window's display to ``width``×``height`` @ ``dpi`` — size and density in ONE step —
        under the lifecycle lock the caller already holds (never `resize_window`: it would queue for that lock). The
        density is the caller's to settle (``settle=False``). ``in_place_only``: only a resize that keeps the display and
        the app on it (flex); False lets the rebuild fallback run too. Returns whether the display now has the geometry."""
        session = self._sessions.get(window_id)
        profile = self._profile
        if session is None or session.state.frozen or session.control is None:
            return False
        project = await settings_db.get_project_settings()
        if in_place_only and not (profile is not None and self._reconfigure.flex_display_ok(profile, project)):
            return False
        await self._reconfigure.resize(window_id, width, height, dpi, project=project, settle=False)
        return (session.target_display_w, session.target_display_h, session.dpi) == (width, height, dpi)

    def _is_parked_member(self, window_id: str) -> bool:
        task = self._eco_workspace.get_task(window_id)
        return bool(task and task.parked)

    @staticmethod
    async def _app_closed_behavior() -> str:
        return (await settings_db.get_project_settings()).app_closed_behavior

    async def _request_tasks_snapshot(self) -> bool:
        daemon = self._daemon_client
        return bool(daemon is not None and await daemon.request_tasks_snapshot())

    def _bump_z(self) -> int:
        """Shared z-index counter — also incremented directly by
        `_open_window_locked` for a freshly created session; exposed as a
        callback so budget_reallocator.py's `focus()` can bump the SAME
        counter without owning it."""
        self._z_counter += 1
        return self._z_counter

    # ------------------------------------------------------------------ session

    async def bind_device(self, serial: str, android_id: str) -> DeviceProfile:
        self._serial = serial
        self._android_id = android_id
        self._profile = await self._probe.get_or_probe(serial, android_id)
        # ONE adb round trip; `;` keeps each setting independent of the others' failure:
        #  * stay_on_while_plugged_in is NOT touched here: it is held only while windows are open (device/phone_awake.py);
        #  * freeform + forced-resizable activities (windows and the Workspace);
        #  * force_desktop_mode_on_external_displays 0 — dedicated virtual displays open fullscreen, not freeform;
        #  * never lock Display 0's orientation globally (WindowManagerService watchdog deadlocks / reboots on
        #    HyperOS/MIUI) — virtual displays handle orientation per display (-d);
        #  * no leftover overlay displays.
        # Each is a "phone footprint" the user may hand back to the phone (device/phone_footprint.py): those are not written,
        # and a value an earlier OpenDeX session left behind is removed instead.
        if self._phone_footprint is not None:
            await self._phone_footprint.refresh_policy()
            bind_cmd = self._phone_footprint.bind_script()
        else:
            bind_cmd = footprint_bind_script(normalize_footprint_policy(None), FOOTPRINT_BIND_ITEMS)
        with contextlib.suppress(Exception):
            await self._adb.shell(bind_cmd, serial=serial)
        if self._handoff_monitor_task is None or self._handoff_monitor_task.done():
            self._handoff_monitor_task = asyncio.create_task(self._handoff.run_monitor_loop(), name="handoff-watchdog")
        if self._orphan_reaper_task is None or self._orphan_reaper_task.done():
            self._orphan_reaper_task = asyncio.create_task(self._run_orphan_reaper(), name="orphan-server-reaper")
        return self._profile

    @property
    def profile(self) -> DeviceProfile | None:
        return self._profile

    def list_windows(self) -> list[WindowState]:
        # "eco-anchor" is EcoWorkspaceManager's own internal video-pump/WS
        # routing session (see eco_workspace.py) — not a real window, must
        # never leak to the frontend.
        return [s.state for s in self._sessions.values() if s.state.workspace_id != ANCHOR_MARKER and not s.closing]

    def get_session(self, window_id: str) -> WindowSession | None:
        return self._sessions.get(window_id)

    def get_session_by_package(self, package: str) -> WindowSession | None:
        """Finds active window session for a given Android package name."""
        for s in self._sessions.values():
            if s.state.package == package and not s.closing:
                return s
        return None

    def set_daemon_client(self, daemon_client: Any) -> None:
        """Attaches the device daemon client for sub-millisecond Binder IPC operations."""
        self._daemon_client = daemon_client

    def set_phone_footprint(self, footprint: Any) -> None:
        """Attaches the user's choice of what OpenDeX may change on the phone itself (device/phone_footprint.py)."""
        self._phone_footprint = footprint

    def _footprint_allows(self, item_id: str) -> bool:
        return self._phone_footprint is None or self._phone_footprint.allows(item_id)

    async def release_transition_gate(self) -> None:
        """The user handed the transition animation back to the phone: a held gate gives the value back now."""
        await self._transition_gate.restore_now()

    def set_link_probe(self, probe: Callable[[], Awaitable[bool]]) -> None:
        """The connection supervisor's "did the adb link drop?" question, asked when a window's server dies."""
        self._link_probe = probe

    async def _link_dropped(self) -> bool:
        """True while a link drop is being recovered. Handoff detection is held (with a lease) from the first sign of it:
        whatever the phone does with the dead displays' apps meanwhile is the drop's doing, not the user opening them
        there (a completed heal_links lifts the hold)."""
        dropped = self._link_probe is not None and await self._link_probe()
        if dropped:
            self._handoff.hold("link_drop", lease_s=self.LINK_DROP_HOLD_S)
        return dropped

    def subscribe_sessions(self, listener: Callable[[], None]) -> Callable[[], None]:
        """`listener` runs (synchronously, cheap) whenever a session is added or dropped, by any component."""
        return self._sessions.subscribe(listener)

    def has_windows(self) -> bool:
        return any(s.state.workspace_id != ANCHOR_MARKER for s in list(self._sessions.values()))

    def has_phone_handoff(self) -> bool:
        """A window whose app was handed over to the phone's own screen (it is used there, not in OpenDex, right now)."""
        return any(s.state.handoff_to_phone and not s.closing for s in list(self._sessions.values()))

    def set_app_audio(self, app_audio: Any) -> None:
        """Per-window audio (streams/app_audio.py) follows the open windows: every session added or dropped — by
        any component sharing the table — requests one coalesced reconcile. Never awaited here: a daemon RPC must
        not run under the window lifecycle lock."""
        if self._app_audio_unsubscribe is not None:
            self._app_audio_unsubscribe()
        self._app_audio_unsubscribe = (
            self._sessions.subscribe(app_audio.request_sync) if app_audio is not None else None
        )

    def stream_inventory(self) -> list[dict[str, Any]]:
        """Every live video stream with its broadcaster's cumulative byte/packet counters (the Telefon Yükü panel turns
        them into Mbps and packets/s). An Eco member has no stream of its own: the anchor carries the shared one."""
        out: list[dict[str, Any]] = []
        for wid, s in list(self._sessions.items()):
            if s.state.workspace_id == "eco":
                continue
            broadcaster = self._broadcasters.get(wid)
            stats = broadcaster.stats() if broadcaster is not None else {}
            out.append({
                "window_id": wid,
                "package": "Eco Workspace" if s.state.workspace_id == ANCHOR_MARKER else s.state.package,
                "w": s.stream_w, "h": s.stream_h, "target_fps": s.max_fps or s.state.fps, "dpi": s.dpi or None,
                "paused": bool(s.state.frozen),
                "bytes": stats.get("bytes_total", 0), "packets": stats.get("packets_total", 0),
                "counting_s": stats.get("counting_s"),
            })
        return out

    def open_packages(self) -> list[str]:
        """Apps currently shown in OpenDeX (window or Workspace member): the load monitor tracks their processes."""
        return sorted({
            s.state.package for s in self._sessions.values()
            if s.state.workspace_id != ANCHOR_MARKER and not is_internal_package(s.state.package)
        })

    def audio_windows(self) -> dict[str, AudioWindow]:
        """window_id → AudioWindow(package, on_phone) for every real window (the Workspace anchor is plumbing)."""
        return {
            wid: AudioWindow(package=s.state.package, on_phone=bool(s.state.handoff_to_phone))
            for wid, s in list(self._sessions.items())
            if s.state.workspace_id != ANCHOR_MARKER
        }

    async def wait_playback_stable(self, package: str) -> str:
        """The app's audio route is about to be taken apart (app_audio.AppAudioRouter): holds it back, for a few seconds at most,
        while the app's player is in the middle of a track change (playback_continuity.PlaybackContinuity.wait_stable)."""
        return await self._handoff.playback.wait_stable(package)

    async def resume_playback_after_route(self, package: str) -> str:
        """The sound is back on the phone: an app whose player paused itself because its audio capture ended is played again
        (playback_continuity.PlaybackContinuity.resume_after_route_change)."""
        return await self._handoff.playback.resume_after_route_change(package)

    @property
    def active_window_count(self) -> int:
        return len(self._sessions)

    def _active_encoder_count(self) -> int:
        # Eco Workspace üyeleri (workspace_id == "eco") PAYLAŞIMLI TEK bir
        # encoder'ı kullanıyor — bu maliyet zaten "eco-anchor" işaretli TEK
        # session tarafından temsil ediliyor. Üyeleri burada da saymak O(N)
        # sayardı ve Eco Workspace'in tüm amacını (encoder tasarrufu) fiilen
        # iptal ederdi (bkz. eco_workspace.py).
        count = 0
        for s in self._sessions.values():
            if s.state.frozen:
                continue
            if s.state.workspace_id == "eco":
                continue
            if s.state.workspace_id == ANCHOR_MARKER and not s.server.is_alive:
                # Güvenlik ağı: paylaşımlı VD'nin video pompası dış etkenle
                # (örn. Android tarafında VD çökmesi) koptuysa ama hayalet
                # anchor session henüz temizlenmediyse, ölü encoder'ı
                # bütçede saymaya devam etmeyelim.
                continue
            count += 1
        return count

    # ------------------------------------------------------------------ open

    async def open_window(
        self,
        package: str,
        *,
        display_w: int = DEFAULT_DISPLAY_W,
        display_h: int = DEFAULT_DISPLAY_H,
        dpi: int | None = None,
        display_mode: Literal["maximized", "windowed"] = "windowed",
        auto_start_app: bool = True,
    ) -> WindowHandle:
        async with self._lock:
            return await self._open_window_locked(
                package,
                display_w=display_w,
                display_h=display_h,
                dpi=dpi,
                display_mode=display_mode,
                auto_start_app=auto_start_app,
            )

    async def _reuse_existing_window_if_open(
        self, package: str, is_mirror: bool, auto_start_app: bool,
    ) -> WindowHandle | None:
        """If a window for this package is already open, bring it to focus
        (unfreezing / reclaiming from phone / restarting the app as needed)
        and return its handle — the caller must return this instead of
        opening a second window for the same package."""
        for s in list(self._sessions.values()):
            if s.state.package != package or s.closing:
                continue
            wlog = window_logger(__name__, s.state.window_id)
            wlog.info("existing window for %s found (%s); bringing to focus", package, s.state.window_id)
            # Telefona park edilmiş Workspace üyesinin sunucusu BİLEREK yoktur (paylaşımlı VD, canlı
            # üye kalmayınca serbest bırakıldı) — "ölü oturum" sayılıp kapatılırsa telefondaki uygulama
            # force-stop edilirdi.
            parked_eco = s.state.workspace_id == "eco" and s.state.handoff_to_phone
            # If server process has unexpectedly died or crashed, clean up the stale session so it can reopen fresh
            if not s.state.frozen and not parked_eco and not s.server.is_alive:
                wlog.warning("existing session for %s is dead (server process not alive); closing to reopen fresh", package)
                # Runs under open_window's lock: the LOCKED body, never the public close_window (asyncio.Lock is not
                # reentrant — calling the wrapper here waited on itself forever and froze every window operation).
                await self._close_window_locked(s.state.window_id)
                return None
            if s.state.frozen:
                try:
                    await self._reconfigure.unfreeze(s.state.window_id)
                except Exception:
                    # A window frozen by a link drop whose rebuild keeps failing would otherwise answer EVERY open of this
                    # app with the same error: the user could neither close it nor reopen the app. Its server is gone
                    # anyway, so drop the leftover and open the app fresh (a link that is really down fails that open
                    # honestly — with the broken window already out of the way).
                    wlog.warning("frozen window for %s could not be woken; dropping it to open fresh", package, exc_info=True)
                    await self._close_window_locked(s.state.window_id)
                    return None
            elif s.state.handoff_to_phone:
                await self._reclaim_locked(s.state.window_id)
            else:
                task_on_d0 = None
                if self._adb and self._serial and not is_mirror:
                    with contextlib.suppress(Exception):
                        from app.device.deep_navigator import find_task_id_for_package
                        task_on_d0 = await find_task_id_for_package(self._adb, package, display_id="0", serial=self._serial)
                if task_on_d0:
                    wlog.info("Task for %s is on phone (Display 0); reclaiming via Stealth DPI...", package)
                    await self._reclaim_locked(s.state.window_id)
                elif s.control is not None and not is_mirror and auto_start_app:
                    with contextlib.suppress(Exception):
                        await s.control.send(serialize_start_app(package))
            await self._budget.focus(s.state.window_id)
            return s.handle()
        return None

    async def _ensure_encoder_budget_available(self, project: ProjectSettings) -> None:
        """Raises EncoderLimitError if opening one more window would exceed
        this device's probed (not assumed) concurrent-encoder limit."""
        effective_limit = resource_budget.get_effective_encoder_limit(
            self._profile, project.custom_encoder_limit
        )
        if self._active_encoder_count() >= effective_limit:
            log.warning(
                "encoder_limit_hit: %d/%d sessions active, packages=%s",
                self._active_encoder_count(),
                effective_limit,
                [(s.state.window_id, s.state.package) for s in self._sessions.values()],
            )
            await self._events.emit(
                "encoder_limit_hit", max_windows=effective_limit
            )
            raise EncoderLimitError(
                f"Encoder limiti dolu ({effective_limit}); "
                "önce bir pencere kapatın veya küçültün."
            )

    def _negotiate_dpi_and_bitrate(
        self,
        display_w: int,
        display_h: int,
        dpi: int | None,
        project: ProjectSettings,
        wlog: logging.LoggerAdapter,
    ) -> tuple[int, int]:
        """Resolves the DPI to spawn at (explicit override > custom DPI >
        target-dp-derived > device default) and the bitrate floor for this
        resolution (see resolution_aware_bitrate's docstring)."""
        chosen_dpi = negotiate_dpi(display_w, display_h, dpi, project, self._settings.VIRTUAL_DISPLAY_DPI)

        wlog.debug(
            "dpi_negotiation_diagnostic: display=%dx%d, passed_dpi=%s, db_custom_dpi=%s, db_target_dp=%s => resolved chosen_dpi=%d (calculated smallestWidthDp=%.1f dp)",
            display_w, display_h, dpi, project.custom_dpi, project.target_dp, chosen_dpi, (min(display_w, display_h) * 160.0 / (chosen_dpi or 160))
        )
        chosen_bitrate = resolution_aware_bitrate(
            display_w, display_h, project.max_fps, project.video_bit_rate, self._settings
        )
        if chosen_bitrate != project.video_bit_rate:
            wlog.debug(
                "bitrate_floor_applied: configured=%d raised to %d for %dx%d@%dfps",
                project.video_bit_rate, chosen_bitrate, display_w, display_h, project.max_fps,
            )
        return chosen_dpi, chosen_bitrate

    async def _compute_stealth_dpi_phases(
        self,
        is_mirror: bool,
        chosen_dpi: int,
        wlog: logging.LoggerAdapter,
        package: str = "",
        stealth_enabled: bool = True,
    ) -> tuple[int, int, bool]:
        """2-Aşamalı DPI (Stealth DPI) Mekanizması:
        Faz 1: Sanal display telefonun fiziksel DPI'ı ile doğar (Display 0).
        Böylece taşınan görev (Task) display değiştirirken DPI şoku yaşamaz ve
        Chrome scroll/state korunur.
        Faz 2: Uygulama sanal display'e yerleştikten sonra display hedef
        DPI'ya çekilir.

        NOT: Yalnızca telefonda (Display 0) zaten çalışmakta olan bir görev (Task)
        varsa ve Stealth DPI kullanıcı ayarlarında aktifse devreye girer.
        Soğuk başlatmada (Cold start) sanal ekran doğrudan hedef chosen_dpi ile doğar;
        böylece 172dp dar viewport ve arayüz kırılma sorunu kökten engellenir.
        """
        phase1_dpi = chosen_dpi
        phase2_dpi = chosen_dpi
        is_stealth_active = False

        if not stealth_enabled:
            return phase1_dpi, phase2_dpi, False

        if not is_mirror and self._serial and self._adb:
            from app.device.deep_navigator import find_task_id_for_package
            try:
                task_on_phone = await find_task_id_for_package(
                    self._adb, package, display_id="0", serial=self._serial
                )
            except Exception as exc:
                wlog.debug("[STEALTH DPI] Display 0 task kontrolü hatası: %s; soğuk başlatma kabul ediliyor", exc)
                task_on_phone = None

            if not task_on_phone:
                wlog.info(
                    "❄️ [STEALTH DPI: COLD START] %s telefonda (Display 0) çalışmıyor. Sanal ekran doğrudan hedef %d DPI ile doğacak.",
                    package, chosen_dpi
                )
                return chosen_dpi, chosen_dpi, False

            physical_dpi = await android_shell.phone_density(self._adb, self._serial)
            if physical_dpi and physical_dpi != chosen_dpi:
                phase1_dpi = physical_dpi
                phase2_dpi = chosen_dpi
                is_stealth_active = True
                wlog.info(
                    "🚀 [STEALTH DPI: WARM TRANSFER] %s görevi (task_id=%s) telefondan taşınıyor: Faz 1 (fiziksel)=%d DPI -> Faz 2 (hedef)=%d DPI",
                    package, task_on_phone, phase1_dpi, phase2_dpi
                )
        return phase1_dpi, phase2_dpi, is_stealth_active

    async def _open_window_locked(
        self,
        package: str,
        *,
        display_w: int,
        display_h: int,
        dpi: int | None = None,
        display_mode: Literal["maximized", "windowed"] = "windowed",
        auto_start_app: bool = True,
    ) -> WindowHandle:
        if not (self._serial and self._profile):
            raise DeviceNotBoundError()
        is_mirror = is_mirror_package(package)
        if not is_mirror:
            self.hold_handoff(package, seconds=4.0)

        # 1. Activity-start pre-check equivalent — API gate.
        if not is_mirror and self._profile.android_api < MIN_API_FOR_VIRTUAL_DISPLAY_LAUNCH:
            raise UnsupportedDeviceError(
                "Sanal ekranda uygulama başlatma Android 10+ gerektirir "
                f"(cihaz API {self._profile.android_api})."
            )
        # 0. Windows the user already closed but whose teardown is still queued behind the lock: finish them now (their
        #    encoder slot and display must be free before a new window asks for one — usually the very app reopened).
        await self._reap_closing_locked()
        # 1. Existing window reuse check: if an open window for this package exists, bring to focus
        reused = await self._reuse_existing_window_if_open(package, is_mirror, auto_start_app)
        if reused is not None:
            return reused

        # 2. Encoder budget (probed, not assumed).
        project = await settings_db.get_project_settings()
        await self._ensure_encoder_budget_available(project)

        window_id = uuid.uuid4().hex[:12]
        wlog = window_logger(__name__, window_id)

        # 3. Virtual display via scrcpy spawn (or physical display 0 for phone mirror)
        chosen_dpi, chosen_bitrate = self._negotiate_dpi_and_bitrate(display_w, display_h, dpi, project, wlog)
        phase1_dpi, phase2_dpi, is_stealth_active = await self._compute_stealth_dpi_phases(
            is_mirror, chosen_dpi, wlog, package=package, stealth_enabled=project.stealth_dpi_enabled,
        )

        # Density birth guarantee (density_reconciler.py). The process of an app whose density changes while it lives
        # (phone 520 → window 200) is the one that keeps the phone-sized UI, so its identity is noted BEFORE anything
        # touches its density and re-checked after the move/phase 2 settled. A live process with NO task anywhere is
        # a cached leftover born under some other display's density: discard it so this launch is a real cold birth
        # ("no task on display 0" is not "no process"). With a phone task the process is warm — the coordinator
        # settles it after the move.
        density_before: Snapshot | None = None
        self._parked_apps.forget(package)   # this open settles the app itself
        stop_browser_auto_attach_watcher(package)   # the browser leaves the phone for a window: its tab overrides end here
        if not is_mirror:
            density_before = await self._density.snapshot(package)
            if density_before.identity is not None and not is_stealth_active:
                if await self._density.discard_stale_cached_process(package) == "killed":
                    density_before = Snapshot(package, None)

        # The server launches the app itself (START_APP = `am start --display N`) unless the app holds a live media session on the
        # phone (playing or paused). THAT one is MOVED by the coordinator below instead: the launch intent makes it stop its
        # player and recreate (a video playing on the phone was left STOPPED, its process then killed — field report
        # 2026-10-17), the task move leaves a playing app playing (the same move reclaim uses). An app with nothing playing is
        # launched: its task parked in the background (the window's X) can be a dead page — YouTube's watch page with an empty
        # player that never loads — and a move would carry exactly that into the window.
        server_launches_app = not is_mirror and auto_start_app
        if server_launches_app and density_before is not None and density_before.identity is not None:
            from app.device.deep_navigator import find_task_id_for_package
            with contextlib.suppress(Exception):
                if (
                    await find_task_id_for_package(self._adb, package, display_id="0", serial=self._serial)
                    and await self._density.holds_media(package)
                ):
                    server_launches_app = False

        server = ScrcpyServer(self._adb, self._settings, self._serial, daemon=self._daemon_client)
        try:
            sockets = await bring_up_server(
                server,
                lambda: spawn_window_server(
                    server,
                    package=package,
                    project=project,
                    settings=self._settings,
                    display_w=display_w,
                    display_h=display_h,
                    dpi=phase1_dpi if is_stealth_active else chosen_dpi,
                    max_size=project.max_size,
                    video_bit_rate=chosen_bitrate,
                    max_fps=project.max_fps,
                ),
                start_app=package if server_launches_app else None,
            )
        except Exception:
            wlog.exception("failed to bring up %s; cleaning up", package)
            raise

        # 4. Legacy fallback (Android ≤12 / old jar): the ONE session audio, if enabled and DeX (pc) or İkisi (both). While per-app
        #    audio owns the device (Android 13+) SessionAudio is suppressed and this is a no-op; the window's own
        #    audio follows from the session table instead (streams/app_audio.py).
        if (
            project.enable_audio
            and project.audio_output_mode in ("pc", "both")
            and not self._session_audio.running
            and self._serial
        ):
            try:
                await self._session_audio.start_session_audio(self._serial, output_mode=project.audio_output_mode)
            except Exception as exc:
                wlog.warning("session audio unavailable: %s", exc)

        wlog.info("Server started for %s (is_mirror=%s)", package, is_mirror)
        self._z_counter += 1
        disp_id_str = str(server.display_id or "")

        state = WindowState(
            window_id=window_id,
            package=package,
            width=display_w,
            height=display_h,
            z_index=self._z_counter,
            display_mode=display_mode,
            focused=True,
            fps=project.max_fps,
            ws_url=f"/ws/video/{window_id}",
            display_id=disp_id_str,
            stealth_phase=is_stealth_active,
        )
        session = WindowSession(
            state=state,
            server=server,
            target_display_w=display_w,
            target_display_h=display_h,
            # Touch/scroll coordinates MUST carry the server's ACTUAL video size (the scrcpy position mapper drops any
            # event whose screen size differs), not the requested target.
            stream_w=sockets.video_meta.width if sockets.video_meta else display_w,
            stream_h=sockets.video_meta.height if sockets.video_meta else display_h,
            dpi=chosen_dpi,
            max_fps=project.max_fps,
            video_bit_rate=chosen_bitrate,
            max_size=project.max_size,
        )
        self._sessions[window_id] = session
        self._reconfigure.start_video_pump(session)
        if self._handoff_monitor_task is None or self._handoff_monitor_task.done():
            self._handoff_monitor_task = asyncio.create_task(self._handoff.run_monitor_loop(), name="handoff-watchdog")
        wlog.info("window opened for %s (%dx%d, target=%dx%d)", package, session.stream_w, session.stream_h, display_w, display_h)
        load_markers.record("window_open", package=package, detail=f"{session.stream_w}×{session.stream_h} @ {chosen_dpi} DPI")

        if not is_mirror and self._serial:
            spawn_background(
                self._fill_seamless_handoff_prediction(window_id, package, disp_id_str),
                name=f"seamless-predict-{window_id}",
            )

        # Zero-Blink Task Migration, AppLock Coordinator & 2-Stage Stealth DPI Manager
        # (window_lifecycle_coordinator.py) — fire-and-forget background task.
        if not is_mirror and self._serial:
            session.lifecycle_task = asyncio.create_task(
                coordinate_window_lifecycle(
                    adb=self._adb,
                    events=self._events,
                    sessions=self._sessions,
                    serial=self._serial,
                    sockets=sockets,
                    wlog=wlog,
                    pkg_name=package,
                    target_server=server,
                    win_id=window_id,
                    p1_dpi=phase1_dpi,
                    p2_dpi=phase2_dpi,
                    stealth_active=is_stealth_active,
                    auto_start=auto_start_app,
                    server_launched_app=server_launches_app,
                    daemon=self._daemon_client,
                    lock=self._lock,
                    density=self._density,
                    density_before=density_before,
                    continuity=getattr(self._handoff, "playback", None),
                ),
                name=f"window-coord-{window_id}"
            )

        # 7. display_w/h in the response — frontend coordinate mapping needs it.
        return session.handle(stealth_phase=is_stealth_active)

    async def _fill_seamless_handoff_prediction(self, window_id: str, package: str, disp_id: str) -> None:
        """Best-effort, fire-and-forget: once the window's own task exists on its display, asks HandoffManager whether a
        future PC→phone move would recreate its top activity (handoff_manager.HandoffManager.predict_seamless_handoff)
        and fills `WindowState.seamless_handoff` so the frontend can show it before the user ever hands the window off.
        The app is launched by the window's own server a moment AFTER the open returns, so the task is waited for (a few
        polls), and read a second time later: the first activity on screen is often a splash with other `configChanges`
        than the app's main one. Never blocks the open; gives up silently (the icon stays hidden)."""
        from app.device.deep_navigator import find_task_id_for_package

        def alive() -> "WindowSession | None":
            session = self._sessions.get(window_id)
            return session if session is not None and not session.closing else None

        try:
            task_id = None
            for _ in range(self.SEAMLESS_PREDICT_POLLS):
                await asyncio.sleep(self.SEAMLESS_PREDICT_POLL_S)
                if alive() is None:
                    return
                task_id = await find_task_id_for_package(self._adb, package, display_id=disp_id, serial=self._serial)
                if task_id:
                    break
            if not task_id:
                return
            for delay in (0.0, self.SEAMLESS_PREDICT_RECHECK_S):
                await asyncio.sleep(delay)
                session = alive()
                if session is None:
                    return
                seamless = await self._handoff.predict_seamless_handoff(task_id)
                if seamless is not None:
                    session.state.seamless_handoff = seamless
        except Exception:  # noqa: BLE001 — a missing prediction just leaves the icon hidden
            pass

    SEAMLESS_PREDICT_POLLS = 8
    SEAMLESS_PREDICT_POLL_S = 1.5
    SEAMLESS_PREDICT_RECHECK_S = 6.0

    # ------------------------------------------------------------------ close

    # How long a close request waits for the teardown before answering anyway (it carries on in the background).
    CLOSE_WAIT_S = 4.0
    # One teardown step that talks to the phone (stopping the scrcpy server): past this it is abandoned — the orphan reaper
    # collects what it left — so a wedged adb can never hold the device lock for ever.
    TEARDOWN_STEP_TIMEOUT_S = 10.0
    # One window's in-place rebuild after a link drop.
    HEAL_WINDOW_TIMEOUT_S = 60.0

    async def close_window(self, window_id: str) -> None:
        """The user closed the window. Two phases, because the device lock can be held for a long time by someone else (a
        link-recovery rebuild, a resize whose adb calls hang) exactly when the link is in trouble:

          1. NOW, without the lock: the window is marked ``closing`` — gone from the window list (a page reload cannot
             bring it back), never reused by an open, never healed — and whatever is rebuilding it is aborted;
          2. the teardown (stop the server, free the display) runs as a background task under the lock; this call waits
             for it at most CLOSE_WAIT_S and then answers: the user's decision is already effective.

        Idempotent; never raises for a window that is already gone."""
        session = self._sessions.get(window_id)
        if session is None:
            return
        session.closing = True
        self._abort_inflight_work(session)
        task = self._closers.get(window_id)
        if task is None:
            # Referenced by `_closers` until it finishes (asyncio holds tasks weakly); `_teardown` never raises.
            task = self._closers[window_id] = asyncio.get_running_loop().create_task(
                self._teardown(window_id), name=f"close-{window_id}",
            )
        await asyncio.wait({task}, timeout=self.CLOSE_WAIT_S)

    async def _teardown(self, window_id: str) -> None:
        try:
            async with self._lock:
                await self._close_window_locked(window_id)
        except Exception:
            window_logger(__name__, window_id).exception("[WindowManager:CLOSE] kapatma tamamlanamadı — oturum kayıttan düşürüldü")
            self._sessions.pop(window_id, None)
        finally:
            self._closers.pop(window_id, None)

    def _abort_inflight_work(self, session: WindowSession) -> None:
        """Lock-free: stop what would rebuild or re-launch a window that is being closed."""
        self._cancel_lifecycle_tasks(session)
        self._density.cancel(session.state.window_id)
        task = session.heal_task
        if task is not None and not task.done():
            task.cancel()

    async def _reap_closing_locked(self) -> None:
        """Under the lock: tear down every window the user closed whose teardown has not got the lock yet."""
        for window_id, session in list(self._sessions.items()):
            if session.closing:
                await self._close_window_locked(window_id)

    async def _close_window_locked(self, window_id: str) -> None:
        """Order matters: signal WS clients first, then tear down resources."""
        session = self._sessions.get(window_id)
        if session is None:
            return

        # Başıboş kalan AppLock/yaşam döngüsü görevlerini pencere kapanırken İPTAL et.
        self._cancel_lifecycle_tasks(session)
        self._density.cancel(window_id)  # bekleyen yoğunluk uzlaştırması: pencere yok, süreç yenilenmez
        # A request still waiting at the gate takes the lock after this and finds no session (404) — correct.
        self._resize_gates.pop(window_id, None)
        self._resize_gates.pop(f"task:{window_id}", None)

        if session.state.workspace_id != ANCHOR_MARKER:
            load_markers.record("window_close", package=session.state.package)

        if session.state.workspace_id == ANCHOR_MARKER:
            # EcoWorkspaceManager's own internal video-pump/WS-routing
            # session — never torn down directly here. Because it's
            # inserted into `_sessions` BEFORE any real Eco member (see
            # eco_workspace.py._ensure_shared_display), close_all()'s
            # snapshot-iteration would otherwise reach it first and stop the
            # shared server out from under still-live members. Just drop the
            # bookkeeping entry; EcoWorkspaceManager cleans up the real
            # server/pump itself once its LAST real member is removed (via
            # the "eco" branch below, later in this same sweep).
            self._sessions.pop(window_id, None)
            return

        if session.state.workspace_id == "eco":
            # Eco Workspace üyesi: server PAYLAŞIMLI, bu session'ın KENDİ
            # pump_task'ı hiç yoktur (video pump'ı EcoWorkspaceManager'ın
            # kendi dahili "anchor" session'ına bağlı, bkz. eco_workspace.py)
            # — burada cancel edilecek/broadcaster'dan düşürülecek bir şey
            # yok. EcoWorkspaceManager, son üye kalıp kalmadığına göre
            # paylaşımlı VD'yi (ve anchor'ın pump'ını) imha edip
            # etmeyeceğine kendi karar verir.
            await self._close_eco_member(window_id, session)
            return

        self._sessions.pop(window_id, None)
        # (The browser's tab watcher is keyed by package and belongs to the BROWSER on the phone, not to the window: it outlives
        # this close and ends when the browser gets a window again.)
        window_logger(__name__, window_id).info("🚪 [WindowManager:CLOSE ❌] Window %s (%s) kapatılıyor", window_id, session.state.package)
        self._broadcasters.remove(window_id)  # WS endpoints observe and close
        await cancel_and_wait(session.pump_task)
        # Reverse Stealth DPI: Before destroying the virtual display,
        # equalize its density to phone physical DPI.
        # Dipnot: Çarpıya (X) basıldığında Stealth DPI eşitlemesi yapılır; bu sayede kullanıcı telefona geçtiğinde veya son uygulamalardan (Recents) girdiğinde DPI şoku ve reflow yaşanmadan sorunsuz bir deneyim sağlanır. Ancak Display 0'a taşıma (display move) yapılmaz; Display 0'a taşıma yalnızca kullanıcı 'Telefona Geç' (Handoff) yaptığında çalışır.
        keep = await self._keeps_app(session)
        park_bracket: tuple[Snapshot | None, float | None] = (None, None)
        phone_dpr: float | None = None
        if self._adb and self._serial:
            with contextlib.suppress(Exception):
                disp_id = known_display_id(session)
                pkg = session.state.package
                if disp_id and not is_internal_package(pkg):
                    phys_dpi = await android_shell.phone_density(self._adb, self._serial)
                    if phys_dpi:  # unread → the display closes as it is; a guessed density would be worse
                        phone_dpr = phys_dpi / 160
                        if keep and self._closable_task_is_live(session):
                            park_bracket = await self._park_bracket(pkg, session.dpi or self._settings.VIRTUAL_DISPLAY_DPI, phys_dpi)
                        await android_shell.set_display_density(
                            self._adb, self._serial, disp_id, phys_dpi, daemon=self._daemon_client, timeout_s=1.5,
                        )
                        await asyncio.sleep(0.2)

        # The app outlives its display: its task goes to the phone's background instead of dying with the display
        # (ProjectSettings.window_close_action); the server below then stops with nothing left on the display to destroy.
        kept = False
        if self._serial and self._adb and keep and self._closable_task_is_live(session):
            kept = await self._keep_app_on_phone(session, park_bracket)
            if kept and phone_dpr:
                # A browser parked on the phone leaves the window's tab identity for the phone's, here and now: the window watcher must
                # not stand on over tabs that live on the phone (and, if the link goes next, leave a desktop-sized page behind).
                # In the background — the close itself does not wait for a reload; a disconnect waits for it (settle_browser_landings).
                spawn_background(
                    land_window_watcher_on_phone(pkg, phone_dpr), name=f"browser-landing-{window_id}",
                    owner=self._browser_landings,
                )

        # Stop the session cleanly (the task, if kept, is on Display 0 already: evacuate=None)
        try:
            await asyncio.wait_for(session.server.stop(evacuate=None), self.TEARDOWN_STEP_TIMEOUT_S)
        except asyncio.TimeoutError:
            window_logger(__name__, window_id).warning(
                "[WindowManager:CLOSE] sunucu %.0f sn içinde durmadı (adb takılı?) — bırakıldı; öksüz süpürücü toplayacak",
                self.TEARDOWN_STEP_TIMEOUT_S,
            )
        window_logger(__name__, window_id).info("🚪 [WindowManager:CLOSED ✅] Pencere tamamen kapatıldı (%s)", session.state.package)
        # The display (and, with vd_destroy_content, the app's tasks) is gone but the app's PROCESS can linger cached,
        # born under this window's density. Whatever opens the app next — the phone's launcher, Recents, another
        # window — would inherit that stale process (phone showing a 200 dpi UI: the "close it in Recents and reopen
        # it" ritual). `am kill` only ever removes processes that are safe to kill; skipped when any task remains.
        pkg = session.state.package
        # The window of an app that stands on the PHONE (handoff) closes with nothing to take down there: the browser's phone-mode tab
        # watcher keeps the tabs at the phone's scale and site, or the page falls back to the half-desktop layout it had in the window.
        if not kept and not session.state.handoff_to_phone:
            stop_browser_auto_attach_watcher(pkg)   # a browser that goes with its window: its window-mode tab watcher ends too
        if not kept and not (is_internal_package(pkg) or is_mirror_package(pkg)) and self._serial:
            spawn_background(self._discard_cached_process_later(pkg), name=f"density-discard-{window_id}")
        # Note: Do NOT execute 'wm density reset' on Display 0.
        # Virtual displays are destroyed via their own display id, leaving the physical phone's DPI 100% untouched.
        # Note: Master session audio is device-wide and persists even when all windows are closed; per-app audio
        # hands this app's sound back to the phone on its own (the session table drop above triggers it).

    async def close_all(self) -> None:
        await self._presence.shutdown()
        async with self._lock:
            for window_id in list(self._sessions):
                await self._close_window_locked(window_id)
            # The session ends: a browser just parked on the phone finishes landing on the phone's tab identity, then every tab
            # watcher detaches cleanly — all BEFORE the caller drops the adb link (the user's "disconnect" does it next).
            if self._browser_landings:
                await asyncio.wait(set(self._browser_landings), timeout=8.0)
            await release_all_browser_watchers()
            await cancel_and_wait(self._handoff_monitor_task)
            self._handoff_monitor_task = None
            await cancel_and_wait(self._orphan_reaper_task)
            self._orphan_reaper_task = None
            await self._density.shutdown()
            await self._transition_gate.restore_now()   # the phone's animation setting must not outlive us at 0
            self._handoff.release("link_drop")  # must not outlive the windows it was for

    # ------------------------------------------------------------------ orphan server reaper

    ORPHAN_MIN_AGE_S = 20.0
    # How long a link drop holds handoff detection if its heal never lifts the hold (see _link_dropped).
    LINK_DROP_HOLD_S = 60.0
    ORPHAN_SWEEP_INTERVAL_S = 30.0

    def _owned_servers(self) -> set[int]:
        owned = {id(s.server) for s in self._sessions.values()}
        if self._eco_workspace.server is not None:
            owned.add(id(self._eco_workspace.server))
        audio_server = self._session_audio.active_server
        if audio_server is not None:
            owned.add(id(audio_server))
        return owned

    async def reap_orphan_servers(self, min_age_s: float | None = None) -> list[str]:
        """Hiçbir oturumun, Workspace'in ya da oturum sesinin sahiplenmediği CANLI scrcpy
        sunucularını durdurur (telefonda sahipsiz kalıp bir sanal ekran + donanım encoder'ı
        tutuyorlardı; cihazda canlı olarak görüldü: arayüzde hiç pencere yokken 6+ dk yaşayan,
        backend'e bağlı bir sunucu). Pencere yaşam döngüsü kilidi altında çalışır — devam eden
        bir open/dock/popout/migrate sırasında yeni doğmuş bir sunucuyu yanlışlıkla öldürmez;
        yine de `min_age_s`'den genç sunucular dokunulmaz. Döner: durdurulan scid'ler."""
        min_age = self.ORPHAN_MIN_AGE_S if min_age_s is None else min_age_s
        reaped: list[str] = []
        async with self._lock:
            owned = self._owned_servers()
            now = time.monotonic()
            for srv in live_servers():
                if id(srv) in owned:
                    continue
                age = now - (srv.spawned_at or now)  # bilinmiyorsa 'genç' say: dokunma
                if age < min_age:
                    continue
                log.warning(
                    "🧹 [OrphanReaper] sahipsiz scrcpy sunucusu durduruluyor: scid=%s display=%s yaş=%.0fs yaratan=%s",
                    srv.scid, srv.display_id, age, srv.created_by,
                )
                with contextlib.suppress(Exception):
                    await srv.stop()
                reaped.append(srv.scid)
        return reaped

    async def _run_orphan_reaper(self) -> None:
        # Once at once: a backend that was killed left its servers' adb forwards on this PC (scrcpy_launcher.reap_stale_forwards).
        if self._serial:
            await reap_stale_forwards(self._adb, self._serial)
        while True:
            try:
                await asyncio.sleep(self.ORPHAN_SWEEP_INTERVAL_S)
                await self.reap_orphan_servers()
                if self._serial:
                    await reap_stale_forwards(self._adb, self._serial)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                log.debug("orphan reaper error: %s", exc)

    # ------------------------------------------------------------------ continuity, handoff & reclaim
    # See handoff_manager.py — HandoffManager shares this instance's
    # `_sessions` dict by reference and reads `_serial` live via a getter, so
    # it always observes the exact state these locked wrappers are guarding.

    async def handoff_window_to_phone(self, window_id: str, windowing: str | None = None, prelanding: str | None = None) -> bool:
        """PC ➔ phone handoff, Stealth DPI (see HandoffManager.handoff_to_phone).

        `windowing` ("fullscreen" | "freeform"): how THIS handoff lands on the phone; None = the user's setting
        (`phone_handoff_windowing`). `prelanding` ("auto" | "on" | "off"): the window's own pre-landing choice; None = the
        user's setting (`handoff_prelanding`). A Workspace member has no display of its own to land: it never pre-lands.

        Eco Workspace üyesi ise TEK fark: görev telefona "park edilir" (yeri korunur) —
        bkz. TaskTeleporter.workspace_to_phone. Çağıran için fiil aynıdır (tek buton)."""
        async with self._lock:
            session = self._sessions.get(window_id)
            if session is not None and session.state.workspace_id == "eco":
                return await self._teleporter.workspace_to_phone(window_id, windowing=windowing)
            return await self._handoff.handoff_to_phone(window_id, windowing=windowing, prelanding=prelanding)

    async def reclaim_window(
        self, window_id: str, bounds: tuple[int, int, int, int] | None = None, requested: tuple[int, int, int] | None = None,
    ) -> bool:
        """Phone ➔ PC reclaim, Stealth DPI (see HandoffManager.reclaim). Görev DOĞDUĞU YERE
        döner: Eco Workspace üyesi park edildiği slota (`bounds` frontend'de sürüklenmişse
        yeni slot), bağımsız pencere kendi VD'sine."""
        async with self._lock:
            return await self._reclaim_locked(window_id, bounds, requested)

    async def _reclaim_locked(
        self, window_id: str, bounds: tuple[int, int, int, int] | None = None, requested: tuple[int, int, int] | None = None,
    ) -> bool:
        """reclaim_window'un KİLİTSİZ gövdesi. asyncio.Lock reentrant DEĞİL: kilidi zaten tutan
        bir yol (open_window → _reuse_existing_window_if_open) public sarmalayıcıyı çağırırsa
        kendi kilidinde sonsuza dek bekler — bu yüzden onlar BUNU çağırır."""
        session = self._sessions.get(window_id)
        if session is not None and session.state.workspace_id == "eco":
            return await self._teleporter.phone_to_workspace(window_id, bounds)
        geometry = None
        if requested is not None:
            from .handoff_manager import Geometry
            geometry = Geometry(*requested)
        return await self._handoff.reclaim(window_id, geometry)

    def _schedule_eco_member_on_phone(self, window_id: str) -> None:
        """HandoffManager'ın Display 0 odak olayı / watchdog'u bir Workspace üyesinin
        telefonda göründüğünü bildirdiğinde çağrılır (kilitsiz, olay bağlamı). İş, açık
        kullanıcı isteklerinden ayrı bir görevde ve KİLİT ALTINDA yapılır."""
        spawn_background(self._eco_member_on_phone_locked(window_id), name=f"eco-on-phone-{window_id}")

    async def _eco_member_on_phone_locked(self, window_id: str) -> None:
        try:
            async with self._lock:
                session = self._sessions.get(window_id)
                if session is None or session.state.workspace_id != "eco" or session.state.handoff_to_phone:
                    return  # bu arada kapandı / açık istek zaten park etti (idempotent)
                await self._teleporter.workspace_to_phone(window_id, already_on_phone=True)
        except Exception:
            window_logger(__name__, window_id).exception("[Handoff] eco üyesi telefonda tespit edildi ama park edilemedi")

    async def _discard_cached_process_later(self, package: str) -> None:
        await asyncio.sleep(1.2)  # let the display teardown finish and the task list settle
        await self._density.discard_stale_cached_process(package)

    @staticmethod
    async def _keeps_app(session: "WindowSession") -> bool:
        """Does this teardown leave the app running on the phone? The user's X (`closing`) does what their setting says;
        every other teardown (disconnect, exit) always keeps it — nobody asked for the apps to close."""
        if not session.closing:
            return True
        try:
            return (await settings_db.get_project_settings()).window_close_action == "keep"
        except Exception:  # noqa: BLE001 — unreadable settings: never destroy an app on a guess
            return True

    async def _park_bracket(self, package: str, from_dpi: int, phone_dpi: int) -> tuple["Snapshot | None", float | None]:
        """Process snapshot + clock mark taken BEFORE an app is parked on the phone, so that opening it there can tell
        whether it kept the window's layout (parked_apps.py). (None, None): the density does not change."""
        if from_dpi == phone_dpi:
            return None, None
        return await self._density.snapshot(package), await self._density.mark()

    async def _close_eco_member(self, window_id: str, session: "WindowSession") -> None:
        """X on a Workspace window: the same rule as a window of its own (`_keeps_app`). Only the display is shared."""
        pkg = session.state.package
        window_logger(__name__, window_id).info("🚪 [WindowManager:CLOSE ❌] Eco Workspace üyesi %s (%s) kapatılıyor", window_id, pkg)
        keep = await self._keeps_app(session)
        self._sessions.pop(window_id, None)
        kept = False
        live = self._closable_task_is_live(session)
        if keep and live and self._serial and self._adb:
            bracket: tuple[Snapshot | None, float | None] = (None, None)
            with contextlib.suppress(Exception):
                task = self._eco_workspace.get_task(window_id)
                phone_dpi = await android_shell.phone_density(self._adb, self._serial)
                if task is not None and phone_dpi:
                    bracket = await self._park_bracket(pkg, task.density or self._settings.ECO_WORKSPACE_DPI, phone_dpi)
            kept = await self._keep_app_on_phone(session, bracket)
        # Left alone: already on the phone, or meant to be kept and nothing here to move (a dead shared server). A refused
        # move of a live task falls back to closing it — it would stay on the shared display otherwise.
        on_phone = kept or session.state.handoff_to_phone or (keep and not live)
        await self._eco_workspace.remove_task(window_id, keep_app=on_phone)
        if not on_phone and self._serial and not is_internal_package(pkg):
            spawn_background(self._discard_cached_process_later(pkg), name=f"density-discard-{window_id}")

    @staticmethod
    def _cancel_lifecycle_tasks(session: "WindowSession") -> None:
        """AppLock bekleyicisi + yaşam döngüsü koordinatörü görevlerini iptal eder (idempotent)."""
        current = asyncio.current_task()
        for task in (session.applock_task, session.lifecycle_task):
            if task is not None and task is not current and not task.done():
                task.cancel()
        session.applock_task = None
        session.lifecycle_task = None

    async def retry_app_lock(self, window_id: str) -> bool:
        """AppLockOverlay's "Tekrar Dene" button: re-runs the up-to-15s
        unlock-wait sequence (see window_lifecycle_coordinator.wait_for_app_lock_unlock)
        for a window still stuck behind an OEM lock screen, instead of
        forcing the user to close and cold-relaunch the whole app after a
        failed fingerprint/PIN attempt.

        Fire-and-forget, same as the initial coordinate_window_lifecycle
        call — deliberately NOT under self._lock, since that would block
        every other window operation for up to 15s while this polls."""
        session = self._sessions.get(window_id)
        if session is None or not self._serial:
            return False
        disp_id = session.state.display_id
        if not disp_id or disp_id in ("0", "None"):
            window_logger(__name__, window_id).warning("[AppLock:RETRY] sanal ekran kimliği geçersiz (display_id=%r) — yeniden istenemedi", disp_id)
            return False
        wlog = window_logger(__name__, window_id)
        # Önceki (henüz bitmemiş) bekleyici yeni denemeden SONRA sessizce çıksın: nesil sayacı.
        session.applock_gen += 1
        if session.applock_task is not None and not session.applock_task.done():
            session.applock_task.cancel()
        session.applock_task = asyncio.create_task(
            wait_for_app_lock_unlock(
                adb=self._adb,
                events=self._events,
                serial=self._serial,
                sockets=session.server.sockets,
                wlog=wlog,
                pkg_name=session.state.package,
                win_id=window_id,
                disp_id=disp_id,
                p1_dpi=session.dpi,
                daemon=self._daemon_client,
                is_alive=applock_alive_probe(self._sessions, window_id),
                display_of=applock_display_probe(self._sessions, window_id),
                fresh=True,
            ),
            name=f"window-applock-retry-{window_id}",
        )
        return True

    # ------------------------------------------------------------------ eco workspace & teleportation
    # See eco_workspace.py / task_teleporter.py — same "shares this instance's
    # _sessions dict by reference" contract as handoff_manager.py above.

    async def open_window_in_workspace(self, package: str) -> WindowHandle:
        """PC'de paylaşımlı Eco Workspace'te yeni bir freeform pencere açar —
        workspace zaten ayaktaysa YENİ ENCODER MALİYETİ YOK (Karar: Hibrit
        Pencereleme Faz 3)."""
        async with self._lock:
            window_id = uuid.uuid4().hex[:12]
            ws_url, stream_w, stream_h, bounds = await self._eco_workspace.open_in_workspace(package, window_id)
            return self._register_eco_member(window_id, package, ws_url, stream_w, stream_h, bounds)

    def _register_eco_member(
        self, window_id: str, package: str, ws_url: str, stream_w: int, stream_h: int,
        bounds: tuple[int, int, int, int],
    ) -> WindowHandle:
        """Workspace'e az önce kaydolmuş bir task için WindowState/WindowSession kurar
        (open_window_in_workspace ve adopt_phone_app_into_workspace ortak kuyruğu)."""
        task = self._eco_workspace.get_task(window_id)
        scale = list(task.render_scale) if task else [1.0, 1.0]
        self._z_counter += 1
        state = WindowState(
            window_id=window_id, package=package,
            width=stream_w, height=stream_h, z_index=self._z_counter,
            display_mode="windowed", focused=True, ws_url=ws_url,
            display_id=self._eco_workspace.display_id,
            workspace_id="eco", task_bounds=list(bounds),
            workspace_vd_w=self._eco_workspace.vd_w,
            workspace_vd_h=self._eco_workspace.vd_h,
            render_scale=scale,
            task_density=task.density if task else None,
            task_density_mode=task.density_mode if task else None,
        )
        session = WindowSession(
            state=state, server=self._eco_workspace.server,
            target_display_w=stream_w, target_display_h=stream_h,
            stream_w=stream_w, stream_h=stream_h,
            dpi=self._settings.ECO_WORKSPACE_DPI,
            max_fps=self._eco_workspace.max_fps,
            video_bit_rate=self._eco_workspace.video_bit_rate,
            max_size=0,
        )
        self._sessions[window_id] = session
        return WindowHandle(
            window_id=window_id, package=package, ws_url=ws_url,
            display_w=self._settings.ECO_WORKSPACE_DISPLAY_W,
            display_h=self._settings.ECO_WORKSPACE_DISPLAY_H,
            workspace_id="eco", task_bounds=list(bounds),
            render_scale=scale,
            task_density=task.density if task else None,
            task_density_mode=task.density_mode if task else None,
        )

    async def adopt_phone_app_into_workspace(self, package: str) -> WindowHandle:
        """"Buraya Yolla": telefonun Display 0'ında şu an çalışan bir uygulamayı Eco Workspace'e
        alır. Uygulama OpenDeX'te zaten bir pencereyse doğru mevcut yola yönlendirilir:
        park edilmiş Workspace üyesi → phone_to_workspace, telefondaki bağımsız pencere →
        dock_to_workspace (doğrudan kenar; reclaim + dock'un iki adımlı VD döngüsü yok)."""
        async with self._lock:
            existing = self.get_session_by_package(package)
            if existing is not None:
                wid = existing.state.window_id
                if existing.state.workspace_id == "eco" and existing.state.handoff_to_phone:
                    await self._teleporter.phone_to_workspace(wid)
                elif existing.state.workspace_id is None and existing.state.handoff_to_phone:
                    await self._teleporter.dock_to_workspace(wid)
                else:
                    raise RuntimeError(f"{package} zaten OpenDeX'te açık ({existing.state.locus}).")
                s = self._sessions[wid]
                return WindowHandle(
                    window_id=wid, package=package, ws_url=s.state.ws_url or "",
                    display_w=s.state.workspace_vd_w or self._settings.ECO_WORKSPACE_DISPLAY_W,
                    display_h=s.state.workspace_vd_h or self._settings.ECO_WORKSPACE_DISPLAY_H,
                    workspace_id="eco", task_bounds=s.state.task_bounds,
                )
            if not self._serial:
                raise RuntimeError("Cihaz bağlı değil.")
            from ..device.deep_navigator import find_task_id_for_package
            task_id = await find_task_id_for_package(self._adb, package, display_id="0", serial=self._serial)
            if not task_id:
                raise RuntimeError(f"{package} telefonda çalışmıyor; önce telefonda açın.")
            window_id = uuid.uuid4().hex[:12]
            ws_url, stream_w, stream_h, bounds = await self._eco_workspace.attach_existing_task(package, window_id, task_id)
            return self._register_eco_member(window_id, package, ws_url, stream_w, stream_h, bounds)

    async def popout_window_to_desktop(self, window_id: str) -> WindowHandle:
        """Eco Workspace üyesini bağımsız pencereye tomurcuklar."""
        async with self._lock:
            session = await self._teleporter.popout_to_desktop(window_id)
            return session.handle()

    async def dock_window_to_workspace(self, window_id: str, bounds: tuple[int, int, int, int] | None = None) -> None:
        """Bağımsız pencereyi Eco Workspace'e geri gönderir (dock)."""
        async with self._lock:
            await self._teleporter.dock_to_workspace(window_id, bounds)

    def _sync_task_state(self, window_id: str) -> None:
        """Görevin GÜNCEL bounds/ölçek/yoğunluğunu pencere oturumunun durumuna yansıtır: `GET /api/windows`
        (Sub-PiP'in başlangıç kaynağı) bayat yoğunluk göstermesin."""
        session = self._sessions.get(window_id)
        task = self._eco_workspace.get_task(window_id)
        if not session or not task:
            return
        session.state.task_bounds = list(task.bounds)
        session.state.render_scale = list(task.render_scale)
        session.state.task_density = task.density
        session.state.task_density_mode = task.density_mode

    async def resize_workspace_task(
        self, window_id: str, bounds: tuple[int, int, int, int], density: int | None = None,
        density_mode: str | None = None,
    ) -> tuple[int, int, int, int] | None:
        """The bounds Android settled on, so the caller (a DeX crop window / PiP that sized itself to the task) can fit
        to what was really granted instead of waiting for the event. None: nothing was applied — a newer request for
        the same task overtook this one at the gate, or the task is parked / unknown."""
        async with self._resize_gate(f"task:{window_id}").slot() as go:
            if not go:
                return None
            async with self._lock:
                effective = await self._eco_workspace.resize_task(
                    window_id, bounds, density=density, density_mode=density_mode,
                )
                self._sync_task_state(window_id)
            return effective

    async def verify_workspace_task(self, window_id: str, *, bring_to_front_if_healthy: bool = False) -> MemberCheck:
        """The real task is checked against the ledger and put back if the OS collapsed it
        (EcoWorkspaceManager.verify_member). A short-lived hold on the global lock like every display change; a healthy
        task costs one daemon read — plus one cheap front-reorder when ``bring_to_front_if_healthy`` (an explicit user
        press: the API endpoint). The automatic arrival re-check (`_arrival_guard`) leaves it False — it must never raise
        a just-arrived task back over whatever the user opened on top of it since."""
        async with self._lock:
            check = await self._eco_workspace.verify_member(window_id, bring_to_front_if_healthy=bring_to_front_if_healthy)
            if check.status == "healed":
                self._sync_task_state(window_id)
            return check

    # Seconds after a task joined the Workspace at which it is checked once more. Android finishes a move/transition ASYNCHRONOUSLY and
    # may undo it afterwards (a task that came from the phone or from its own window re-asserting FULLSCREEN, an OEM collapsing the
    # new freeform window): field report 2026-10-24 — the frame stood in the right place but the app filled the whole display until
    # the user pressed it once (which runs this same check). Empty tuple = no automatic check.
    WORKSPACE_ARRIVAL_CHECKS_S: tuple[float, ...] = (1.5, 4.0)

    def _guard_workspace_arrival(self, window_id: str) -> None:
        """A task has just joined the Workspace: put it right without waiting for the user to press it."""
        if not self.WORKSPACE_ARRIVAL_CHECKS_S:
            return
        spawn_background(self._arrival_guard(window_id), name=f"ws-arrival-{window_id}")

    async def _arrival_guard(self, window_id: str) -> None:
        waited = 0.0
        for at in self.WORKSPACE_ARRIVAL_CHECKS_S:
            await asyncio.sleep(max(0.0, at - waited))
            waited = at
            task = self._eco_workspace.get_task(window_id)
            if task is None or task.parked:
                return                                       # closed, popped out or sent to the phone meanwhile: not ours any more
            try:
                check = await self.verify_workspace_task(window_id)
            except Exception as exc:  # noqa: BLE001 — a background check must never surface as an error
                window_logger(__name__, window_id).debug("[WS-GUARD] varış denetimi yapılamadı: %s", exc)
                return
            if check.status == "healed":
                window_logger(__name__, window_id).info("🩹 [WS-GUARD] varış sonrası düzeltildi (%s)", check.reason)

    async def set_workspace_task_density(self, window_id: str, density: int, mode: str = "manual") -> bool:
        """Eco Workspace içindeki bir görevin (task) densityDpi Configuration override'ını ayarlar.

        Freeform görevler tek bir paylaşımlı Virtual Display üzerinde yaşar. Boyut ve DPI değişimleri
        Android WCT (setDensityDpi) ve ConfigurationChanged üzerinden in-place (süreci öldürmeden)
        uygulanır; bağımsız VD'ler için yazılmış yıkıcı DensityReconciler döngüsü (restart_task_activity)
        burada çalıştırılmaz."""
        async with self._lock:
            ok = await self._eco_workspace.set_task_density(window_id, density, mode=mode)
            if ok:
                self._sync_task_state(window_id)
            return ok

    async def close_workspace_task(self, window_id: str) -> None:
        await self.close_window(window_id)  # _close_window_locked already branches on workspace_id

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

    async def _browser_place_before_resize(self, window_id: str, width: int, height: int, dpi: int | None) -> dict | None:
        """What the page in front of a browser window shows, when this resize is going to change it (cdp_refresher.capture_window_place).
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
        if self._launch_is_held(session.state.package):
            return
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

    async def heal_links(self) -> int:
        """The adb link to the phone came back after a drop (ConnectionSupervisor saw its transport cycle). A scrcpy
        server lives exactly as long as its adb session, so every server died with the old link — and a display that
        dies with its server destroys its apps' tasks (scrcpy's default vd_destroy_content; see
        quiesce_for_transport_switch). Rebuild what died IN PLACE — same window ids, same geometry, the frontend keeps
        the last frame meanwhile; the apps are started again on the fresh display:
          * a standalone window: frozen, then unfrozen (as on a taskbar restore);
          * the Workspace: its members parked and returned onto a fresh shared display (the transport-switch path:
            a task that is gone is started anew in its remembered slot);
          * the session audio restarts.
        Idempotent: a healthy window is left exactly as it is (every scrcpy start also wakes the phone). Returns how many
        are STILL dead — the supervisor retries while that is not 0."""
        async with self._heal_lock:
            async with self._lock:
                serial = self._serial
                if serial is None or self._switch_windows is not None:
                    return 0
                self._handoff.hold("heal")
                dead_windows = [s for s in self._sessions.values() if self._needs_heal(s)]
            try:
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
                        if self._workspace_dead():
                            await self._return_workspace(await self._park_workspace_on_phone())
                        if not self._session_audio.running:
                            with contextlib.suppress(Exception):
                                await self._session_audio.migrate_transport(serial)
            finally:
                self._handoff.release("heal")
            dead = sum(self._needs_heal(s) for s in self._sessions.values()) + int(self._workspace_dead())
            if dead == 0:
                self._handoff.release("link_drop")
            return dead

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
                    results.append(exc)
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
        from ..device.deep_navigator import find_task_id_for_package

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
        from ..device.deep_navigator import find_task_id_for_package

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
            from ..device.deep_navigator import find_task_id_for_package

            # The move puts the task on TOP of the phone screen, and every millisecond it stays there is a frame of the closed
            # window flashing on the phone (field report 2026-10-17: ~220 ms when it was verified first and lowered after a
            # settle sleep). The daemon's `park_task` moves and lowers in one call (nothing to draw in between); a jar without
            # it lowers from here AT ONCE — straight after the move returns, before anything else is asked of the phone — and
            # only then checks. Lowering puts back whatever the user was using there; Home (the fallback of a jar without
            # `task_reorder`) would send that app to the background and show the launcher.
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
