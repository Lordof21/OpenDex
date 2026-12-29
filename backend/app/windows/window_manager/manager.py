"""WindowManager: its collaborators, wiring and queries. Lifecycle methods come from the mixins."""
from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Awaitable, Callable
from typing import Any

from ...config import Settings
from ...device.adb import Adb
from ...device.capability_probe import CapabilityProbe
from ...device.device_manager import DeviceManager
from ...device.phone_footprint import BIND_ITEMS as FOOTPRINT_BIND_ITEMS
from ...device.phone_footprint import bind_script as footprint_bind_script
from ...device.phone_footprint import normalize_policy as normalize_footprint_policy
from ...events import EventBus, spawn_background
from ...schemas import (
    DeviceProfile,
    WindowState,
)
from ...storage import settings_db
from ...streams.app_audio import AudioWindow
from ...streams.broadcaster import BroadcasterRegistry
from ...streams.audio_stream import SessionAudio
from .. import codec_choice, codec_report, encoder_rescue
from ..budget_reallocator import BudgetReallocator
from ..density_reconciler import DensityReconciler
from ..display_limits import forget_encoder
from ..eco_workspace import ANCHOR_MARKER, EcoWorkspaceManager
from ..transition_gate import TransitionGate
from ..app_presence import AppPresenceMonitor
from ..handoff_manager import HandoffManager
from ..parked_apps import ParkedAppRefresher
from ..linked_app import LinkedAppFill
from ..mirror_packages import is_internal_package
from ..resize_gate import ResizeGate
from ..session_table import SessionTable
from ..session_reconfigure import SessionReconfigurer
from ..task_teleporter import TaskTeleporter
from .session import WindowSession
from .closing import CloseMixin
from .healing import HealingMixin
from .opening import OpenMixin
from .parking import ParkingMixin
from .resizing import ResizeLaunchMixin
from .workspace import WorkspaceMixin


class WindowManager(
    OpenMixin, CloseMixin, ParkingMixin, WorkspaceMixin, ResizeLaunchMixin, HealingMixin,
):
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
        self._stuck: set[str] = set()        # windows that the supervisor has stopped repairing
        self._heal_members: list[str] = []   # Workspace members a link heal still owes a return (healing.py)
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
        self._reconfigure.rebuild_window = self._rebuild_silent_window
        self._budget = BudgetReallocator(
            events, settings, self._sessions,
            profile_getter=lambda: self._profile,
            bump_z=self._bump_z,
            freeze_locked=self._reconfigure.freeze,
            unfreeze_locked=self._reconfigure.unfreeze,
            refresh_workspace=self._refresh_workspace_quality_locked,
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
        self._density.page_keeper = self._handoff.playback   # a paused video whose process the settle restarts is reopened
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
        # A link tapped inside a window opens another app on its display: it fills the window instead of floating over it.
        self._linked_apps = LinkedAppFill(events, self._sessions, lambda: self._daemon_client)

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
        if android_id != self._android_id:
            forget_encoder()
            encoder_rescue.forget()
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
        codec_choice.set_encoders(self._profile.video_encoders)
        if self._profile.video_encoders is None:             # once per phone, in the background: binding does not wait for it
            spawn_background(self._ask_video_encoders(serial, self._profile), name="video-encoders")
        codec_report.phone("known" if self._profile.video_encoders else "asking")
        return self._profile

    async def _ask_video_encoders(self, serial: str, profile: DeviceProfile) -> None:
        encoders = await self._probe.probe_video_encoders(serial, profile)
        if self._profile is not profile or not codec_report.is_asking():
            return                                           # that phone is gone
        differs = bool(encoders) and codec_choice.set_encoders(encoders)
        codec_report.phone("known" if encoders else "silent")
        if differs:
            await self.apply_quality_settings()              # a window opened meanwhile starts again with the better codec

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

    def get_session_on_display(self, package: str, display_id: object) -> WindowSession | None:
        """The open window of `package` that lives on this phone display: what a link copied there belongs to."""
        for s in self._sessions.values():
            if not s.closing and s.state.package == package and s.state.display_id is not None and str(s.state.display_id) == str(display_id):
                return s
        return None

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
