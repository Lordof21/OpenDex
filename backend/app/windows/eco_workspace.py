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

from ..config import Settings
from ..device import android_shell
from ..device.adb import Adb
from ..device.device_manager import DeviceNotBoundError
from ..device.phone_footprint import WORKSPACE_ITEMS as FOOTPRINT_WORKSPACE_ITEMS
from ..device.phone_footprint import bind_script as footprint_bind_script
from ..device.phone_footprint import normalize_policy as normalize_footprint_policy
from ..events import EventBus, cancel_and_wait, spawn_background
from ..logging_config import window_logger
from ..schemas import DeviceProfile, WindowState
from ..streams.broadcaster import BroadcasterRegistry
from ..storage import settings_db
from .scrcpy_launcher import ScrcpyServer
from .spawn_profile import bring_up_server, user_stream_quality
from .task_movement import move_task_to_display
from .task_windowing import FREEFORM, TaskWindowingState, read_task_windowing, settle_task_windowing, task_block
from .workspace_slots import WorkspaceSlots, fit_to_canvas
from . import surfaceflinger_probe

if TYPE_CHECKING:
    from .window_manager import WindowSession

log = logging.getLogger(__name__)

TaskBounds = tuple[int, int, int, int]  # (left, top, right, bottom) — px, paylaşımlı canvas içinde


def visible_to_android_bounds(bounds: TaskBounds, scale: float = 1.0, max_w: int = 0, max_h: int = 0) -> TaskBounds:
    """Frontend'in gördüğü görünür koordinatlardan Android'in internal task bounds'una dönüştürür.
    Subpixel Kuralı (Bölüm 1.2): Başlangıç ofsetlerinde floor, boyutlarda round uygulanır.
    Sanal ekran sınırlarını aşmayacak şekilde esnek ve güvenli sınırlar üretir."""
    left, top, right, bottom = bounds
    w = max(50, right - left)
    h = max(50, bottom - top)
    left_f = int(math.floor(left))
    top_f = int(math.floor(top))
    if abs(scale - 1.0) < 0.01:
        android_w = round(w)
        android_h = round(h)
    else:
        android_w = round(w / scale)
        android_h = round(h / scale)

    android_right = left_f + android_w
    android_bottom = top_f + android_h
    if max_w > 0:
        android_right = min(max_w, android_right)
    if max_h > 0:
        android_bottom = min(max_h, android_bottom)

    return (max(0, left_f), max(0, top_f), max(left_f + 50, android_right), max(top_f + 50, android_bottom))


def android_to_visible_bounds(bounds: TaskBounds, scale: float) -> TaskBounds:
    """Android dumpsys'ten okunan internal task bounds'unu ekrandaki görünür koordinatlara dönüştürür.
    Subpixel Kuralı (Bölüm 1.2): Başlangıç ofsetlerinde floor, boyutlarda round uygulanır.
    Örn: Android 1143x857 bildiriyorsa ve scale 0.70 ise, ekrandaki görünür kutu 800x600'dür."""
    left, top, right, bottom = bounds
    left_f = int(math.floor(left))
    top_f = int(math.floor(top))
    android_w = max(50, right - left)
    android_h = max(50, bottom - top)
    if abs(scale - 1.0) < 0.01:
        return (left_f, top_f, left_f + round(android_w), top_f + round(android_h))
    vis_w = round(android_w * scale)
    vis_h = round(android_h * scale)
    return (left_f, top_f, left_f + vis_w, top_f + vis_h)


_MAX_ANDROID_DENSITY = 800


def android_density(density: int, scale: float = 1.0) -> int:
    """The densityDpi Android must be given so the task LOOKS like `density`.

    HyperOS draws a freeform task at `scale` (0.7): the app lays out and rasterises at its logical box and density, then the
    system shrinks the result. Text therefore shows up at `scale` × the intended size (a 260 DPI task read like 182 DPI).
    Giving Android `density / scale` cancels it: the logical box is `1/scale` larger (visible_to_android_bounds), the density is
    `1/scale` higher, so the dp layout is exactly the one `density` promises on the visible box, and the shrunk text is the
    size `density` promises. `density` everywhere else (UI, ledger, remembered slot) stays the VISIBLE one. No-op at scale 1."""
    if density <= 0 or not (0.3 < scale < 0.98):
        return density
    return min(_MAX_ANDROID_DENSITY, round(density / scale))


_SCALE_EPSILON = 0.02
_MIN_SCALE = 0.3
_MAX_SCALE = 1.05


def next_freeform_scale(known: float | None, measured: float, pending: float | None) -> tuple[float | None, float | None]:
    """The device's freeform scale after one MEASUREMENT of a task (SurfaceFlinger's toDisplayTransform) — `(scale, pending)`.

    The device's value is the scale a task gets when it fits the display (HyperOS 0.70, AOSP 1.0). A task whose box is too big
    for the display is shrunk further (measured: 0.57), so one lower reading must not become the device's value: a HIGHER
    reading is taken at once (the old value was a shortfall — or the ROM changed), a LOWER one only when the next measurement
    confirms it. `scale` None = keep the stored value."""
    if not (_MIN_SCALE < measured <= _MAX_SCALE):
        return None, pending
    if known is None or measured >= known - _SCALE_EPSILON:
        return (measured if known is None or abs(measured - known) > _SCALE_EPSILON else None), None
    if pending is not None and abs(measured - pending) <= _SCALE_EPSILON:
        return measured, None
    return None, measured


def freeform_start_command(display_id: str, component: str, launch_bounds: TaskBounds | None = None) -> str:
    """`am start` of `component` as a freeform (windowing mode 5) task on `display_id`, optionally placed at
    `launch_bounds` (Android px) — the flag some OEM builds ignore, hence the post-launch resize fallback."""
    placement = f"--activity-launch-bounds {','.join(map(str, launch_bounds))} " if launch_bounds else ""
    return (
        f"am start --display {display_id} --windowingMode 5 {placement}"
        f"-f 0x10000000 --activity-reorder-to-front -n {shlex.quote(component)}"
    )


def _same_box(a: TaskBounds, b: TaskBounds, tolerance: int = 2) -> bool:
    return all(abs(x - y) <= tolerance for x, y in zip(a, b))


def layout_class(bounds: TaskBounds, density: int) -> tuple[int, int, int, str]:
    """(w_dp, h_dp, smallest_width_dp, label) of a task box at `density` — the size class an app picks its layout
    by (sw ≥ 720 desktop, ≥ 600 tablet, else phone). Log-only."""
    left, top, right, bottom = bounds
    w_dp = round((right - left) * 160 / density)
    h_dp = round((bottom - top) * 160 / density)
    sw_dp = min(w_dp, h_dp)
    label = "Masaüstü (≥720dp)" if sw_dp >= 720 else ("Tablet (≥600dp)" if sw_dp >= 600 else "Telefon (<600dp)")
    return w_dp, h_dp, sw_dp, label

# WindowState.workspace_id için ayrılmış özel değer — gerçek bir Eco
# Workspace ÜYESİ değil, EcoWorkspaceManager'ın kendi dahili "video pump/WS
# routing" iskeletidir. window_manager.py'nin list_windows() ve
# _active_encoder_count()'u bunu FİLTRELER — frontend'e ASLA sızmaz.
ANCHOR_MARKER = "eco-anchor"
ANCHOR_PACKAGE = "com.opendex.eco_workspace"  # "com.opendex" öneki → mirror_packages.is_internal_package() True:
# handoff izleyicisi, kapanıştaki DPI eşitlemesi ve bütçe yeniden dağıtımı onu zaten atlar — ayrı istisna gerekmez.


DENSITY_MODES = ("auto", "manual")

# A member that Android (or the OEM's small-window layer) shrank on its own — swipe-up to a floating ball, idle auto-collapse —
# is told from one the user merely moved or resized by how much of its box is left: a window moved/resized inside the
# stream keeps most of its area, a ball keeps a sliver.
COLLAPSED_AREA_RATIO = 0.35

# HyperOS mini pencere eşiği: SF ölçeği cihaz ölçeğinin yarısından küçükse (örn. 0,227x < 0,5 × 0,70x) pencere mini moddadır.
MINI_SCALE_RATIO_CEILING = 0.5


def is_mini_scale(measured_scale: float, device_freeform_scale: float) -> bool:
    """True when a measured task scale represents HyperOS's mini floating window (~0.227x to 0.25x)
    rather than a normal freeform scale (0.70x to 1.0x) or standard fit-to-display reduction (~0.57x)."""
    if measured_scale <= 0.05 or device_freeform_scale <= 0.05:
        return False
    return measured_scale < MINI_SCALE_RATIO_CEILING * device_freeform_scale


