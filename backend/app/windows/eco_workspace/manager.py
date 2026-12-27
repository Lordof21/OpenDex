"""EcoWorkspaceManager: its state and the shared virtual display. Task operations come from the mixins."""
from __future__ import annotations

import contextlib
import uuid
from typing import TYPE_CHECKING, Any
from collections.abc import Callable

from ...config import Settings
from ...device import android_shell
from ...device.adb import Adb
from ...device.device_manager import DeviceNotBoundError
from ...device.phone_footprint import WORKSPACE_ITEMS as FOOTPRINT_WORKSPACE_ITEMS
from ...device.phone_footprint import bind_script as footprint_bind_script
from ...device.phone_footprint import normalize_policy as normalize_footprint_policy
from ...events import EventBus, cancel_and_wait, spawn_background
from ...schemas import DeviceProfile, ProjectSettings, WindowState
from ...streams.broadcaster import BroadcasterRegistry
from ...storage import settings_db
from ..scrcpy_launcher import ScrcpyServer
from ..spawn_profile import bring_up_server, resolution_aware_bitrate, user_stream_quality
from ..workspace_slots import WorkspaceSlots, fit_to_canvas

if TYPE_CHECKING:
    from ..window_manager import WindowSession

from .common import log
from .geometry import (
    ANCHOR_MARKER, ANCHOR_PACKAGE, TaskBounds, WorkspaceTask,
)
from .bounds import BoundsMixin
from .lifecycle import LifecycleMixin
from .resizing import ResizeMixin


