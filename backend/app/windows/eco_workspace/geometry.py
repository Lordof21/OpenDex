"""Pure geometry and records of the Eco Workspace: visible <-> Android bounds, scale, density, mini / collapsed detection."""
from __future__ import annotations

import math
import re
import shlex
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from ..task_windowing import FREEFORM, TaskWindowingState

if TYPE_CHECKING:
    pass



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
UNSCALED_FROM = 0.98             # a scale from here up means "the system does not shrink this task"
_MIN_SCALE = 0.3
_MAX_SCALE = 1.05


def next_freeform_scale(known: float | None, measured: float, pending: float | None) -> tuple[float | None, float | None]:
    """The device's freeform scale after one MEASUREMENT of a task (SurfaceFlinger's toDisplayTransform) — `(scale, pending)`.

    The device's value is the scale a task gets when it fits the display (HyperOS 0.70, AOSP 1.0). A task whose box is too big
    for the display is shrunk further (measured: 0.57), so one lower reading must not become the device's value: a HIGHER
    reading is taken at once (the old value was a shortfall), a LOWER one only when the next measurement confirms it — and so is
    "not shrunk at all" on a device that shrinks: a maximised window or a resize animation says it too. `scale` None = keep the
    stored value."""
    if not (_MIN_SCALE < measured <= _MAX_SCALE):
        return None, pending
    stops_shrinking = known is not None and known < UNSCALED_FROM - _SCALE_EPSILON and measured >= UNSCALED_FROM
    if known is None or (measured >= known - _SCALE_EPSILON and not stops_shrinking):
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
    return all(abs(x - y) <= tolerance for x, y in zip(a, b, strict=False))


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
