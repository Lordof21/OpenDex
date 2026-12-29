"""AppContext: the long-lived services and how they are wired. Binding and transport switching live in the mixins."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time

from .. import logging_config
from ..apps.app_registry import AppRegistry
from ..apps.icon_service import stop_prefetch
from ..clipboard.phone import PhoneClipboard
from ..clipboard.sync import ClipboardSync
from ..config import Settings
from ..device import android_shell, daemon_registry
from ..device.adb import Adb, is_through_app, is_wireless
from ..device.adb_setup import AdbSetup
from ..device.battery_health import BatteryHealthService
from ..device.capability_probe import CapabilityProbe
from ..device.companion import Companion
from ..device.connection_supervisor import ConnectionSupervisor
from ..device.device_manager import DeviceManager
from ..device.device_tracker import DeviceTracker
from ..device.display_power import DisplayPowerController
from ..device.freeform_caption import FreeformCaptionLease
from ..device.three_fingers import ThreeFingerLease
from ..device.multi_audio_focus import MultiAudioFocusService
from ..device.phone_awake import PhoneAwakeLease
from ..device.phone_footprint import PhoneFootprint
from ..device.remote_client import RemoteClient
from ..device.usb_stability import UsbStabilityGuard
from ..events import EventBus, spawn_background
from ..fs.adb_sync import AdbSync
from ..fs.service import FsService
from ..input.keyboard_control import SpecialTyper
from ..input.pad_hand import PadAim
from ..schemas import (
    AudioRoute,
    DeviceInfo,
    DeviceState,
    ThermalLevel,
    default_route_for,
)
from ..startup_state import StartupState
from ..storage import settings_db
from ..streams.app_audio import AppAudioRouter
from ..streams.app_audio_link import AppAudioLink
from ..streams.audio_stream import SessionAudio
from ..streams.broadcaster import BroadcasterRegistry
from ..telemetry import TelemetryHub
from ..telemetry import markers as load_markers
from ..telemetry.hub import phone_foreground_packages
from ..telemetry.load_monitor import DeviceLoadMonitor
from ..updates.service import UpdateService
from ..windows import codec_report
from ..windows.applock_watcher import AppLockWatcher
from ..windows.display_ids import display_event_log
from ..windows.page_links import PageLinkReader, devtools_page_url
from ..windows.thermal_monitor import ThermalMonitor
from ..windows.window_manager import WindowManager
from ..wireless.auto_connect import WirelessAutoConnect
from ..wireless.mdns_discovery import MdnsDiscovery
from ..wireless.qr_pairing import PairingListener, QrPayload
from .common import _log_startup, _transport_of
from .session import SessionMixin
from .transport import TransportMixin

log = logging.getLogger("app.main")  # one logger for the whole composition root (logging_config keys on this name)
HELPER_QUIET_S = 15.0       # the phone's daemon comes back by itself: most of the time before anybody misses it
HELPER_DOWN_S = 60.0
UNPLUGGED_S = 3.0          # shorter, and the phone never left: its adbd restarted


class AppContext(SessionMixin, TransportMixin):
    """Singleton wiring stored at app.state (the spec's app.state singletons)."""

    def __init__(self, settings: Settings, daemon_token: str | None = None, api_token: str = "") -> None:
        self.settings = settings
        self.adb = Adb(settings.ADB_PATH, settings.ADB_SERIAL)
        self.event_bus = EventBus()
        codec_report.tell = lambda report: spawn_background(self.event_bus.emit("video_codecs_update", **report), "video-codecs")
        self.device_manager = DeviceManager(self.adb)
        # One socket to the adb server that pushes the device list on change, instead of an `adb devices -l` process
        # every couple of seconds per poller (supervisor, /api/devices, bootstrap, transport switch).
        self.device_tracker = DeviceTracker(DeviceManager.parse_devices_output, port=settings.FS_ADB_PORT)
        self.device_manager.attach_tracker(self.device_tracker)
        self.capability_probe = CapabilityProbe(self.adb, self.device_manager, settings)
        self.broadcasters = BroadcasterRegistry()
        self.pad_aim = PadAim()
        self.session_audio = SessionAudio(self.adb, settings, self.broadcasters)
        self.window_manager = WindowManager(
            self.adb,
            settings,
            self.event_bus,
            self.broadcasters,
            self.session_audio,
            self.capability_probe,
            self.device_manager,
        )
        self.thermal_monitor = ThermalMonitor(self.adb, settings)
        # How hard the phone works and why (app/telemetry): the Telefon Yükü panel.
        self.load_monitor = DeviceLoadMonitor(
            self.adb, settings,
            emit=self.event_bus.emit,
            streams_getter=self.window_manager.stream_inventory,
            packages_getter=self.window_manager.open_packages,
            phone_packages_getter=lambda: phone_foreground_packages(self._phone_tasks()),
            record_dir_getter=logging_config.log_dir,
            temps_getter=self.thermal_monitor.fresh_temperatures,
            battery_getter=lambda: self.daemon_client.last_battery_state if self.daemon_client.is_connected else None,
            thermal_level_getter=lambda: str(self.thermal_monitor.level) if self.thermal_monitor.running else None,
            daemon_getter=lambda: self.daemon_client,
            wanted_getter=self._load_monitor_wanted,
        )
        # The Battery page (health, charger, ETA, temperatures) — facts from the daemon, meaning from device/battery_health.
        self.battery_health = BatteryHealthService(
            daemon_getter=lambda: self.daemon_client,
            temps_getter=self.thermal_monitor.fresh_temperatures,
            thermal_level_getter=lambda: str(self.thermal_monitor.level),
            temps_known=self.thermal_monitor.known_temperatures,
        )
        self.supervisor = ConnectionSupervisor(
            self.device_manager, self.event_bus, settings, self.window_manager, phone_ping=self._ping_phone,
            redial=self._redial_app,
        )
        self.window_manager.set_link_probe(self.supervisor.link_dropped)
        self.device_manager.on_change(self.supervisor.devices_changed)
        # The UI's device list / connection state is pushed (devices_changed), not polled: every change of adb's list,
        # of the bound serial and of a transport switch is published once, coalesced (device_state()).
        self.device_manager.on_change(self._on_device_list_changed)
        for lifecycle in ("device_connected", "device_lost", "device_reconnected"):
            self.event_bus.on(lifecycle, self._on_session_event)
        for changed in ("window_frozen", "window_unfrozen"):
            self.event_bus.on(changed, self._on_session_event)       # `stuck` in the device state
        self._helper_gone_at: float | None = None      # since when the phone's daemon is missing
        self._helper_task: asyncio.Task | None = None
        self._repairing: asyncio.Task | None = None
        for back in ("device_connected", "device_reconnected"):
            self.event_bus.on(back, self._count_helper_anew)        # it could not be there without the link
        self._device_list_changed = asyncio.Event()  # wakes the bootstrap the moment a phone appears
        self._device_state_dirty = False
        self._device_state_task: asyncio.Task | None = None
        self._published_device_state: dict | None = None
        # Bind / switch / unbind each rewrite the whole session (serial, daemon, monitors, supervisor): one at a time. The
        # bootstrap loop, GET /api/devices (ensure_device) and a pairing listener can all try to bind the same phone.
        self._session_lock = asyncio.Lock()
        self._bind_failures = 0  # consecutive failed binds: spaces the retries and the user notices
        # time.monotonic() before which ensure_device() does not try to bind again. Without it every API call that needs a
        # phone (GET /api/apps …) re-tried a phone that adb lists but cannot talk to ("device offline") many times a second,
        # and each try flipped the device state, which made the UI reload and ask again — an endless loop.
        self._bind_retry_after = 0.0
        self._device_state_seq = 0  # every computed state is numbered: the UI drops one older than what it applied
        self.mdns = MdnsDiscovery()
        self.app_registry = AppRegistry(
            self.adb, settings, packages_pushed=lambda: self.daemon_client.supports("package_events"),
        )
        # The app list is read again when the phone says it changed, and after the daemon was away (a change in that gap is unseen).
        for changed in ("device_packages_changed", "device_daemon_connected"):
            self.event_bus.on(changed, self._on_packages_changed)
        self.pairing = PairingListener(self.adb, self.mdns, self.device_manager)
        self.auto_wireless = WirelessAutoConnect(self)
        self.mdns.on_change = self.auto_wireless.wake
        from ..device.device_daemon_client import DeviceDaemonClient
        from ..device.notification_service import NotificationSupervisor
        self.notifications = NotificationSupervisor(
            self.adb, self.event_bus, poll_interval_s=settings.NOTIFICATION_POLL_INTERVAL_S,
        )
        self.notifications.set_window_manager(self.window_manager)
        self.daemon_client = DeviceDaemonClient(self.adb, self.event_bus, token=daemon_token)
        self.usb_stability = UsbStabilityGuard(self.adb)
        self.daemon_client.before_spawn = self._stabilize_usb
        # Every shell command the backend runs on the phone goes to the daemon first and to adb only when the daemon
        # cannot take it (device/adb.py). The daemon client is the transport; adb stays the fallback and the lifecycle.
        if settings.DAEMON_SHELL:
            self.adb.attach_shell_transport(self.daemon_client)
        self.window_manager.set_daemon_client(self.daemon_client)
        # The file manager: PC + phone providers, transfer engine, caches. Nothing here touches
        # the disk or the device until `fs.start()` runs in the lifespan.
        self.fs = FsService(
            settings=settings, adb=self.adb, daemon=self.daemon_client, events=self.event_bus,
            active_serial=lambda: self.serial,
        )
        # Everything that used to fork `dumpsys` / `logcat` / `ps` on the phone asks the daemon first (v1.2), the shell
        # only while it is not connected: notifications and thermal status are pushed; task/focus/event-log reads go
        # through daemon_registry.
        daemon_registry.register(self.daemon_client)
        self.notifications.attach_daemon(self.daemon_client)
        self.thermal_monitor.attach_daemon(self.daemon_client)
        # Per-window isolated audio. Legacy SessionAudio remains the
        # fallback for Android ≤12 / old daemon jars; the router suppresses it while it owns the device's audio.
        self.app_audio_link = AppAudioLink(
            self.adb,
            on_frame=lambda stream_id, chunk: self.app_audio.on_frame(stream_id, chunk),
            on_end=lambda stream_id: self.app_audio.on_end(stream_id),
            device_ready=self.device_manager.is_usable,
        )
        self.device_manager.on_change(self.app_audio_link.device_list_changed)
        self.app_audio = AppAudioRouter(
            self.broadcasters,
            self.event_bus,
            daemon_getter=lambda: self.daemon_client,
            link=self.app_audio_link,
            windows_getter=self.window_manager.audio_windows,
            default_route_getter=self._default_audio_route,
            suppress_legacy=self._suppress_legacy_audio,
            resume_legacy=self._resume_legacy_audio,
            sync_offset_getter=self._audio_sync_offset,
            teardown_guard=self.window_manager.wait_playback_stable,
            after_teardown=self.window_manager.resume_playback_after_route,
        )
        self.window_manager.set_app_audio(self.app_audio)
        # The phone must not fall asleep under open windows (keyguard + the OEM app lock would black them out):
        # held while windows exist, the user's own value is given back afterwards (device/phone_awake.py).
        self.phone_awake = PhoneAwakeLease(self.adb, lambda: self.serial, self._phone_awake_wanted, daemon_getter=lambda: self.daemon_client)
        self.window_manager.subscribe_sessions(self.phone_awake.request_sync)
        # HyperOS draws a caption pill and a bottom handle on every freeform task (grey bars in the Workspace picture): hidden
        # while windows are open, the user's own value given back afterwards (device/freeform_caption.py). A handoff to the
        # phone in freeform mode gives them back meanwhile — the phone's small window needs its handle to be moved.
        self.freeform_caption = FreeformCaptionLease(self.adb, lambda: self.serial, self._freeform_caption_wanted)
        self.window_manager.subscribe_sessions(self.freeform_caption.request_sync)
        for event in ("app_handoff_to_phone", "app_handoff_resolved", "app_reclaim_result"):
            self.event_bus.on(event, self.freeform_caption.request_sync)
        # Three fingers are a screenshot to HyperOS and the desktop to the phone app's pad: off while that is in front (/ws/pad).
        self.three_fingers = ThreeFingerLease(
            self.adb, lambda: self.serial, lambda: self.android_id, lambda: self.phone_footprint.allows("three_fingers"))
        # The phone's "several apps play at once" flag: read on demand, set only when the user agreed (or the policy says
        # "always"), undone with the last window (device/multi_audio_focus.py).
        self.multi_audio_focus = MultiAudioFocusService(
            self.adb, lambda: self.serial, lambda: self.daemon_client, self.window_manager.has_windows,
            self._multi_audio_focus_policy, self.event_bus.emit,
        )
        self.window_manager.subscribe_sessions(self.multi_audio_focus.request_sync)
        self.event_bus.on("device_daemon_connected", lambda **_: self.multi_audio_focus.request_sync())   # it is the helper that can set it
        # Everything OpenDeX changes on the phone itself, in one list the user can hand back to the phone's own defaults one
        # by one (device/phone_footprint.py). The leases above and the bind/Workspace writes ask it before they touch anything.
        self.phone_footprint = PhoneFootprint(
            self.adb, lambda: self.serial, settings_db.get_project_settings,
            on_lease_policy=self._on_footprint_lease_policy,
            transition_release=self.window_manager.release_transition_gate,
            multi_focus_snapshot=self.multi_audio_focus.snapshot,
            multi_focus_set=lambda on: self.multi_audio_focus.enable() if on else self.multi_audio_focus.disable(),
        )
        self.window_manager.set_phone_footprint(self.phone_footprint)
        self.telemetry = TelemetryHub(
            self.adb,
            serial_getter=lambda: self.serial,
            windows_getter=self.window_manager.list_windows,
            broadcasters=self.broadcasters,
            phone_tasks_getter=self._phone_tasks,
            daemon_getter=lambda: self.daemon_client,
        )

        # OpenDeX's own phone app (optional), and the process on this PC that the paired phones control it through.
        self.remote_client = RemoteClient(lambda: api_token)
        self.companion = Companion(
            self.adb, lambda: self.daemon_client, self.remote_client, self.device_manager, self.event_bus,
            AdbSync(port=settings.FS_ADB_PORT), app=settings.PHONE_APP_PACKAGE, phone=lambda: (self.serial, self.android_id),
        )
        self.companion.on_remote_change = self.auto_wireless.wake   # the phone's app may have come
        self.companion.on_unpaired = self._on_unpaired
        self._cables: set[tuple[str, int | None]] = set()
        self._plugged: set[str] = set()                          # ANDROID_IDs on a cable
        self._unplugged_at: dict[str, float] = {}
        self._paused_at = 0.0                                    # when the user disconnected
        self._phone_lines: set[tuple[str, int | None]] = set()    # of the bound phone, also over Wi-Fi
        self.device_manager.on_change(self._on_cables_changed)
        # A daemon that came up later than the session: only now can it say whether the app is there.
        self.event_bus.on("device_daemon_connected", self._on_daemon_there)

        self._serial: str | None = None
        # What the boot screen shows: device → daemon health check → services, as it happens (GET /api/startup).
        self.startup = StartupState(publish=self._on_startup_step)
        # Which adb this computer runs — found at start, or installed / picked from the boot screen (device/adb_setup.py).
        self.adb_setup = AdbSetup(self.adb, settings, configured=settings.ADB_PATH, on_change=self._on_adb_change)
        # PC <-> phone clipboard (app/clipboard/): idle unless the user picked "auto" or presses a button.
        self.clipboard_phone = PhoneClipboard(self.adb, lambda: self.daemon_client, lambda: self.serial)

        async def _clipboard_mode() -> str:
            return (await settings_db.get_project_settings()).clipboard_mode

        def _window_showing(package: str, display_id: object) -> str | None:
            session = self.window_manager.get_session_on_display(package, display_id)
            return session.state.window_id if session is not None else None

        self.clipboard = ClipboardSync(self.clipboard_phone, self.event_bus, _clipboard_mode, window_showing=_window_showing)

        async def _direct_typing() -> bool:
            return self.companion.installed and (await settings_db.get_project_settings()).phone_direct_typing

        # Letters without a keycode: by the phone app's keyboard when the user chose that, else by the phone's clipboard.
        self.typer = SpecialTyper(lambda: daemon_registry.live("companion_ime"), _direct_typing, self.clipboard.typed)
        self.window_manager.subscribe_sessions(self._on_windows_changed)
        # The page a window's app shows, asked only when a menu or a click needs it (windows/page_links.py).
        self.page_links = PageLinkReader(
            lambda: self.daemon_client, devtools_url=lambda package: devtools_page_url(self.adb, self.serial, package))
        # Is there a newer OpenDeX? (informs only — app/updates/; started in the lifespan, stopped in shutdown)
        self.updates = UpdateService(
            settings, emit=self.event_bus.emit,
            get_project_settings=settings_db.get_project_settings,
        )
        self.display_power = DisplayPowerController(
            self.adb, lambda: self.serial, lambda: self.daemon_client, self.event_bus
        )
        # The user changed the phone's display size / smallest width while connected: the daemon pushes it, the device
        # profile ("Telefon ölçeği", the frontend's phone metrics) follows at once instead of at the next reconnect.
        self.daemon_client.subscribe("display_update", self._on_phone_display_changed)
        self.daemon_client.subscribe("notification_posted", self._on_phone_notice)
        self.daemon_client.subscribe("daemon_lost", self._on_helper_gone)
        # The daemon may have restored the panel by itself while we were away (its screen fail-safe).
        self.event_bus.on("device_daemon_connected", self.display_power.resync)
        # Second source for a window's virtual display id.
        self.event_bus.on("device_display_added", display_event_log.on_added)
        self.event_bus.on("device_display_removed", display_event_log.on_removed)
        # An OEM app lock asked AGAIN while a window is open (the app was recreated, the phone slept): the overlay follows the
        # daemon's pushed focus events, and asks only while a lock stands (windows/applock_watcher.py).
        self.applock_watcher = AppLockWatcher(
            self.event_bus, self.window_manager._sessions, lambda: self.daemon_client,
            close_task=lambda task_id: self.adb.shell(f"am stack remove {task_id}", serial=self.serial, timeout_s=2.0),
        )
        self.applock_watcher.start()
        self.window_manager.subscribe_sessions(self.applock_watcher.on_sessions_changed)
        self.android_id: str | None = None
        self.bootstrap_task: asyncio.Task | None = None
        self.pairing_listener_task: asyncio.Task | None = None
        self.stream_health_task: asyncio.Task | None = None

        # android_id's already sent a fresh opendex-tools.jar + forced
        # daemon restart during this backend process's lifetime — see
        # _ensure_tools_jar_and_daemon.
        self._daemon_deployed_android_ids: set[str] = set()

        # Short-lived link between a successful `adb pair` (6-digit code) and
        # the `pair_manual` connect that follows it a few seconds later in the
        # UI flow — the ONLY way _remember_device can attribute a 5555-lookalike
        # ip:port connection to real TLS wireless-debugging pairing (see
        # mark_wireless_debugging_paired / _remember_device below).
        self._last_wireless_pairing: tuple[str, float] | None = None  # (ip, monotonic_time)
        # True while switch_to_tcpip runs: adbd restarts and for a moment NO transport lists the phone — /api/devices
        # keeps reporting the bound device then, so the frontend doesn't take the blip for an unplug.
        self._transport_switching = False
        self._added: tuple[str, float] | None = None    # an added phone that waits for the cable, and until when (transport.py)
        self._app_silent: tuple[float, float] | None = None   # adb's dead line through the app: seen first, and last (transport.py)
        self._switching = asyncio.Lock()      # one change of the link at a time (transport.py)
        self._app_line = asyncio.Lock()       # one at a time through the phone's app (transport.py)
        self.tcpip_closed_on_unbind = False   # the last unbind closed the password-less 5555 port (the UI says so)
        # The user's answer to "close the 5555 port?" for this leave (True close, False keep); None: the setting decides.
        self.tcpip_exit_choice: bool | None = None
        # The user ended the session ("Bağlantıyı kes"): nothing binds a phone by itself (bootstrap, ensure_device) until the
        # user picks one — otherwise the cable still plugged in (or the Wi-Fi link) brought the session straight back.
        # Cleared by every explicit connect. In memory only: the next start of the app connects on its own again.
        self._auto_connect_paused = False

    # -------------------------------------------------------------- device state (pushed to the UI)

    @property
    def serial(self) -> str | None:
        """The bound phone's adb serial (None: no session)."""
        return self._serial

    @serial.setter
    def serial(self, value: str | None) -> None:
        if value != self._serial:
            self._serial = value
            self.device_state_changed()

    @property
    def transport_switching(self) -> bool:
        return self._transport_switching

    @transport_switching.setter
    def transport_switching(self, value: bool) -> None:
        if value != self._transport_switching:
            self._transport_switching = value
            self.device_state_changed()

    @property
    def auto_connect_paused(self) -> bool:
        return self._auto_connect_paused

    @auto_connect_paused.setter
    def auto_connect_paused(self, value: bool) -> None:
        if value != self._auto_connect_paused:
            self._auto_connect_paused = value
            self._paused_at = time.monotonic()
            log.info("[SESSION] otomatik bağlanma %s", "duraklatıldı (kullanıcı bağlantıyı kesti)" if value else "yeniden etkin")
            self.device_state_changed()

    def with_active(self, devices: list[DeviceInfo]) -> list[DeviceInfo]:
        """adb's list as the UI shows it: the bound phone marked active — and kept in the list when adb momentarily does
        not report it, so a blip is not taken for an unplug."""
        for device in devices:
            device.is_active = bool(self._serial) and device.serial == self._serial
        if self._serial and not any(d.is_active for d in devices):
            # The bound phone is not in adb's list right now: adbd restarting for `adb tcpip` (a planned gap), or a link blip
            # the supervisor is still giving its grace period. The session goes on, so the phone stays listed as it was
            # last seen (name, transport) — "offline" unless the gap is the planned one — instead of becoming "no device".
            phone = self.device_manager.last_seen(self._serial) or DeviceInfo(
                serial=self._serial, state=DeviceState.DEVICE, transport=_transport_of(self._serial),
            )
            phone.state = DeviceState.DEVICE if self._transport_switching else DeviceState.OFFLINE
            phone.is_active = True
            devices.append(phone)
        return devices

    def device_state(self) -> dict:
        """What the UI knows about phones — GET /api/devices/state and every `devices_changed` event: adb's list (the
        bound one marked) and the session's serial. The session, not the list, says "connected": a phone missing from
        the list for a moment while bound is a drop the supervisor handles (device_lost / device_reconnected), not the end
        of the session."""
        devices = self.with_active(self.device_manager.current())
        self._device_state_seq += 1
        return {
            "devices": [d.model_dump(mode="json") for d in devices],
            "active_serial": self._serial,
            "active_android_id": self.android_id if self._serial else None,
            "session": self.session_phase(),
            # The user disconnected: no phone is bound by itself until they pick one (the UI lists their devices).
            "auto_connect_paused": self._auto_connect_paused,
            # USB → Wi-Fi in progress (adbd restarting, windows parked): the UI shows it as one ongoing step.
            "switching": self._transport_switching,
            # The paired phone OpenDeX is waiting for on the network (wireless/auto_connect.py), or None.
            "looking_for": self.auto_wireless.looking_for,
            # The phone's daemon (notifications, media, moving an app): "ok", "repairing", "down"; None while the link is what is missing.
            "helper": self.helper_state(),
            # Windows that could not be brought back and that nobody tries any more.
            "stuck": self.window_manager.stuck_windows(),
            # Numbered when computed: the UI's read on (re)connect can arrive after a newer event — it must not undo it.
            "seq": self._device_state_seq,
        }

    def helper_state(self) -> str | None:
        if self.session_phase() != "ready":
            return None
        if self.daemon_client.is_connected or self._helper_gone_at is None:
            return "ok"
        gone = time.monotonic() - self._helper_gone_at
        return "ok" if gone < HELPER_QUIET_S else "repairing" if gone < HELPER_DOWN_S else "down"

    def _on_helper_gone(self, _data: dict | None = None) -> None:
        """Said again by every attempt that fails; the first one's time counts."""
        if self._helper_gone_at is None:
            self._helper_gone_at = time.monotonic()
            self._helper_task = spawn_background(self._follow_helper(self._helper_gone_at), "helper-watch")

    async def _follow_helper(self, gone_at: float) -> None:
        for after in (HELPER_QUIET_S, HELPER_DOWN_S):
            await asyncio.sleep(max(0.0, gone_at + after - time.monotonic()) + 0.05)
            if self._helper_gone_at != gone_at:
                return
            self.device_state_changed()

    def _count_helper_anew(self, **_payload) -> None:
        self._helper_gone_at = None
        if self.serial and not self.daemon_client.is_connected:
            self._on_helper_gone()
        self.device_state_changed()

    def repair(self) -> None:
        """"Repair", pressed here or on the phone: whatever is missing is tried at once, also what had been given up. The device
        state says what came of it."""
        if self._repairing is None or self._repairing.done():
            self._repairing = spawn_background(self._repair(), "repair")

    async def _repair(self) -> None:
        log.info("repair: session=%s helper=%s", self.session_phase(), self.helper_state())
        self.adb.clear_device_gone()
        self.auto_connect_paused = False                                  # whoever presses it wants the phone here
        self._device_list_changed.set()
        self.auto_wireless.wake()
        self.supervisor.try_now()
        async with self._session_lock:
            serial = self.serial
            if serial is None or not self.supervisor.connected or self.daemon_client.is_connected:
                return
            self._daemon_deployed_android_ids.discard(self.android_id)     # the file on the phone may be what is wrong
            await self.daemon_client.stop(kill_remote=True)
            await self._ensure_tools_jar_and_daemon(serial)

    def session_phase(self) -> str | None:
        """None: no phone bound · "binding": being brought up · "ready" · "lost": bound, link down (the supervisor is
        reconnecting; windows stay with their last frame)."""
        if self._serial is None:
            return None
        if self.startup.current.device != "bound":
            return "binding"
        return "ready" if self.supervisor.connected else "lost"

    async def _on_adb_change(self) -> None:
        """adb was found, lost sight of or installed: the boot screen reads it from the startup snapshot."""
        await self.startup.update(adb=self.adb_setup.state, adb_version=self.adb_setup.version)

    async def _on_startup_step(self, **snapshot) -> None:
        _log_startup(**snapshot)
        self.device_state_changed()  # "binding" → "ready" is a session phase the UI follows

    def _on_session_event(self, **_payload) -> None:
        self.device_state_changed()  # the session phase changed with it

    def _on_device_list_changed(self) -> None:
        self.adb.clear_device_gone()  # a phone that was offline may be back: ask it again at once
        self._device_list_changed.set()
        self.device_state_changed()

    def _on_cables_changed(self) -> None:
        """The bound phone hangs on a cable that was not there a moment ago: plugged in, back after a drop, or listed anew by a
        restarted adb server. Each time its `adb reverse` is gone, also while the session itself runs over Wi-Fi."""
        cables = {
            (d.serial, d.transport_id): d.android_id for d in self.device_manager.current()
            if d.android_id and d.state == DeviceState.DEVICE and not is_wireless(d.serial)
        }
        fresh = cables.keys() - self._cables
        self._cables = set(cables)
        self._plugged_in_again(set(cables.values()))
        if self.android_id and self.android_id in {cables[cable] for cable in fresh}:
            spawn_background(self.companion.on_line(self.android_id), "companion-line")
        lines = {
            (d.serial, d.transport_id) for d in self.device_manager.current()
            if self.android_id and d.android_id == self.android_id and d.state == DeviceState.DEVICE
        }
        if self.android_id and lines != self._phone_lines:
            spawn_background(self.companion.tell_place(self.android_id), "companion-place")
        self._phone_lines = lines

    def _plugged_in_again(self, there: set[str]) -> None:
        """The user disconnected, and later plugs a phone in anew: that is a wish to connect. A phone that never left, or that
        dropped out for a moment because adbd restarted (closing the 5555 port does that), is not."""
        now = time.monotonic()
        for android_id in self._plugged - there:
            self._unplugged_at[android_id] = now
        came_back = {i for i in there - self._plugged if now - self._unplugged_at.get(i, -UNPLUGGED_S) >= UNPLUGGED_S}
        self._plugged = there
        if came_back and self._auto_connect_paused and now - self._paused_at >= UNPLUGGED_S:
            self.auto_connect_paused = False
            self._device_list_changed.set()

    async def _on_daemon_there(self, **_payload) -> None:
        self._helper_gone_at = None
        self.device_state_changed()
        if self.serial:
            await self.daemon_client.companion_awake(is_through_app(self.serial))
            await self.companion.check()
            if self.companion.keyboard_in_use:
                await self.typer.left_over()

    def _on_windows_changed(self) -> None:
        if self.typer.window_id is not None and self.window_manager.get_session(self.typer.window_id) is None:
            spawn_background(self.typer.release(), "phone-keyboard-off")

    def device_state_changed(self) -> None:
        """Publishes device_state() once the current burst of changes is over (a cable re-seat is several pushes)."""
        self._device_state_dirty = True
        self.auto_wireless.wake()
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return  # constructing outside a loop: nothing to tell anyone yet
        if self._device_state_task is None or self._device_state_task.done():
            self._device_state_task = spawn_background(self._publish_device_state(), "device-state")

    async def _publish_device_state(self) -> None:
        while self._device_state_dirty:
            self._device_state_dirty = False
            await asyncio.sleep(0)  # let the rest of the burst land first
            state = self.device_state()
            content = {k: v for k, v in state.items() if k != "seq"}
            if content != self._published_device_state:
                self._published_device_state = content
                await self.event_bus.emit("devices_changed", **state)

    def _on_phone_notice(self, data: dict) -> None:
        if self.companion.asks_to_disconnect(data.get("item") or {}):
            log.info("the phone app asks to disconnect")
            # Not here: this runs in the daemon's reader, which the disconnection stops.
            spawn_background(self.unbind_device(), "companion-disconnect")

    def _on_unpaired(self, android_id: str) -> None:
        """The user has pressed "Forget", here or on the phone. The app's line ends with the pairing and cannot come back."""
        if self.android_id == android_id and self.serial is not None and is_through_app(self.serial):
            log.info("the pairing of the phone app was removed")
            spawn_background(self.unbind_device(), "companion-unpaired")

    async def _on_phone_display_changed(self, snapshot: dict) -> None:
        profile = self.window_manager.profile
        display = android_shell.phone_display_from_snapshot(snapshot)
        if profile is None or display is None:
            return
        if await self.capability_probe.apply_phone_display(profile, display):
            await self.event_bus.emit("device_profile_changed", profile=profile.model_dump())

    def _phone_tasks(self) -> list[dict]:
        """The daemon's latest task snapshot (the apps in front on the phone's own display); empty without a daemon."""
        daemon = self.daemon_client
        if daemon is None or not daemon.is_connected:
            return []
        state = daemon.last_tasks_state
        if not state.get("ok"):
            return []
        return state.get("tasks") or []

    async def _default_audio_route(self) -> AudioRoute:
        """Route of an app without its own preference = the user's "Ses çıkışı" setting."""
        project = await settings_db.get_project_settings()
        return default_route_for(project.audio_output_mode, project.enable_audio)

    async def _freeform_caption_wanted(self) -> bool:
        """Hide HyperOS' freeform caption while OpenDex windows are open — unless an app was handed to the phone as HyperOS'
        own small window ("Serbest pencere" handoff mode): that window is moved and resized by the very handle we would hide."""
        if not self.window_manager.has_windows() or not self.phone_footprint.allows("caption"):
            return False
        if not self.window_manager.has_phone_handoff():
            return True
        return (await settings_db.get_project_settings()).phone_handoff_windowing != "freeform"

    def _phone_awake_wanted(self) -> bool:
        """Keep the phone awake under open windows — unless the user handed "stay awake" back to the phone."""
        return self.window_manager.has_windows() and self.phone_footprint.allows("stay_awake")

    def _on_footprint_lease_policy(self) -> None:
        """The user changed who owns a leased setting: the leases re-decide at once (a released one gives the value back)."""
        self.phone_awake.request_sync()
        self.freeform_caption.request_sync()
        self.three_fingers.request_sync()

    async def _multi_audio_focus_policy(self) -> str:
        """"ask" | "always" | "never": what the user chose for the phone's several-apps-at-once flag."""
        return (await settings_db.get_project_settings()).multi_audio_focus_policy

    async def _audio_sync_offset(self) -> int:
        """"İkisi": the user's by-ear fine tune (ms) — read when a capture is (re)established or retuned."""
        return (await settings_db.get_project_settings()).audio_sync_offset_ms

    async def _load_monitor_wanted(self) -> bool:
        """The Telefon Yükü switch ("Ölçümü kapat"): read whenever a phone is bound."""
        return (await settings_db.get_project_settings()).device_load_monitor

    async def _on_packages_changed(self, **_payload) -> None:
        self.app_registry.invalidate()

    async def _ping_phone(self) -> bool | None:
        """The link supervisor's question about a silent stream: did the daemon answer `ping`? None = it cannot be asked
        (not connected, an older jar), and the supervisor asks through adb instead."""
        daemon = self.daemon_client
        if not daemon.supports("ping"):
            return None
        return await daemon.ping() is not None

    async def _suppress_legacy_audio(self) -> None:
        await self.session_audio.set_suppressed(True)

    async def _resume_legacy_audio(self) -> None:
        await self.session_audio.set_suppressed(False)
        if self.serial:
            spawn_background(self._start_session_audio_safe(self.serial))

    async def _start_session_audio_safe(self, serial: str) -> None:
        try:
            project = await settings_db.get_project_settings()
            if project.audio_output_mode in ("pc", "both"):
                await self.session_audio.start_session_audio(serial, output_mode=project.audio_output_mode)
        except Exception as exc:
            log.warning("Master session audio start failed on device bind (%s): %s", serial, exc)

    async def _on_thermal(self, level: ThermalLevel) -> None:
        """The phone's own thermal status changed: the user is told. Nothing is slowed down here — Android does that itself."""
        load_markers.record("thermal", detail=level.value)
        await self.event_bus.emit("thermal_throttle", level=level.value)

    def end_pairing_listener(self) -> None:
        """A listener from an earlier QR code has nothing left to wait for. Except when it is the one asking: the phone it
        paired is bound from inside it, and cancelling itself there would undo that very session."""
        task = self.pairing_listener_task
        if task and not task.done() and task is not asyncio.current_task():
            task.cancel()

    def spawn_pairing_listener(self, payload: QrPayload) -> asyncio.Task:
        self.end_pairing_listener()

        async def _on_paired(device) -> None:
            # QR pairing == TLS wireless-debugging pairing by definition — link
            # it to whatever connects to this ip next so _remember_device can
            # mark wireless_debugging_paired (mDNS rediscoverability).
            ip = device.serial.split(":")[0] if ":" in device.serial else device.serial
            self._last_wireless_pairing = (ip, time.time())
            if self.serial is None:
                await self.bind_device(device.serial)
            self.auto_connect_paused = False  # the user scanned the code: their choice (see connect_device)

        async def _on_state(state: str, **detail) -> None:
            await self.event_bus.emit("pairing_state", state=state, service_name=payload.service_name, **detail)

        return asyncio.create_task(
            self.pairing.start_pairing_listener(payload, _on_paired, _on_state),
            name="pairing-listener",
        )

    # -------------------------------------------------------------- shutdown

    async def shutdown(self) -> None:
        log.info("OpenDeX backend shutting down...")
        for task in (self.bootstrap_task, self.pairing_listener_task, self.stream_health_task):
            if task and not task.done():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task

        # The phone daemon is left running on purpose: the next start reuses it, and it exits by itself after 5 idle minutes.
        await self._step("companion.end_session", self.companion.end_session(), 1.5)
        await self._step("window_manager.close_all", self.window_manager.close_all(), self.window_manager.close_all_patience(2.0))
        await self._step("typer.release", self.typer.release(), 1.5)
        await self._step("icon_service.stop_prefetch", stop_prefetch(), 1.0)
        await self._step("multi_audio_focus.release", self.multi_audio_focus.release(self.serial), 3.5)
        await self._step("phone_awake.release", self.phone_awake.release(self.serial), 1.5)
        await self._step("freeform_caption.release", self.freeform_caption.release(self.serial), 1.5)
        await self._step("three_fingers.release", self.three_fingers.release(), 1.5)
        await self._step("app_audio.shutdown", self.app_audio.shutdown(), 1.0)
        await self._step("session_audio.stop_session_audio", self.session_audio.stop_session_audio(), 1.5)
        await self._stop_monitors(timeout=1.2)
        if self.serial:
            # Last: the restart that closes the password-less port ends this link (and a USB session's scrcpy servers).
            await self._step("close_tcpip", self.close_tcpip(self.serial, reason="shutdown"), 8.0)
        await self._step("adb_setup.shutdown", self.adb_setup.shutdown(), 1.0)
        await self._step("updates.stop", self.updates.stop(), 1.0)
        await self._step("clipboard.stop", self.clipboard.stop(), 1.0)
        await self._step("companion.stop", self.companion.stop(), 1.0)
        await self._step("remote_client.stop", self.remote_client.stop(), 1.0)
        log.info("OpenDeX backend shutdown complete.")