def parse_mini_task_info(wmshell_dump: str, task_id: str | int) -> dict[str, Any] | None:
    """Extracts mode, scale, and Display 0 touch coordinates for a task from WMShell dump. `coords` is None when the dump does
    not say where the mini window is: a guessed point would tap whatever the phone shows there."""
    if not wmshell_dump:
        return None
    pattern = rf"MiuiFreeformModeTaskInfo\s+mTaskId={task_id}\b.*?(?=MiuiFreeformModeTaskInfo|\Z)"
    match = re.search(pattern, wmshell_dump, re.DOTALL)
    if not match:
        return None
    block = match.group(0)
    mode_m = re.search(r"mMode=(\d+)", block)
    mode = int(mode_m.group(1)) if mode_m else 0
    scale_m = re.search(r"mScale=([\d\.]+)", block)
    scale = float(scale_m.group(1)) if scale_m else 1.0
    dest_m = re.search(r"destinationCenterX=([\d\.]+).*?destinationActualTopY=([\d\.]+)", block)
    folme_m = re.search(r"folmeHeight=([\d\.]+)", block)
    coords = None
    if dest_m:
        cx = float(dest_m.group(1))
        cy = float(dest_m.group(2))
        fh = float(folme_m.group(1)) if folme_m else 200.0
        coords = (int(cx), int(cy + fh / 2.0))
    return {
        "mode": mode,
        "scale": scale,
        "is_mini": mode == 1,
        "coords": coords,
    }


@dataclass(frozen=True)
class MemberCheck:
    """`EcoWorkspaceManager.verify_member`: ok (matches the ledger) | healed (it had collapsed and was put back) | failed
    (collapsed, could not be put back) | unknown (not readable / not on the Workspace display) | absent (no live member)."""

    status: str
    reason: str | None = None
    bounds: TaskBounds | None = None


def collapse_reason(state: TaskWindowingState, expected_android: TaskBounds, workspace_display: str | None) -> str | None:
    """Why a Workspace member's real state is NOT what the ledger says, or None when it is fine / cannot be told.
    Only a POSITIVE reading counts: an unreadable state, or a task that stands on another display (parked on the phone, popped
    out), is never "collapsed" — those flows have their own owners."""
    if not state.found:
        return None
    if workspace_display and state.display_id not in (None, str(workspace_display)):
        return None
    if state.windowing_mode is not None and state.windowing_mode != FREEFORM:
        return f"kip={state.mode_name}"
    if state.visible is False:
        return "görünmez"
    if state.bounds is not None:
        have = (state.bounds[2] - state.bounds[0]) * (state.bounds[3] - state.bounds[1])
        want = (expected_android[2] - expected_android[0]) * (expected_android[3] - expected_android[1])
        if want > 0 and have < want * COLLAPSED_AREA_RATIO:
            return f"küçülmüş ({have}px² < %{COLLAPSED_AREA_RATIO * 100:.0f} × {want}px²)"
    return None


@dataclass
class WorkspaceTask:
    window_id: str
    package: str
    task_id: str
    bounds: TaskBounds
    render_scale: tuple[float, float] = (1.0, 1.0)
    density: int | None = None
    # "auto": yoğunluğu OpenDeX görev boyutuna göre hesaplar (yeniden boyutlandırmada yeniden hesaplanır);
    # "manual": kullanıcı sabitledi — boyutlandırma yoğunluğa DOKUNMAZ. Karar tek yerde (burada) tutulur ki
    # Workspace çerçevesi, Sub-PiP ve DeX-içi kırpma penceresi AYNI kararı versin (eskiden yalnızca ana
    # pencerenin ön yüz belleğindeydi; ayrı JS dünyasındaki PiP göremiyordu).
    density_mode: str = "auto"
    # Android'e yazılan yoğunluğun hesaplandığı freeform ölçeği (bkz. android_density). Ölçek okumadan sonra değişirse
    # yoğunluk yeniden yazılır; yoksa görev önceki ölçeğin telafisiyle çizilmeye devam ederdi.
    density_scale: float = 1.0
    # True ⇒ Android task'ı şu an Display 0'da (telefonda) yaşıyor; Workspace'teki
    # YERİ (bounds/yoğunluk tercihi) korunuyor ama paylaşımlı VD'ye hiçbir maliyeti
    # yok.
    parked: bool = False