class EcoWorkspaceManager(BoundsMixin, LifecycleMixin, ResizeMixin):
    """Cihaz bağlı olduğu sürece EN FAZLA bir paylaşımlı Eco Workspace VD'si
    tutar (Karar: basitlik — çoklu workspace kavramı mimari planın kapsamında
    yok, gereksiz karmaşıklık olurdu).

    Video pump / WS routing kimliği: `session_reconfigure.start_video_pump(session)`
    broadcaster kimliğini `session.state.window_id`'den ÇAĞRILDIĞI ANDA
    closure'a gömer; bu yüzden "hangi üye ilk açıldıysa o owner'dır, ayrılırsa
    devredilir" tasarımı ÇALIŞMAZ (devir, zaten akan görevin closure'ını
    değiştirmez). Çözüm: paylaşımlı VD oluşturulduğunda, hiçbir gerçek
    pencereye ait OLMAYAN, sadece bu sınıfın kendi kullandığı sabit bir
    "anchor" WindowSession yaratılır (`self._anchor`) — WS routing/pump ömrü
    boyunca SABİT kalır, üyelerin gelip gitmesinden tamamen bağımsızdır."""

    DEFAULT_BOUNDS: TaskBounds = (120, 60, 1560, 960)

    # Android applies a move, a density and bounds ASYNCHRONOUSLY: right after them a read still returns where the task
    # WAS. The bounds are read again until two readings agree (see _settled_effective_bounds).
    SETTLE_STEP_S = 0.12
    SETTLE_TRIES = 5
    SETTLE_NEAR_PX = 24      # "where we asked": the same slack the launch-bounds probe allows for system insets
    SF_CATCHUP_TRIES = 3     # SurfaceFlinger still drawing the old surface after a resize: re-read it this often…
    SF_CATCHUP_STEP_S = 0.08  # …this far apart, then trust WindowManager's box
    # HyperOS animates every freeform resize at about 1:1 (measured 2026-12-24: 1.08 → 1.00 from 170 to 600 ms after it, nearly still for
    # the last 250 ms) and then snaps to its own 0.70. A scale that is not the device's is believed once it has stood still this long…
    SCALE_STILL_S = 0.6
    SCALE_WAIT_MAX_S = 2.0   # …and when it never does, WindowManager's box at the device's scale is used

    def __init__(
        self,
        adb: Adb,
        settings: Settings,
        events: EventBus,
        sessions: dict[str, WindowSession],
        *,
        serial_getter: Callable[[], str | None],
        profile_getter: Callable[[], DeviceProfile | None],
        start_video_pump: Callable[[WindowSession], None],
        broadcasters: BroadcasterRegistry | None = None,
        daemon_client_getter: Callable[[], Any] | None = None,
        arrival_hook: Callable[[str], None] | None = None,
        footprint_getter: Callable[[], Any] | None = None,
    ) -> None:
        self._adb = adb
        self._settings = settings
        self._events = events
        self._sessions = sessions  # WindowManager'ın AYNI sözlüğü — kopya değil
        # Paylaşımlı VD ölünce anchor'ın broadcaster'ı kayıt defterinden düşürülüp
        # bağlı WS istemcilerine CLOSE_SENTINEL gönderilmeli — aksi halde decoder'lar
        # (ana pencere + açık Sub-PiP'ler) ölü bir kuyrukta sessizce bekler.
        self._broadcasters = broadcasters
        self._serial_getter = serial_getter
        self._profile_getter = profile_getter
        self._start_video_pump = start_video_pump
        # WindowManager's daemon client (injected like every other collaborator here; this used to reach for the
        # module-global active-client lookup from two different import sites).
        self._daemon_client_getter = daemon_client_getter or (lambda: None)
        # Called with the window id once a task has joined (opened, docked, brought back from the phone): the owner re-checks it a
        # moment later, when Android has finished — and possibly undone — the transition (WindowManager._guard_workspace_arrival).
        self._arrival_hook = arrival_hook
        # What the user lets OpenDeX change on the phone itself (device/phone_footprint.py); None = everything (tests).
        self._footprint_getter = footprint_getter or (lambda: None)

        self._server: ScrcpyServer | None = None
        self._display_id: str | None = None
        self._anchor: WindowSession | None = None
        # What the shared display streams at (the user's settings, read when it is created); members report the same.
        self.max_fps, self.video_bit_rate = settings.DEFAULT_MAX_FPS, settings.DEFAULT_VIDEO_BIT_RATE
        self.codec = "auto"
        self._tasks: dict[str, WorkspaceTask] = {}  # window_id -> WorkspaceTask
        # Counts each member's resizes: a box the user set after the start is theirs (see `_hold_box_after_start`).
        self._resize_epoch: dict[str, int] = {}
        self._vd_w: int | None = None
        self._vd_h: int | None = None
        self._scale_pending: float | None = None  # a lower freeform-scale reading awaiting its confirmation (next_freeform_scale)
        # Where each app's Workspace window was the last time (see workspace_slots.py): an app that comes into the
        # Workspace — from its own VD window, from the phone, or in a later session — returns to ITS place here.
        self._slots = WorkspaceSlots(settings_db.get_workspace_slot, settings_db.save_workspace_slot)

    # ------------------------------------------------------------------ durum

    @property
    def slots(self) -> WorkspaceSlots:
        return self._slots

    async def _placement(
        self, package: str, bounds: TaskBounds | None, density: int | None, density_mode: str | None,
    ) -> tuple[TaskBounds, int | None, str | None]:
        """Where and how dense an app enters the Workspace: what the caller asked for, else what the app had the last time
        it was here, else the Workspace's own default box. NEVER the size it had where it came from."""
        slot = await self._slots.recall(package)
        canvas_w = self._vd_w or self._settings.ECO_WORKSPACE_DISPLAY_W
        canvas_h = self._vd_h or self._settings.ECO_WORKSPACE_DISPLAY_H
        if bounds is None:
            bounds = fit_to_canvas(slot.bounds, canvas_w, canvas_h) if slot else self.DEFAULT_BOUNDS
        if density is None and slot is not None:
            density, density_mode = slot.density, density_mode or slot.density_mode
        return bounds, density, density_mode

    async def _remember_placement(self, task: WorkspaceTask) -> None:
        await self._slots.remember(task.package, task.bounds, task.density, task.density_mode)

    def _live_tasks(self) -> list[WorkspaceTask]:
        """Paylaşımlı VD'de GERÇEKTEN yaşayanlar — telefona park edilmişler hariç."""
        return [t for t in self._tasks.values() if not t.parked]

    @property
    def is_active(self) -> bool:
        return self._server is not None and bool(self._live_tasks())

    def live_task_ids(self) -> list[str]:
        return [t.window_id for t in self._live_tasks()]

    @property
    def member_count(self) -> int:
        return len(self._live_tasks())

    @property
    def display_id(self) -> str | None:
        return self._display_id

    # A visible task box may run a little past the Workspace (dragged half off-screen), never this far.
    LEDGER_MAX_VD_FACTOR = 1.5

    def _ledger_box_plausible(self, bounds: TaskBounds) -> bool:
        width, height = bounds[2] - bounds[0], bounds[3] - bounds[1]
        return width <= self.vd_w * self.LEDGER_MAX_VD_FACTOR and height <= self.vd_h * self.LEDGER_MAX_VD_FACTOR

    @property
    def vd_w(self) -> int:
        return self._vd_w or self._settings.ECO_WORKSPACE_DISPLAY_W

    @property
    def vd_h(self) -> int:
        return self._vd_h or self._settings.ECO_WORKSPACE_DISPLAY_H

    @property
    def server(self) -> ScrcpyServer | None:
        return self._server

    def get_task(self, window_id: str) -> WorkspaceTask | None:
        return self._tasks.get(window_id)

    # ------------------------------------------------------------------ paylaşımlı VD

    async def _ensure_shared_display(self) -> ScrcpyServer:
        if self._server is not None and self._server.is_alive:
            return self._server
        self._drop_dead_display()

        serial = self._serial_getter()
        if not serial:
            raise DeviceNotBoundError()

        server = ScrcpyServer(self._adb, self._settings, serial, daemon=self._daemon_client_getter())
        self.max_fps, self.video_bit_rate, self.codec = await user_stream_quality(
            self._settings, self._settings.ECO_WORKSPACE_DISPLAY_W, self._settings.ECO_WORKSPACE_DISPLAY_H,
        )
        sockets = await bring_up_server(server, lambda: server.spawn(
            new_display=f"{self._settings.ECO_WORKSPACE_DISPLAY_W}x{self._settings.ECO_WORKSPACE_DISPLAY_H}",
            dpi=self._settings.ECO_WORKSPACE_DPI,
            max_size=0,
            video_bit_rate=self.video_bit_rate,
            max_fps=self.max_fps,
            control=True,
            send_frame_meta=True,
            flex_display=False,  # paylaşımlı VD boyutu sabit — flex tek-pencere teleport'a özgü
            video_codec=self.codec,
        ))
        # scrcpy names its display in a log line that can come late. Taken without it, the Workspace had no display: every later
        # try found the running server and failed on the same empty number.
        display_id = await server.wait_for_display_id()
        if not display_id:
            with contextlib.suppress(Exception):
                await server.stop()
            raise RuntimeError("Çalışma alanının ekranı telefonda açılamadı (ekran numarası gelmedi). Yeniden dene.")
        self._server = server
        self._display_id = str(display_id)

        # ONE adb round trip (`;`: each command independent of the others' failure): non-resizable apps may be freeform
        # windows on the shared display. Only what the Workspace itself needs is written, and NEVER a setting of the
        # phone's own UI: `enable_freeform_support` / `force_resizable_activities` were already written when the device
        # was bound (window_manager.bind_device), and `hide_gesture_line` — the user's own gesture-bar choice (Xiaomi/
        # HyperOS) — was DELETED here on every open, which made SystemUI reset the phone's gesture handling. The virtual
        # display hides its own nav bar locally (scrcpy vd_system_decorations=false); the phone's gestures are not ours
        # to touch. The display-scoped commands (`-d <id>`) cannot reach the physical screen. The phone-wide ones are "phone
        # footprints" the user may hand back to the phone (device/phone_footprint.py): those are left alone (cleared if an
        # earlier session wrote them).
        footprint = self._footprint_getter()
        phone_cmds = (
            footprint.workspace_script() if footprint is not None
            else footprint_bind_script(normalize_footprint_policy(None), FOOTPRINT_WORKSPACE_ITEMS)
        )
        display_cmds = (
            f"; wm set-display-windowing-mode -d {self._display_id} 5; wm set-ignore-orientation-request -d {self._display_id} true"
            if self._display_id else ""
        )
        with contextlib.suppress(Exception):
            await self._adb.shell(phone_cmds + display_cmds, serial=serial)

        from ..window_manager import WindowSession  # döngüsel import'tan kaçınmak için burada

        self._vd_w = self._settings.ECO_WORKSPACE_DISPLAY_W
        self._vd_h = self._settings.ECO_WORKSPACE_DISPLAY_H
        if self._display_id:
            size = await android_shell.read_display_size(self._adb, serial, self._display_id)
            if size:
                self._vd_w, self._vd_h = size
            log.info(
                "🌱 [ECO WORKSPACE] VD gerçek boyut: %dx%d (istenen: %dx%d)",
                self._vd_w, self._vd_h,
                self._settings.ECO_WORKSPACE_DISPLAY_W, self._settings.ECO_WORKSPACE_DISPLAY_H,
            )

        anchor_id = f"eco-anchor-{uuid.uuid4().hex[:10]}"
        stream_w = sockets.video_meta.width if sockets.video_meta else self.vd_w
        stream_h = sockets.video_meta.height if sockets.video_meta else self.vd_h
        anchor_state = WindowState(
            window_id=anchor_id, package=ANCHOR_PACKAGE,
            width=stream_w, height=stream_h,
            display_id=self._display_id, ws_url=f"/ws/video/{anchor_id}",
            workspace_id=ANCHOR_MARKER,
        )
        anchor_session = WindowSession(
            state=anchor_state, server=server,
            target_display_w=self.vd_w,
            target_display_h=self.vd_h,
            stream_w=stream_w, stream_h=stream_h,
            dpi=self._settings.ECO_WORKSPACE_DPI,
            max_fps=self.max_fps,
            video_bit_rate=self.video_bit_rate,
            max_size=0,
        )
        # WindowManager'ın PAYLAŞTIĞI sözlüğe yazılır — /ws/video/{anchor_id}
        # normal get_session(window_id) yoluyla, websockets.py'de HİÇBİR
        # değişiklik gerekmeden çalışır.
        self._sessions[anchor_id] = anchor_session
        self._start_video_pump(anchor_session)
        self._anchor = anchor_session

        log.info("🌱 [ECO WORKSPACE] Paylaşımlı VD oluşturuldu (disp_id=%s, anchor=%s)", self._display_id, anchor_id)
        return server

    def _drop_dead_display(self) -> None:
        """The books of a shared display whose server died, before a new one takes its place: its anchor would stay listed as a
        stream nobody feeds."""
        if self._anchor is not None:
            anchor_id = self._anchor.state.window_id
            self._sessions.pop(anchor_id, None)
            if self._broadcasters is not None:
                self._broadcasters.remove(anchor_id)
        self._forget_shared_display()

    def streams_with(self, project: ProjectSettings) -> bool:
        """Does the shared display already stream with these quality settings?"""
        bit_rate = resolution_aware_bitrate(
            self._settings.ECO_WORKSPACE_DISPLAY_W, self._settings.ECO_WORKSPACE_DISPLAY_H,
            project.max_fps, project.video_bit_rate, self._settings,
        )
        return (self.max_fps, self.video_bit_rate, self.codec) == (project.max_fps, bit_rate, project.video_codec)

    def notify_anchor_pump_terminated(self, window_id: str) -> None:
        """session_reconfigure.py'nin pump wrapper'ı, HERHANGİ bir session'ın
        video pompası bittiğinde çağırır — burada sadece bu window_id gerçekten
        BU yöneticinin kendi anchor'ıysa tepki verilir. Hem normal teardown'ı
        (`_teardown_if_empty` zaten anchor.pump_task'ı iptal edip bekliyor —
        bu metodun pompa bitince tetiklenmesi orada da zararsızca çakışır,
        state zaten temizdi) HEM DE dışarıdan/Android tarafından VD çöktüğünde
        hiçbir normal teardown çağrısı hiç yapılmadan pompanın kendiliğinden
        bitmesi durumunu kapsar — ikinci durum, düzeltilmeden önce, hayalet
        anchor oturumunun sonsuza dek encoder bütçesinde bir slot işgal
        etmesine yol açıyordu."""
        if self._anchor is None or self._anchor.state.window_id != window_id:
            return
        anchor_id = self._anchor.state.window_id
        # The display is gone, its apps are not: Android puts them on the phone's own screen (vd_destroy_content=false). So the
        # live members are what a handoff leaves behind — parked, their place kept, "Bring back to PC" on their frame.
        for wid, task in self._tasks.items():
            if task.parked:
                continue
            task.parked = True
            session = self._sessions.get(wid)
            if session is not None:
                session.state.handoff_to_phone = True
                session.state.display_id = "0"
            with contextlib.suppress(RuntimeError):  # no running loop: nobody to tell
                spawn_background(self._events.emit(
                    "app_handoff_to_phone", window_id=wid, package=task.package, display_id="0", relaunched=False,
                ))
        self._drop_dead_display()
        log.warning("🧹 [ECO WORKSPACE] Hayalet anchor oturumu (%s) video pompası koptuğu için temizlendi.", anchor_id)

    def _forget_shared_display(self) -> None:
        """No shared VD any more (torn down, or died under us): the next member creates a fresh one."""
        self._server = None
        self._display_id = None
        self._anchor = None
        self._vd_w = None
        self._vd_h = None

    async def _teardown_if_empty(self) -> None:
        if self._live_tasks() or self._server is None:
            return
        anchor = self._anchor
        if anchor is not None and self._broadcasters is not None:
            # İstemciler kaynak yıkımından ÖNCE haberdar edilir (close_window ile aynı sıra).
            self._broadcasters.remove(anchor.state.window_id)
        if anchor is not None:
            await cancel_and_wait(anchor.pump_task)
        with contextlib.suppress(Exception):
            await self._server.stop()
        if anchor is not None:
            self._sessions.pop(anchor.state.window_id, None)
        self._forget_shared_display()
        log.info("🌱 [ECO WORKSPACE] Son üye ayrıldı, paylaşımlı VD imha edildi.")
