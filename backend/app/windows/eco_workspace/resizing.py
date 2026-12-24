"""EcoWorkspaceManager, keeping a member as the ledger says: verify / heal, resize, per-task density."""
from __future__ import annotations

import contextlib
from typing import TYPE_CHECKING

from ...device import android_shell
from ...logging_config import window_logger
from ..task_windowing import read_task_windowing
from ..workspace_slots import fit_to_canvas
from .. import surfaceflinger_probe

if TYPE_CHECKING:
    pass

from .common import log
from .geometry import (
    DENSITY_MODES, MemberCheck, TaskBounds, WorkspaceTask,
    android_density, collapse_reason,
    is_mini_scale, layout_class, visible_to_android_bounds,
)


class ResizeMixin:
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
        if self.server is not None and not self.server.is_alive:
            return MemberCheck("absent")      # its display is gone with the link: the heal's work, not a collapse to repair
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