class EcoWorkspaceManager:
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

    def __init__(
        self,
        adb: Adb,
        settings: Settings,
        events: EventBus,
        sessions: dict[str, "WindowSession"],
        *,
        serial_getter: Callable[[], str | None],
        profile_getter: Callable[[], DeviceProfile | None],
        start_video_pump: Callable[["WindowSession"], None],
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
        self._anchor: "WindowSession | None" = None
        # What the shared display streams at (the user's settings, read when it is created); members report the same.
        self.max_fps, self.video_bit_rate = settings.DEFAULT_MAX_FPS, settings.DEFAULT_VIDEO_BIT_RATE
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

    async def _remember_placement(self, task: "WorkspaceTask") -> None:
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

        serial = self._serial_getter()
        if not serial:
            raise DeviceNotBoundError()

        server = ScrcpyServer(self._adb, self._settings, serial, daemon=self._daemon_client_getter())
        self.max_fps, self.video_bit_rate, codec = await user_stream_quality(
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
            video_codec=codec,
        ))
        self._server = server
        self._display_id = str(server.display_id or "")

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

        from .window_manager import WindowSession  # döngüsel import'tan kaçınmak için burada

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
        # VD öldü: CANLI üyelerin Android task'ları onunla birlikte gitti — onların
        # oturumları da düşer (aksi halde frontend'de hayalet çerçeve kalır).
        # TELEFONA PARK EDİLMİŞ üyeler hayatta: task'ları Display 0'da, defter
        # kaydı ve oturumları korunur (tekrar Workspace'e alınabilirler).
        dead_members = [wid for wid, t in self._tasks.items() if not t.parked]
        for wid in dead_members:
            self._tasks.pop(wid, None)
            self._resize_epoch.pop(wid, None)
            self._sessions.pop(wid, None)
        self._sessions.pop(anchor_id, None)
        if self._broadcasters is not None:
            self._broadcasters.remove(anchor_id)
        if dead_members:
            with contextlib.suppress(RuntimeError):  # no running loop: nobody to tell
                for wid in dead_members:
                    spawn_background(self._events.emit("workspace_task_removed", window_id=wid))
        self._forget_shared_display()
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

    # ------------------------------------------------------------------ launch-bounds probe & freeform scale bridge

    async def _get_freeform_scale(self, serial: str) -> float:
        """The freeform scale the system applies to a task that fits the display (HyperOS 0.70, AOSP 1.0), as MEASURED on
        this device (`_remember_measured_scale`); 1.0 until a first task has been measured.

        There is no device-wide number to read beforehand: the window dump only carries `mFreeformScale` inside task
        snapshots (fullscreen ones say 1.0 — a read of that was cached as the device's scale once). The first window on a new
        device is therefore placed with 1.0 and corrected from its own measurement (`_finalize_task_registration`)."""
        profile = self._profile_getter()
        scale = profile.freeform_scale if profile else None
        return scale if scale is not None else 1.0

    async def _restore_mini_task(self, serial: str, task_id: str, wlog: logging.Logger | None = None) -> bool:
        """Restores a HyperOS freeform task that was minimized into a mini floating window (0.227x).
        HyperOS's WMShell only creates an InputMonitor for Display 0 (physical screen), dropping touch events on virtual displays.
        By injecting a single tap to the task's destination coordinate on Display 0, MiuiFreeformModeMiniStateHandler.singleTap
        is triggered in system UI, expanding the task back to full freeform size."""
        # 1. Daemon-First: daemon üzerinden doğrudan Display 0 tap
        daemon = self._daemon_client_getter()
        if daemon and daemon.supports("restore_mini_task"):
            try:
                ok = await daemon.restore_mini_task(task_id)
                if ok:
                    await asyncio.sleep(0.4)
                    freeform_scale = await self._get_freeform_scale(serial)
                    geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task_id)
                    if geom and geom.scale_measured and not is_mini_scale(geom.scale_x, freeform_scale):
                        if wlog:
                            wlog.info("🪄 [MINI-RESTORE:SUCCESS] task=%s daemon ile serbest pencereye geri büyütüldü (yeni ölçek: %.2f)", task_id, geom.scale_x)
                        return True
            except Exception as exc:
                if wlog:
                    wlog.info("Daemon restore_mini_task istisnası: %s, adb fallback deneniyor", exc)

        # 2. ADB Shell Fallback: only at the coordinates WMShell's dump gives — a guessed point would tap whatever the phone
        # shows there (an app icon, a button), so without them nothing is sent.
        coords = None
        try:
            dump_out = await self._adb.shell("dumpsys activity service com.android.systemui/.SystemUIService WMShell dump", serial=serial, timeout_s=1.5)
            info = parse_mini_task_info(dump_out, task_id)
            coords = info.get("coords") if info else None
        except Exception as exc:
            if wlog:
                wlog.info("WMShell dump failed during mini restore (%s)", exc)
        if coords is None:
            if wlog:
                wlog.info("🪄 [MINI-RESTORE] task=%s mini pencerenin yeri okunamadı — telefona dokunulmadı", task_id)
            return False

        cx, cy = coords
        if wlog:
            wlog.info("🪄 [MINI-RESTORE] task=%s Display 0 üzerine dokunma gönderiliyor (%d, %d)", task_id, cx, cy)
        await self._adb.shell(f"input -d 0 tap {cx} {cy}", serial=serial, timeout_s=1.5)
        await asyncio.sleep(0.4)

        freeform_scale = await self._get_freeform_scale(serial)
        geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task_id)
        if geom and geom.scale_measured and not is_mini_scale(geom.scale_x, freeform_scale):
            if wlog:
                wlog.info("🪄 [MINI-RESTORE:SUCCESS] task=%s serbest pencereye geri büyütüldü (yeni ölçek: %.2f)", task_id, geom.scale_x)
            return True
        return False

    async def _remember_measured_scale(self, measured: float) -> None:
        """Feeds a task's MEASURED scale into the device's stored one (see `next_freeform_scale`)."""
        profile = self._profile_getter()
        if profile is None:
            return
        scale, self._scale_pending = next_freeform_scale(profile.freeform_scale, measured, self._scale_pending)
        if scale is None:
            return
        log.info("🔍 [ECO WORKSPACE] freeform ölçeği ölçüldü: %.2f (önceki: %s)", scale, profile.freeform_scale)
        profile.freeform_scale = scale
        with contextlib.suppress(Exception):
            await settings_db.save_device_profile(profile.android_id, profile)

    async def _probe_launch_bounds_support(self, serial: str, task_id: str, expected: TaskBounds, *, freeform_scale: float = 1.0) -> bool:
        """`--activity-launch-bounds` fiilen uygulandı mı? Görevin gerçek bounds'u (daemon, yoksa dumpsys —
        `_get_task_actual_bounds`) istenenle karşılaştırılır. Bir kez çalışır, sonuç
        DeviceProfile.supports_launch_bounds'a önbelleklenir."""
        visible = await self._get_task_actual_bounds(serial, task_id, freeform_scale=freeform_scale)
        tolerance = 24  # sistem insets/status bar için küçük piksel toleransı
        return visible is not None and all(abs(a - e) <= tolerance for a, e in zip(visible, expected))

    async def _get_task_actual_bounds(
        self, serial: str, task_id: str, wlog: logging.Logger | None = None, *, freeform_scale: float = 1.0,
    ) -> TaskBounds | None:
        """Task'ın Android WM'deki GERÇEK fiziksel bounds'unu (görünür koordinatlara çevrilmiş) okur.
        0. Daemon-First (En Hızlı, ~1ms):
           opendex-tools.jar daemon'u üzerinden in-memory WindowConfiguration sorgusu.
        1. Yedek: `dumpsys activity activities <task>` çıktısından bounds ayrıştırması.

        Başlık (caption) ve alt inset yüksekliği BİLEREK okunmaz: Workspace görevleri kırpılmaz /
        boyanmaz, görüntü olduğu gibi gösterilir.
        """
        daemon_fallback_reason: str | None = None

        # 0. Daemon-First Fast Path: in-memory Binder IPC (< 2ms)
        daemon = self._daemon_client_getter()
        if daemon and daemon.is_connected:
            try:
                geom = await daemon.get_task_geometry(task_id)
                if geom and geom.get("ok") and "bounds" in geom:
                    actual = tuple(geom["bounds"])
                    if len(actual) == 4 and (actual[2] - actual[0] >= 100) and (actual[3] - actual[1] >= 100):
                        visible = android_to_visible_bounds(actual, freeform_scale)  # type: ignore[arg-type]
                        if wlog:
                            wlog.info(
                                "⚡ [ECO WM:DAEMON_HIT] task=%s Geometri DAEMON'dan okundu (0ms shell): "
                                "android_bounds=%s -> visible_bounds=%s (scale=%.2f)",
                                task_id, actual, visible, freeform_scale,
                            )
                        return visible
                    else:
                        daemon_fallback_reason = f"geçersiz/küçük bounds ({actual})"
                else:
                    err_msg = geom.get("error", "yanıt başarısız") if geom else "yanıt boş"
                    daemon_fallback_reason = f"daemon sorgusu olumsuz ({err_msg})"
            except Exception as exc:
                daemon_fallback_reason = f"daemon istisnası ({exc})"
        elif daemon:
            daemon_fallback_reason = "daemon soketi bağlı değil"
        else:
            daemon_fallback_reason = "daemon istemcisi aktif değil"

        if wlog and daemon_fallback_reason:
            wlog.info(
                "⚠️ [ECO WM:FALLBACK_TO_DUMPSYS] task=%s Daemon kullanılamadı (%s) -> DUMPSYS yedek yoluna düşülüyor",
                task_id, daemon_fallback_reason,
            )

        try:
            # Yalnızca daemon yokken ya da yukarıdaki hızlı yol cevap veremediğinde.
            raw = await self._adb.shell(f"dumpsys activity activities {task_id}", serial=serial, timeout_s=2.5)
            # Dumpsys activity activities tüm sistemi döker. Spesifik task bloğunu izole et:
            target_raw = task_block(raw, task_id) or raw

            if wlog:
                relevant_lines = [
                    line.strip()
                    for line in target_raw.splitlines()
                    if any(k in line.lower() for k in ("bounds", "rect", "windowingmode", "resizemode", "aspect", "orientation"))
                ]
                wlog.info("🔍 [ECO WM:DUMPSYS] task=%s WM dump satırları:\n  %s", task_id, "\n  ".join(relevant_lines[:15]) if relevant_lines else "(ilgili satır yok)")

            # Dumpsys çıktısındaki mGlobalConfig={...} ve mOverrideConfig={...} blokları
            # eski/geçmiş snapshot'ları tuttuğundan regex'in bunlardaki eski değerlere takılmasını engellemek için temizle:
            clean_raw = re.sub(r"m(?:Global|Override)Config=\{.*?\}\s*(?=[a-zA-Z]|\n)", "", target_raw, flags=re.DOTALL)

            for pattern in (
                r"^\s*mBounds=Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\)",
                r"^\s*bounds=Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\)",
                r"CurrentConfiguration=\{.*?mAppBounds=Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\)",
                r"CurrentConfiguration=\{.*?mBounds=Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\)",
                r"mBounds=Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\)",
                r"mAppBounds=Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\)",
                r"taskBounds=Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\)",
                r"bounds=Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\)",
                r"bounds=\[(\d+),(\d+)\]\[(\d+),(\d+)\]",
            ):
                m = re.search(pattern, clean_raw, re.MULTILINE)
                if not m and "CurrentConfiguration" in pattern:
                    m = re.search(pattern, clean_raw, re.DOTALL)
                if m:
                    actual = tuple(int(g) for g in m.groups())
                    # Sistem insets veya durum çubuğu gibi < 100px minik kutuları filtrele
                    if (actual[2] - actual[0] >= 100) and (actual[3] - actual[1] >= 100):
                        visible = android_to_visible_bounds(actual, freeform_scale)  # type: ignore[arg-type]
                        if wlog:
                            wlog.info(
                                "🎯 [ECO WM:ACTUAL_FOUND] task=%s android_bounds=%s -> visible_bounds=%s (scale=%.2f, pattern=%s)",
                                task_id, actual, visible, freeform_scale, pattern,
                            )
                        return visible
        except Exception as exc:
            if wlog:
                wlog.warning("⚠️ [ECO WM:DUMPSYS_ERR] task=%s dumpsys okunamadı: %s", task_id, exc)
        return None

    async def _get_task_effective_bounds(
        self, serial: str, task_id: str, requested: TaskBounds, wlog: logging.Logger | None = None,
    ) -> tuple[TaskBounds, tuple[float, float]]:
        """1. Öncelik: SurfaceFlinger fiziksel görünür alan (GPU gerçeği, Omni-Adapter)
           2. Fallback: WindowManager / Daemon actual visible bounds
           3. Son çare: İstenen hedef kutu
           Döner: (bounds, (scale_x, scale_y))
        """
        freeform_scale = await self._get_freeform_scale(serial)
        wm_bounds = await self._get_task_actual_bounds(serial, task_id, wlog, freeform_scale=freeform_scale)

        # Öncelik 1: SurfaceFlinger Omni-Adapter (GPU gerçeği, OEM leashing/scale'i çözen tek yer). TEK istisna: resize'dan hemen
        # sonra SF'nin GERİDE kalması. WM yeni kutuyu söyler, SF ise uygulama yeni boyutta çizene dek ESKİ yüzeyi gösterir — ölçeği
        # cihazınki (0,70) olduğu halde kutusu WM'den farklıdır. Eskiden SF'ye körü körüne güvenilip bir önceki kutu "gerçek" diye
        # yayınlanıyordu ve UI'daki çerçeve, doğru boyuta gelmiş uygulamayı bırakıp eski boyuta geri sıçrıyordu (günlük 2026-10-25
        # 12:29:20: WM=(209,75,1649,975), SF=(264,96,1704,996) = bir önceki istek). Böyle bir SF kısa bir süre daha beklenir;
        # yetişmezse WM kutusu CİHAZIN ölçeğiyle kullanılır.
        # SF ölçeği cihazınkinden belirgin farklıysa SF geride DEĞİLDİR, pencere gerçekten öyle çizilir: HyperOS mini pencere
        # (telefonda orta tuş → 0,2269). O zaman kutu VE ölçek birlikte SF'den gelir (tutarlı çift). WM kutusunu SF'nin mini
        # ölçeğiyle karıştırmak (günlük 2026-10-27 23:44:46) her görünür→Android dönüşümünü 3 kat büyütmüş, Workspace koruması
        # pencereyi dört turda 106450×75844 px'e "onarmıştı".
        def lagging(g: Any) -> bool:
            if not (g and g.render_bounds and wm_bounds) or _same_box(g.render_bounds, wm_bounds, self.SETTLE_NEAR_PX):
                return False
            rescaled = g.scale_measured and abs(g.scale_x - freeform_scale) > _SCALE_EPSILON
            return not rescaled

        geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task_id)
        for _ in range(self.SF_CATCHUP_TRIES):
            if not lagging(geom):
                break
            await asyncio.sleep(self.SF_CATCHUP_STEP_S)
            geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task_id)
        if lagging(geom):
            if wlog:
                wlog.info(
                    "⏳ [OMNI-ADAPTER] task=%s SF yüzeyi WM'ye yetişmedi (SF=%s, WM=%s): WM kutusu kullanılıyor",
                    task_id, geom.render_bounds, wm_bounds,
                )
            return wm_bounds, (freeform_scale, freeform_scale)
        if geom and geom.render_bounds:
            is_mini = geom.scale_measured and is_mini_scale(geom.scale_x, freeform_scale)
            if is_mini:
                if wlog:
                    wlog.info(
                        "🎯 [OMNI-ADAPTER] task=%s HyperOS mini modda (%s, scale=%.2f) — defter kutusu ve cihaz ölçeği korunuyor: %s",
                        task_id, geom.render_bounds, geom.scale_x, requested,
                    )
                # Mini ölçeği defteri zehirlemesin; kullanıcı tıkladığında verify_member tarafından geri büyütülecek
                return requested, (freeform_scale, freeform_scale)

            # A scale not READ from a transform line is the parser's default, not evidence: the device's value stands in.
            measured = geom.scale_measured and geom.scale_x > 0.1 and geom.scale_y > 0.1
            scale_x = geom.scale_x if measured else freeform_scale
            scale_y = geom.scale_y if measured else freeform_scale
            if measured:
                await self._remember_measured_scale(scale_x)
            if wlog:
                wlog.info(
                    "🎯 [OMNI-ADAPTER] task=%s Render: %s, Scale: (%.2f, %.2f)",
                    task_id, geom.render_bounds, scale_x, scale_y,
                )
            return geom.render_bounds, (scale_x, scale_y)

        # Fallback 1: WindowManager / Daemon doğrudan doğrulanmış görünür bounds
        if wm_bounds:
            if wlog:
                wlog.info("⚠️ [OMNI-ADAPTER] SurfaceFlinger boş, WM bounds kullanılıyor: %s (scale=%.2f)", wm_bounds, freeform_scale)
            return wm_bounds, (freeform_scale, freeform_scale)

        # Fallback 2: İstenen hedef
        return requested, (1.0, 1.0)

    async def _settled_effective_bounds(
        self, serial: str, task_id: str, requested: TaskBounds, wlog: logging.Logger | None = None,
    ) -> tuple[TaskBounds, tuple[float, float]]:
        """`_get_task_effective_bounds` once Android has finished placing the task. One read at a fixed delay returned the
        place the task had been (after a phone -> Workspace move: the phone's), so the frame in the UI sat somewhere
        else than the app. The cheap window-manager reading is repeated until two consecutive readings agree — at once
        when they also sit where the task was asked to go, after at least one more reading when they do not (Android
        may legitimately place it elsewhere: minimum size, insets) — and only then the full reading is taken."""
        freeform_scale = await self._get_freeform_scale(serial)
        previous: TaskBounds | None = None
        for attempt in range(self.SETTLE_TRIES):
            await asyncio.sleep(self.SETTLE_STEP_S)
            seen = await self._get_task_actual_bounds(serial, task_id, freeform_scale=freeform_scale)
            if seen is None:
                break                                          # unreadable: nothing to wait for, the full reading decides
            if previous is not None and _same_box(seen, previous) and (attempt >= 2 or _same_box(seen, requested, self.SETTLE_NEAR_PX)):
                break
            previous = seen
        return await self._get_task_effective_bounds(serial, task_id, requested, wlog)

    # ------------------------------------------------------------------ launch / attach / resize / remove

    async def _finalize_task_registration(
        self,
        window_id: str,
        package: str,
        task_id: str,
        target_bounds: TaskBounds,
        serial: str,
        wlog,
        server,
        *,
        settle_log_tag: str,
        density: int | None = None,
        density_mode: str | None = None,
    ) -> tuple[str, int, int, TaskBounds]:
        """Common tail of open_in_workspace/attach_existing_task once the
        task is placed on the shared VD: set its density (BEFORE the readback: a density change moves the minimum task
        size in pixels, and Android grows the task to comply — after the readback nobody would hear of it), wait for
        the WM layout to settle, read back the real (Android-adjusted) bounds, register the task, and
        emit workspace_task_added."""
        density_scale = launch_scale = await self._get_freeform_scale(serial)
        profile = self._profile_getter()
        placed_blind = profile is None or profile.freeform_scale is None or launch_scale >= 0.98  # no scaling was assumed
        if density:
            await self._daemon_set_task_density(task_id, density, density_scale)
        effective_bounds, scale = await self._settled_effective_bounds(serial, task_id, target_bounds, wlog)
        if scale[0] > 0.1 and abs(scale[0] - launch_scale) > _SCALE_EPSILON:
            # The scale the task was placed with was not what the system actually applies to THIS task: the density is
            # written again with the measured one.
            density_scale = scale[0]
            if density:
                await self._daemon_set_task_density(task_id, density, density_scale)
            if placed_blind and scale[0] < launch_scale:
                # The first window on a device nobody has measured yet (or a stored 1.0 that was never true): its box was
                # sized as if nothing shrinks it, so it came out `scale` too small — give the box again, once.
                await self._resize_task_to(
                    serial, task_id, visible_to_android_bounds(target_bounds, scale[0]), wlog, "SCALE_FIX",
                )
                effective_bounds, scale = await self._settled_effective_bounds(serial, task_id, target_bounds, wlog)
        wlog.info(
            "🔬 [ECO WORKSPACE:%s] %s (task=%s) -> effective=%s (hedef: %s, scale=%s)",
            settle_log_tag, package, task_id, effective_bounds, target_bounds, scale,
        )

        self._tasks[window_id] = WorkspaceTask(
            window_id=window_id, package=package, task_id=task_id, bounds=effective_bounds,
            render_scale=scale, density=density or None, density_scale=density_scale,
            density_mode=density_mode if density_mode in DENSITY_MODES else "auto",
        )
        await self._events.emit(
            "workspace_task_added",
            window_id=window_id, package=package, bounds=list(effective_bounds),
            render_scale=list(scale),
            density=density or None,
            density_mode=self._tasks[window_id].density_mode,
        )

        if self._arrival_hook is not None:
            self._arrival_hook(window_id)
        spawn_background(self._hold_box_after_start(serial, window_id, wlog), name=f"ws-hold-{task_id}")
        stream_w, stream_h = self._stream_dims(server)
        return self._ws_url(), stream_w, stream_h, effective_bounds

    # HyperOS turns a freeform window whose app asks for portrait into its OWN portrait box ~0.3 s after the start (transition
    # FREEFORM_ORIENTATION_CHANGED), after the box above was read back: the app left its frame (device 2026-10-29: Play Store
    # placed at visible (200,100,1500,900), drawn at (243,91,1097,1457), past the Workspace's bottom edge). A resize to the
    # same box afterwards holds (device: put back at +0.8 s, still there at +3 s). Checked early — each reading is ~2 ms through
    # the daemon — and again after the app has settled, for a turn that comes late.
    BOX_HOLD_DELAYS_S = (0.3, 1.0, 2.5)
    BOX_HOLD_TOLERANCE_PX = 6  # visible→Android rounding

    async def _hold_box_after_start(self, serial: str, window_id: str, wlog) -> None:
        """Puts a member that just arrived back into its frame's box (the app's remembered place, else the default) when the
        system moved it away right after the start. Once the user resizes the window, the ledger's box changes or the task
        leaves, the box is no longer this check's: nothing is sent. Never raises."""
        task = self._tasks.get(window_id)
        if task is None:
            return
        box, epoch = task.bounds, self._resize_epoch.get(window_id, 0)
        waited = 0.0
        for delay in self.BOX_HOLD_DELAYS_S:
            await asyncio.sleep(delay - waited)
            waited = delay
            task = self._tasks.get(window_id)
            if task is None or task.parked or task.bounds != box or self._resize_epoch.get(window_id, 0) != epoch:
                return
            try:
                state = await read_task_windowing(self._adb, serial, task.task_id)
                if not state.found or state.windowing_mode != FREEFORM or state.bounds is None:
                    continue
                scale = task.render_scale[0] if task.render_scale[0] > 0.1 else await self._get_freeform_scale(serial)
                want = visible_to_android_bounds(box, scale)
                if _same_box(tuple(state.bounds), want, tolerance=self.BOX_HOLD_TOLERANCE_PX):
                    continue
                wlog.info(
                    "📐 [ECO WORKSPACE:HOLD_BOX] %s (task=%s) +%.1fs sistem kutuyu %s yaptı — çerçevenin kutusuna geri: %s",
                    task.package, task.task_id, delay, tuple(state.bounds), want,
                )
                await self._resize_task_to(serial, task.task_id, want, wlog, "HOLD_BOX")
            except Exception as exc:  # noqa: BLE001 — best effort; the guard on the next press still checks the task
                wlog.debug("[ECO WORKSPACE:HOLD_BOX] task=%s okunamadı: %s", task.task_id, exc)

    async def open_in_workspace(
        self,
        package: str,
        window_id: str,
        *,
        bounds: TaskBounds | None = None,
        density: int | None = None,
        density_mode: str | None = None,
    ) -> tuple[str, int, int, TaskBounds]:
        """Paylaşımlı VD'de YENİ bir freeform task başlatır (`am start`).
        Döner: (ws_url, stream_w, stream_h, effective_bounds)."""
        serial = self._serial_getter()
        if not serial:
            raise DeviceNotBoundError()
        target_bounds, density, density_mode = await self._placement(package, bounds, density, density_mode)
        wlog = window_logger(__name__, window_id)

        server = await self._ensure_shared_display()
        assert self._display_id

        from ..device.deep_navigator import find_task_id_for_package

        component = await self._launch_component(serial, package)

        profile = self._profile_getter()
        freeform_scale = await self._get_freeform_scale(serial)
        android_target = visible_to_android_bounds(target_bounds, freeform_scale)
        wlog.info("🌱 [ECO WORKSPACE:OPEN_REQ] %s -> Hedef Bounds: %s (Android: %s, Scale: %.2f), Component: %s, Display: %s",
                  package, target_bounds, android_target, freeform_scale, component, self._display_id)

        with_bounds = await self._start_freeform(serial, component, android_target, wlog, raise_errors=True)
        try_bounds_flag = with_bounds
        wlog.info("🌱 [ECO WORKSPACE:LAUNCHED] başlatıldı %s.",
                  "(başlatma kutusuyla)" if with_bounds else "(kutusuz)")

        task_id = await find_task_id_for_package(self._adb, package, display_id=self._display_id, serial=serial)
        if not task_id:
            # Fallback to global search across entire device
            task_id = await find_task_id_for_package(self._adb, package, display_id=None, serial=serial)
            if task_id:
                # Task was running on another display; move it to this shared workspace display
                wlog.info("🌱 [ECO WORKSPACE:MOVE_TASK] %s (task=%s) paylaşımlı ekrana (%s) taşınıyor...", package, task_id, self._display_id)
                with contextlib.suppress(Exception):
                    # freeform at its box (see attach_existing_task), then drawn at the freeform scale
                    await move_task_to_display(self._adb, task_id, self._display_id, serial=serial, mode=5, bounds=android_target)
                    await self._rescale_moved_in(serial, task_id, android_target, wlog)

        if not task_id:
            # Brief retry after WM settles
            await asyncio.sleep(0.25)
            task_id = await find_task_id_for_package(self._adb, package, display_id=None, serial=serial)

        if not task_id:
            raise RuntimeError(f"{package} paylaşımlı çalışma alanında başlatılamadı (task_id bulunamadı).")

        # Resizable, and freeform: `--windowingMode 5` is only a request — on a shared VD the phone came back with the task
        # FULLSCREEN at (0,0,VD size) (field log 2026-10-28 20:52 / 20:54: the arrival guard turned it freeform ~2 s later, with
        # the wrong box, because `task resize` does nothing to a fullscreen task and the ledger took that box). A task moved here
        # keeps whatever mode it had on its old display. Both are set in one verified transaction, before anything is read back
        # (nothing is sent when the task already is freeform).
        with contextlib.suppress(Exception):
            await self._adb.shell(f"cmd activity task resizeable {task_id} 2", serial=serial)
        await self._make_freeform(serial, task_id, package, android_target, wlog, skip_if_ok=True, via="açılış")

        if try_bounds_flag and profile is not None and profile.supports_launch_bounds is None:
            supported = await self._probe_launch_bounds_support(serial, task_id, target_bounds, freeform_scale=freeform_scale)
            profile.supports_launch_bounds = supported
            with contextlib.suppress(Exception):
                await settings_db.save_device_profile(profile.android_id, profile)
            wlog.info("🔬 [ECO WORKSPACE] launch-bounds probe sonucu: supports=%s", supported)
            try_bounds_flag = supported

        if not try_bounds_flag:
            # Kanıtlanmış fallback: launch sonrası konumlandırma (am start
            # sırasında bounds flag'i yoksayıldıysa veya hiç yoksa).
            await self._resize_task_to(serial, task_id, android_target, wlog, "FALLBACK_RESIZE_OUT")

        # Android istenen bounds'u aynen vermek ZORUNDA DEĞİL (min genişlik,
        # insets, aspect kısıtları). React çerçevesi GERÇEK kutuyu sarmalı,
        # yoksa çerçeve ile freeform penceresi birbirini tutmaz.
        return await self._finalize_task_registration(
            window_id, package, task_id, target_bounds, serial, wlog, server,
            settle_log_tag="OPEN_EFFECTIVE", density=density, density_mode=density_mode,
        )

    async def attach_existing_task(
        self, package: str, window_id: str, task_id: str, *, bounds: TaskBounds | None = None, density: int | None = None,
        density_mode: str | None = None,
    ) -> tuple[str, int, int, TaskBounds]:
        """Zaten çalışan bir task'ı (başka bir VD'den taşınmış — Dock akışı)
        Eco Workspace'e KAYDEDER. `am start` ÇAĞIRMAZ, sadece move-stack +
        defter kaydı yapar. task_teleporter.dock_to_workspace() kullanır.

        Yer ve yoğunluk geldiği yerden DEĞİL, Workspace'in kendi uzayından gelir: çağıranın verdiği, yoksa uygulamanın
        Workspace'teki SON yeri/yoğunluğu, o da yoksa Workspace'in varsayılanı (bkz. `_placement`)."""
        serial = self._serial_getter()
        if not serial:
            raise DeviceNotBoundError()
        target_bounds, density, density_mode = await self._placement(package, bounds, density, density_mode)
        if not density:
            density = self._settings.ECO_WORKSPACE_DPI  # the VD window's / the phone's density is not this space's
        wlog = window_logger(__name__, window_id)
        server = await self._ensure_shared_display()
        assert self._display_id
        wlog.info("🏠 [ECO WORKSPACE:ATTACH_START] %s (task=%s) -> target_display=%s, bounds=%s", package, task_id, self._display_id, target_bounds)
        freeform_scale = await self._get_freeform_scale(serial)
        android_target = visible_to_android_bounds(target_bounds, freeform_scale)
        try:
            # Freeform at its box in the SAME transaction as the move: moved as fullscreen (the old mode=1), the task was
            # visible fullscreen on this freeform display for a moment, and HyperOS writes exactly that into the app's
            # remembered launch mode — every later start of the app then came up fullscreen (see `_start_freeform`).
            await move_task_to_display(self._adb, task_id, self._display_id, serial=serial, mode=5, bounds=android_target)
            wlog.info("🏠 [ECO WORKSPACE:MOVE_STACK_OK] task=%s display=%s üzerine taşındı", task_id, self._display_id)
        except Exception as exc:
            wlog.warning("⚠️ [ECO WORKSPACE:MOVE_STACK_WARN] move_task_to_display uyarısı: %s", exc)

        try:
            res_res = await self._adb.shell(f"cmd activity task resizeable {task_id} 2", serial=serial)
            wlog.info("🏠 [ECO WORKSPACE:RESIZEABLE] task=%s res=%r", task_id, res_res.strip())
        except Exception as exc:
            wlog.warning("⚠️ [ECO WORKSPACE:RESIZEABLE_ERR] %s", exc)

        component = await self._launch_component(serial, package)
        await self._start_freeform(serial, component, android_target, wlog)

        wlog.info("🔬 [ECO WORKSPACE:DOCK_REQ] %s (task=%s) -> Hedef Bounds: %s (Android: %s, Scale: %.2f)",
                  package, task_id, target_bounds, android_target, freeform_scale)
        # Mode and box again, verified: the adb fallback moves the task with the mode it had where it was — FULLSCREEN from the
        # phone or from its own window — and `am start --windowingMode 5` does not change an existing task's mode (not
        # skip_if_ok: with a box given that check reads only the mode).
        await self._make_freeform(serial, task_id, package, android_target, wlog, skip_if_ok=False, via="dock")
        await self._rescale_moved_in(serial, task_id, android_target, wlog)

        ws_url, stream_w, stream_h, effective_bounds = await self._finalize_task_registration(
            window_id, package, task_id, target_bounds, serial, wlog, server,
            settle_log_tag="ACTUAL_BOUNDS", density=density, density_mode=density_mode,
        )
        wlog.info("🌱 [ECO WORKSPACE] %s dock ile katıldı (task=%s, bounds=%s, freeform_coerced=%s)", package, task_id, effective_bounds, component)
        return ws_url, stream_w, stream_h, effective_bounds

    async def _start_freeform(
        self, serial: str, component: str, android_bounds: TaskBounds | None, wlog, *, raise_errors: bool = False,
    ) -> bool:
        """`am start` of `component` as a freeform task on the Workspace display, at `android_bounds` when given. A build
        whose `am` does not know `--activity-launch-bounds` (HyperOS / Android 16: "Unknown option", the WHOLE start fails)
        is remembered in the device profile and the start is repeated without it — it used to fail on every dock, with a
        Java stack trace in the terminal. Returns whether the bounds went with a successful start. `raise_errors`: a start
        that fails even without the flag raises (opening a window needs the start; a dock only brings the task forward).

        The daemon goes first when bounds are given: it passes them as launch bounds, which `am` cannot on HyperOS — and
        only a start WITH bounds ignores the windowing mode Android remembered for the app. HyperOS remembers only
        FULLSCREEN (never freeform), so an app once fullscreen on this display came back fullscreen on every `am start
        --windowingMode 5` and showed so until `_make_freeform` turned it (device 2026-10-29)."""
        assert self._display_id
        daemon = self._daemon_client_getter()
        if android_bounds is not None and daemon is not None:
            with contextlib.suppress(Exception):
                if await daemon.start_freeform(self._display_id, android_bounds, component):
                    return True
        profile = self._profile_getter()
        if android_bounds is not None and profile is not None and profile.supports_launch_bounds is False:
            android_bounds = None  # this `am` rejects the flag: the start would fail first
        if android_bounds is not None:
            try:
                await self._adb.shell(freeform_start_command(self._display_id, component, android_bounds), serial=serial, timeout_s=3.0)
                return True
            except Exception as exc:  # noqa: BLE001
                if "--activity-launch-bounds" in str(exc):
                    await self._remember_no_launch_bounds()
                    wlog.info("🌱 [ECO WORKSPACE] bu Android `--activity-launch-bounds` bilmiyor — bayraksız başlatılıyor (cihaz profiline yazıldı)")
                else:
                    wlog.warning("⚠️ [ECO WORKSPACE:AM_START_ERR] %s — bayraksız yeniden deneniyor", str(exc).splitlines()[0][:200])
        try:
            await self._adb.shell(freeform_start_command(self._display_id, component), serial=serial, timeout_s=3.0)
        except Exception as exc:  # noqa: BLE001
            if raise_errors:
                raise
            wlog.warning("⚠️ [ECO WORKSPACE:AM_START_ERR] %s", str(exc).splitlines()[0][:200])
        return False

    async def _remember_no_launch_bounds(self) -> None:
        profile = self._profile_getter()
        if profile is None or profile.supports_launch_bounds is False:
            return
        profile.supports_launch_bounds = False
        with contextlib.suppress(Exception):
            await settings_db.save_device_profile(profile.android_id, profile)

    async def _make_freeform(
        self, serial: str, task_id: str, package: str, android_bounds: TaskBounds, wlog, *, skip_if_ok: bool, via: str = "",
    ) -> None:
        """The task's requested windowing mode → freeform, placed at ``android_bounds`` (Android px) and verified
        (task_windowing.settle_task_windowing: the daemon's WindowContainerTransaction applies mode and box together; the
        activity is re-laid out with `am start --windowingMode 5` when that did not take). Never raises."""
        try:
            await settle_task_windowing(
                self._adb, serial, str(task_id), package, target="freeform", display_id=self._display_id,
                daemon=self._daemon_client_getter(), wlog=wlog, freeform_bounds=tuple(android_bounds),
                skip_if_ok=skip_if_ok,
            )
        except Exception as exc:  # noqa: BLE001 — a failed check must not abort the move; the frame shows what Android gave
            wlog.warning("⚠️ [ECO WORKSPACE:FREEFORM] task=%s serbest kipe alınamadı: %s", task_id, exc)
        spawn_background(self._report_chrome_later(serial, task_id, package, via, wlog), name=f"ws-chrome-{task_id}")

    # HyperOS draws a freeform window's caption/handle a moment AFTER the transition, so the report is taken late — right after
    # the move the layers do not exist yet and "chrome=yok" would be a false reading. Two readings tell a caption that comes late
    # from one that never comes.
    CHROME_REPORT_DELAYS_S = (1.5, 5.0)

    async def _report_chrome_later(self, serial: str, task_id: str, package: str, via: str, wlog) -> None:
        """One log line: did the system draw window chrome (HyperOS caption / bottom handle) for this Workspace task, and is it
        visible. Report-only. Field report 2026-10-16: the same app had a header in one Workspace session and none in another, and
        the log could not say why (the transfer line prints `render=?` for Workspace tasks)."""
        waited = 0.0
        for delay in self.CHROME_REPORT_DELAYS_S:
            await asyncio.sleep(delay - waited)
            waited = delay
            with contextlib.suppress(Exception):
                _geom, chrome = await surfaceflinger_probe.probe_task_surface(self._adb, serial, str(task_id))
                wlog.info(
                    "🪟 [ECO WORKSPACE:CHROME] %s (task=%s%s) +%.1fs %s", package, task_id, f", {via}" if via else "", delay,
                    surfaceflinger_probe.format_task_chrome(chrome),
                )

    async def _launch_component(self, serial: str, package: str) -> str:
        """`pkg/.Activity` of the app's launcher entry, or the bare package when it can't be resolved."""

        activity = await android_shell.resolve_package_component(self._adb, serial, package, timeout_s=1.5)
        return activity if activity and "/" in activity else package

    async def _rescale_moved_in(self, serial: str, task_id: str, android_bounds: TaskBounds, wlog) -> None:
        """HyperOS works out a freeform task's window-layer scale (its 0.7 transform) only when the task's box CHANGES. A task
        moved in from another display stayed drawn at 1.0 (its box unscaled: 1.4× its frame, past the Workspace) or at its
        old fullscreen size, although WindowManager had the right box — until something resized it (device 2026-10-29:
        SF (200,100,2057,1243) and (0,0,1920,1080) against the frame's box, for seconds). One pixel out and back is a change:
        drawn at 0.7 in its box right after (measured). Best effort."""
        left, top, right, bottom = android_bounds
        await self._resize_task_to(serial, task_id, (left, top, right + 1, bottom), wlog, "RESCALE")
        await self._resize_task_to(serial, task_id, android_bounds, wlog, "RESCALE")

    async def _resize_task_to(self, serial: str, task_id: str, android_bounds: TaskBounds, wlog, tag: str) -> None:
        """Places a freeform task at `android_bounds` (Android px), best effort. Both spellings are sent as they
        always were: on AOSP `am` is only a wrapper script over `cmd activity`, so the second is probably redundant —
        drop it only after a check on the OEM builds (report, P4 notes)."""
        coords = " ".join(map(str, android_bounds))
        for tool in ("cmd activity", "am"):
            with contextlib.suppress(Exception):
                out = await self._adb.shell(f"{tool} task resize {task_id} {coords}", serial=serial, timeout_s=2.0)
                wlog.info("📐 [ECO WORKSPACE:%s] `%s task resize` output: %r", tag, tool, out)

    def _ws_url(self) -> str:
        assert self._anchor is not None
        return self._anchor.state.ws_url

    @staticmethod
    def _stream_dims(server: ScrcpyServer) -> tuple[int, int]:
        if server.sockets and server.sockets.video_meta:
            return server.sockets.video_meta.width, server.sockets.video_meta.height
        return 0, 0

    async def verify_member(self, window_id: str, *, bring_to_front_if_healthy: bool = False) -> MemberCheck:
        """Is the real task what the ledger says (freeform, visible, its box)? If the OS collapsed it meanwhile (swipe-up
        to a floating ball, idle auto-collapse — nothing on the PC side ever told us), it is put back: freeform + its box
        in ONE transaction, brought to the front, and the frame gets the box Android settled on. A healthy task is never
        resized or rebuilt, never raises.

        ``bring_to_front_if_healthy``: True only for an explicit user press (`WindowManager.verify_workspace_task` from
        the API) — every Workspace member shares ONE real virtual display, so raising a HEALTHY-but-occluded one still
        needs a (cheap, non-destructive) front-reorder, same as the phone's own "tap to front". False for the automatic
        arrival re-check (`_arrival_guard`): a task that just joined must never be yanked back in front of whatever the
        user opened on top of it a moment later."""
        task = self._tasks.get(window_id)
        serial = self._serial_getter()
        if task is None or task.parked or not serial or not self._display_id:
            return MemberCheck("absent")
        wlog = window_logger(__name__, window_id)
        try:
            freeform_scale = await self._get_freeform_scale(serial)
            if await android_shell.is_miui_or_hyperos(self._adb, serial):
                geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task.task_id)
                if geom and geom.scale_measured and is_mini_scale(geom.scale_x, freeform_scale):
                    wlog.warning("🩹 [WS-GUARD] %s (task=%s) HyperOS mini floating modda (ölçek=%.2f) — tek dokunuşla geri büyütülüyor",
                                 task.package, task.task_id, geom.scale_x)
                    healed = await self._restore_mini_task(serial, task.task_id, wlog)
                    if healed:
                        effective, new_scale = await self._settled_effective_bounds(serial, task.task_id, task.bounds, wlog)
                        task.bounds, task.render_scale = effective, new_scale
                        await self._events.emit(
                            "workspace_task_bounds_changed", window_id=window_id, bounds=list(effective), render_scale=list(new_scale),
                        )
                        return MemberCheck("healed", "mini_restored", effective)

            state = await read_task_windowing(self._adb, serial, task.task_id)
            if not self._ledger_box_plausible(task.bounds):
                # A ledger box far bigger than the Workspace itself is OUR error (a bad scale reading), never the task's
                # collapse: "healing" towards it grew Chrome to 106450×75844 px in four rounds (field log 2026-10-27). The
                # ledger takes the box Android really has instead.
                effective, new_scale = await self._get_task_effective_bounds(serial, task.task_id, task.bounds, wlog)
                wlog.warning("🩹 [WS-GUARD] %s defter kutusu Workspace'ten büyük (%s, VD=%dx%d) — onarılmadı, gerçek kutu alındı: %s",
                             task.package, task.bounds, self.vd_w, self.vd_h, effective)
                task.bounds, task.render_scale = effective, new_scale
                await self._events.emit(
                    "workspace_task_bounds_changed", window_id=window_id, bounds=list(effective), render_scale=list(new_scale),
                )
                return MemberCheck("unknown", "ledger_implausible", effective)
            scale = task.render_scale[0] if task.render_scale[0] > 0.1 else 1.0
            android_box = visible_to_android_bounds(task.bounds, scale)
            reason = collapse_reason(state, android_box, self._display_id)
            if reason is None:
                on_workspace = state.found and state.display_id in (None, str(self._display_id))
                if on_workspace and bring_to_front_if_healthy:
                    # The member is healthy (freeform, right box, right display) — but all Workspace members share ONE
                    # real virtual display, so a tap that only reorders OUR frames (WorkspaceCanvas) never changes which
                    # app Android itself draws on top where two tasks' boxes overlap: the captured video still shows
                    # whichever task Android's own stack had in front. A WCT reorder (no relaunch, no state loss — same
                    # call the collapse-heal above already uses) puts the tapped task where the phone's own "tap to
                    # front" puts it, cheap enough to send on every press. Only the id-based raise: bring_task_to_front's
                    # fallback is an `am start`, a new intent some apps answer by going back to their home page — never
                    # worth risking on every press, so without the daemon nothing is sent.
                    daemon = self._daemon_client_getter()
                    if daemon is not None and hasattr(daemon, "reorder_task"):
                        with contextlib.suppress(Exception):
                            await daemon.reorder_task(task.task_id, front=True)
                return MemberCheck("ok" if on_workspace else "unknown")
            wlog.warning(
                "🩹 [WS-GUARD] %s (task=%s) Workspace'te bozulmuş: %s — mod=%s bounds=%s display=%s görünür=%s; geri yerleştiriliyor",
                task.package, task.task_id, reason, state.mode_name, state.bounds, state.display_id, state.visible,
            )
            await self._make_freeform(serial, task.task_id, task.package, android_box, wlog, skip_if_ok=False, via="koruma")
            with contextlib.suppress(Exception):
                await android_shell.bring_task_to_front(
                    self._adb, serial, task.package, self._display_id, task_id=task.task_id, daemon=self._daemon_client_getter(),
                )
            effective, new_scale = await self._settled_effective_bounds(serial, task.task_id, task.bounds, wlog)
            task.bounds, task.render_scale = effective, new_scale
            await self._events.emit(
                "workspace_task_bounds_changed", window_id=window_id, bounds=list(effective), render_scale=list(new_scale),
            )
            after = await read_task_windowing(self._adb, serial, task.task_id)
            still = collapse_reason(after, visible_to_android_bounds(effective, new_scale[0] if new_scale[0] > 0.1 else 1.0), self._display_id)
            if still is None:
                wlog.info("🩹 [WS-GUARD] %s geri yerleştirildi: bounds=%s", task.package, effective)
                return MemberCheck("healed", reason, effective)
            wlog.warning("🩹 [WS-GUARD] %s geri yerleştirilemedi (hâlâ: %s)", task.package, still)
            return MemberCheck("failed", still, effective)
        except Exception as exc:  # noqa: BLE001 — a check must never break the press that triggered it
            wlog.warning("⚠️ [WS-GUARD] task=%s doğrulanamadı: %s", task.task_id, exc)
            return MemberCheck("unknown", str(exc))

    async def resize_task(
        self, window_id: str, bounds: TaskBounds, density: int | None = None, density_mode: str | None = None,
    ) -> TaskBounds | None:
        """Returns the bounds Android actually settled on (what `workspace_task_bounds_changed` carries), or None when
        nothing was resized."""
        task = self._tasks.get(window_id)
        serial = self._serial_getter()
        if not task or task.parked or not serial:
            # parked: task_id artık Display 0'daki TAM EKRAN telefon uygulamasını gösteriyor —
            # `cmd activity task resize` onu bozardı. Slot geometrisi frontend'de yerel kalır
            # ve reclaim isteğiyle birlikte gelir.
            return None
        self._resize_epoch[window_id] = self._resize_epoch.get(window_id, 0) + 1
        wlog = window_logger(__name__, window_id)
        # Inside the Workspace on ALL four sides, at the size asked for (smaller only when bigger than the Workspace): the
        # window is moved in, not cut. Before, only the left/top edge was held — the conversion below clamps those at 0
        # while the far edge stayed, so a window dragged past the left edge SHRANK (log 2026-10-29: (-67,66,1233,866) →
        # 1253 px wide instead of 1300) — and a window dragged past the right/bottom edge stayed half outside.
        requested = tuple(bounds)
        bounds = fit_to_canvas(requested, self.vd_w, self.vd_h)
        if bounds != requested:
            wlog.info("📐 [ECO WORKSPACE:RESIZE_FIT] %s Workspace dışına taşıyordu → içeri alındı: %s", requested, bounds)

        # Density MUST be applied BEFORE the resize commands / effective-bounds
        # readback below, not after (as this used to do): changing a task's
        # densityDpi via WCT changes how many pixels satisfy Android's own
        # minimum resizable-task-size (declared in dp) — a box that was legal
        # at the OLD density can suddenly be BELOW that minimum at a NEW,
        # higher one (calculateWorkspaceTaskDpi deliberately raises DPI for
        # smaller boxes), and WindowManagerService silently grows the task to
        # comply. Applying density afterward meant that growth happened AFTER
        # we had already read back "effective" bounds and emitted them as
        # final — the window would then resize ITSELF a second time with no
        # corresponding event ever telling the frontend why ("300x300
        # yapıyorum, commit gidiyor, sonra pencere kendini 400x400 gibi
        # büyütüyor"). Doing it first means the single effective-bounds read
        # below already reflects whatever size Android actually settles on.
        if density is not None and density > 0 and density != task.density:
            await self.set_task_density(window_id, density, mode=density_mode or task.density_mode)
        elif density_mode in DENSITY_MODES:
            task.density_mode = density_mode

        if await android_shell.is_miui_or_hyperos(self._adb, serial):
            freeform_scale = await self._get_freeform_scale(serial)
            geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task.task_id)
            if geom and geom.scale_measured and is_mini_scale(geom.scale_x, freeform_scale):
                wlog.info("🪄 [ECO WORKSPACE:RESIZE] task=%s mini modda, önce geri büyütülüyor", task.task_id)
                await self._restore_mini_task(serial, task.task_id, wlog)

        scale = task.render_scale[0] if task.render_scale[0] > 0.1 else (await self._get_freeform_scale(serial))
        android_bounds = visible_to_android_bounds(bounds, scale)
        wlog.info("📐 [ECO WORKSPACE:RESIZE_REQ] %s (task=%s) -> vis_bounds=%s, android_bounds=%s (scale=%.2f, req_density=%s)",
                  task.package, task.task_id, bounds, android_bounds, scale, density)
        with contextlib.suppress(Exception):
            await self._adb.shell(f"cmd activity task resizeable {task.task_id} 2", serial=serial)
        await self._resize_task_to(serial, task.task_id, android_bounds, wlog, "RESIZE_OUT")

        effective, new_scale = await self._settled_effective_bounds(serial, task.task_id, bounds, wlog)
        task.bounds = effective
        task.render_scale = new_scale
        await self._resync_density_scale(task)
        await self._remember_placement(task)
        await self._events.emit(
            "workspace_task_bounds_changed",
            window_id=window_id, bounds=list(effective),
            render_scale=list(new_scale),
        )

        active_dpi = task.density or self._settings.ECO_WORKSPACE_DPI
        w_dp, h_dp, sw_dp, label = layout_class(effective, active_dpi)
        wlog.info(
            "📐 [ECO WORKSPACE:RESIZE] %s (task=%s) -> %dx%d px @ %d DPI => %dx%d dp (sw=%ddp: %s) [effective=%s, scale=%s]",
            task.package, task.task_id, effective[2] - effective[0], effective[3] - effective[1], active_dpi,
            w_dp, h_dp, sw_dp, label, effective, new_scale,
        )
        return effective

    async def remove_task(self, window_id: str, *, keep_app: bool = False) -> None:
        """Eco Workspace üyesini defterden düşürür. `keep_app`: uygulama telefonda (çağıran taşıdı ya da zaten oradaydı),
        ona dokunulmaz; yoksa görevi kapatılır. Anchor session'a DOKUNMAZ (bkz. sınıf docstring'i). Son üye ayrılıyorsa
        `_teardown_if_empty` paylaşımlı VD'yi de imha eder."""
        task = self._tasks.pop(window_id, None)
        self._resize_epoch.pop(window_id, None)
        if not task:
            return
        await self._remember_placement(task)
        serial = self._serial_getter()
        close = bool(serial) and not keep_app and not task.parked      # a parked member's app is the phone's now
        if close:
            await self._close_task(serial, task)
        await self._events.emit("workspace_task_removed", window_id=window_id)
        window_logger(__name__, window_id).info(
            "🚪 [ECO WORKSPACE] %s ayrıldı (%s), kalan üye sayısı=%d",
            task.package, "görev kapatıldı" if close else "uygulama telefonda", len(self._tasks),
        )
        await self._teardown_if_empty()

    async def _close_task(self, serial: str, task: WorkspaceTask) -> None:
        """Removes the member's task — what closing a window of its own does (the display takes its task with it).
        `force-stop` only when the task survives that: it would stay visible on the shared display."""
        from ..device.deep_navigator import find_task_id_for_package

        if str(task.task_id).isdigit():
            with contextlib.suppress(Exception):
                await self._adb.shell(f"am stack remove {task.task_id}", serial=serial, timeout_s=2.0)
        with contextlib.suppress(Exception):
            if self._display_id and await find_task_id_for_package(
                self._adb, task.package, display_id=self._display_id, serial=serial,
            ):
                await self._adb.shell(f"am force-stop {shlex.quote(task.package)}", serial=serial, timeout_s=2.0)

    async def _daemon_set_task_density(self, task_id: str, density: int, scale: float = 1.0) -> bool:
        """Task-level densityDpi override via the daemon's WindowContainerTransaction; False when it can't.
        `density` is the VISIBLE density; what Android receives is `android_density(density, scale)`."""
        daemon = self._daemon_client_getter()
        if not (daemon and daemon.is_connected):
            log.warning("⚠️ [ECO WORKSPACE:DENSITY] Daemon aktif değil veya bağlı değil (task=%s).", task_id)
            return False
        try:
            return bool(await daemon.set_task_density(task_id, android_density(density, scale)))
        except Exception as exc:
            log.warning("⚠️ [ECO WORKSPACE:DENSITY] Daemon RPC hatası (task=%s): %s", task_id, exc)
            return False

    async def _density_scale_of(self, task: WorkspaceTask) -> float:
        """The freeform scale the system applies to `task` now: measured (render_scale) when known, else the device's."""
        if task.render_scale[0] > 0.1:
            return task.render_scale[0]
        serial = self._serial_getter()
        return await self._get_freeform_scale(serial) if serial else 1.0

    async def _resync_density_scale(self, task: WorkspaceTask) -> None:
        """After a read-back, when the scale the system really applies differs from the one the density was written for
        (HyperOS scales a freeform window but not a maximised one), write the density again for the new scale."""
        if not task.density or task.parked:
            return
        scale = task.render_scale[0]
        if scale <= 0.1 or abs(scale - task.density_scale) <= 0.02:
            return
        if await self._daemon_set_task_density(task.task_id, task.density, scale):
            task.density_scale = scale

    async def park_task(self, window_id: str, task_id: str | None = None) -> WorkspaceTask | None:
        """Üyeyi "telefona park edilmiş" olarak işaretler. Workspace'teki yeri
        (bounds, yoğunluk tercihi) KORUNUR; Android task'ı çağıran tarafından ZATEN
        Display 0'a taşınmış olmalıdır — burada Android'e hiçbir şey yapılmaz.
        Geriye canlı üye kalmadıysa paylaşımlı VD (ve encoder'ı) hemen serbest bırakılır.
        İdempotent: olay-tetikli yol ile açık kullanıcı isteği çakışabilir."""
        task = self._tasks.get(window_id)
        if task is None:
            return None
        if task_id:
            task.task_id = task_id
        if task.parked:
            return task
        task.parked = True
        await self._remember_placement(task)
        window_logger(__name__, window_id).info(
            "📱 [ECO WORKSPACE] %s telefona park edildi (yeri korunuyor), canlı üye sayısı=%d",
            task.package, len(self._live_tasks()),
        )
        await self._teardown_if_empty()
        return task

    async def unpark_task(
        self, window_id: str, task_id: str | None, *, bounds: TaskBounds | None = None,
    ) -> tuple[str, int, int, TaskBounds]:
        """Park edilmiş üyeyi paylaşımlı VD'ye geri alır. `task_id` verilirse (telefonda
        hâlâ yaşıyor) taşınır (attach_existing_task); verilmezse (uygulama telefonda
        kapatılmış) park edilen yerde SIFIRDAN başlatılır (open_in_workspace).
        Park sırasında task'a telefon DPI'ı yazılmıştı — burada Workspace yoğunluğu geri
        yüklenir (aksi halde görev 520 DPI ile 160 DPI'lık VD'de çift yoğun görünür)."""
        parked = self._tasks.get(window_id)
        if parked is None or not parked.parked:
            raise RuntimeError(f"{window_id} telefona park edilmiş bir Workspace üyesi değil.")
        slot = bounds or parked.bounds
        remembered = parked.density
        target = remembered or self._settings.ECO_WORKSPACE_DPI
        try:
            if task_id:
                result = await self.attach_existing_task(parked.package, window_id, task_id, bounds=slot, density=target)
            else:
                result = await self.open_in_workspace(parked.package, window_id, bounds=slot, density=target)
        except Exception:
            # _ensure_shared_display() başarılı olup sonraki adım patladıysa paylaşımlı VD
            # canlı üyesiz kalır — sızdırma.
            await self._teardown_if_empty()
            raise
        self._tasks[window_id].density = remembered
        if remembered:
            await self._events.emit("workspace_task_density_changed", window_id=window_id, density=remembered)
        return result

    async def take_task_out(self, window_id: str) -> WorkspaceTask | None:
        """Task'ı workspace defterinden düşürür AMA Android tarafında hiçbir
        şey yapmaz — çağıran (task_teleporter.popout_to_desktop) task'ı ZATEN
        başka bir display'e taşıdığı için burada force-stop edilMEMELİdir."""
        task = self._tasks.pop(window_id, None)
        self._resize_epoch.pop(window_id, None)
        if task:
            await self._remember_placement(task)
            window_logger(__name__, window_id).info(
                "🌸 [ECO WORKSPACE] %s tomurcuklanmak üzere defterden düşürüldü, kalan üye sayısı=%d",
                task.package, len(self._tasks),
            )
        await self._teardown_if_empty()
        return task

    async def set_task_density(self, window_id: str, density: int, mode: str = "manual") -> bool:
        """AOSP WindowContainerTransaction kullanarak Eco Workspace içindeki
        belirli bir görevin (task) densityDpi Configuration override'ını ayarlar.
        Bu işlem tek bir paylaşımlı VirtualDisplay içinde gerçekleşir,
        ekstra encoder/VPU maliyeti oluşturmaz."""
        task = self._tasks.get(window_id)
        if not task:
            window_logger(__name__, window_id).warning("⚠️ [ECO WORKSPACE:DENSITY] görev bulunamadı")
            return False
        if task.parked:
            window_logger(__name__, window_id).info("ℹ️ [ECO WORKSPACE:DENSITY] telefonda park halinde — yoğunluk unpark'ta uygulanacak")
            return False

        scale = await self._density_scale_of(task)
        if not await self._daemon_set_task_density(task.task_id, density, scale):
            return False
        task.density = density
        task.density_scale = scale
        if mode in DENSITY_MODES:
            task.density_mode = mode
        await self._remember_placement(task)
        await self._events.emit(
            "workspace_task_density_changed",
            window_id=window_id,
            density=density,
            density_mode=task.density_mode,
        )
        w_dp, h_dp, sw_dp, label = layout_class(task.bounds, density)
        window_logger(__name__, window_id).info(
            "🎯 [ECO WORKSPACE:DENSITY] %s (task=%s) -> Yeni DPI: %d => %dx%d dp (sw=%ddp: %s)",
            task.package, task.task_id, density, w_dp, h_dp, sw_dp, label,
        )
        return True

