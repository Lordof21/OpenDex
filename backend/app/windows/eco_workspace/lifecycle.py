"""EcoWorkspaceManager, a member's life: open, attach, freeform start, park / unpark, take out, remove."""
from __future__ import annotations

import asyncio
import contextlib
import shlex
from typing import Any

from ..mirror_packages import holds_the_line
from ...device import android_shell
from ...device.device_manager import DeviceNotBoundError
from ...events import spawn_background
from ...logging_config import window_logger
from ...storage import settings_db
from ..scrcpy_launcher import ScrcpyServer
from ..task_movement import move_task_to_display
from ..task_windowing import FREEFORM, read_task_windowing, settle_task_windowing
from .. import surfaceflinger_probe

from .geometry import (
    DENSITY_MODES, TaskBounds, WorkspaceTask,
    _SCALE_EPSILON, UNSCALED_FROM, _same_box, android_density, freeform_start_command, is_mini_scale, visible_to_android_bounds,
)


class LifecycleMixin:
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
                if delay >= self.SCALE_CHECK_FROM_S:
                    await self._correct_scale(serial, task, tuple(state.bounds), wlog)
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

    SCALE_CHECK_FROM_S = 1.0  # by then the app has drawn, and the start animation (it reads 1.00) is over

    async def _correct_scale(self, serial: str, task: WorkspaceTask, android_box: TaskBounds, wlog) -> None:
        """The scale the member was booked with against the one it is drawn at. Read back right after the start the app often has
        no surface yet, so the device's STORED scale stood in; a wrong one (0.93 instead of 0.70, stored by an earlier version)
        was then never noticed and every window came out a quarter smaller than its frame. A task that fits the display is drawn
        at the device's own scale (one too big for it is shrunk further), so that reading replaces the stored value at once."""
        width, height = android_box[2] - android_box[0], android_box[3] - android_box[1]
        if not self._vd_w or not self._vd_h or width > self._vd_w or height > self._vd_h:
            return
        geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task.task_id)
        booked = task.render_scale[0]
        if (
            geom is None or not geom.scale_measured or geom.scale_x >= UNSCALED_FROM or is_mini_scale(geom.scale_x, booked)
            or abs(geom.scale_x - booked) <= _SCALE_EPSILON
        ):
            return
        wlog.info("🔍 [ECO WORKSPACE:SCALE_CHECK] %s (task=%s) %.2f ile kaydedildi, %.2f ile çiziliyor — düzeltiliyor",
                  task.package, task.task_id, booked, geom.scale_x)
        task.render_scale, task.density_scale = (geom.scale_x, geom.scale_y), geom.scale_x
        await self._store_scale(geom.scale_x)
        if task.density:
            await self._daemon_set_task_density(task.task_id, task.density, geom.scale_x)

    async def open_in_workspace(self, package: str, window_id: str, **placement: Any) -> tuple[str, int, int, TaskBounds]:
        """Starts `package` as a new freeform window of the Workspace (`_open_in_workspace`). When it cannot start and nobody
        else is there, the shared display it had built goes too: it would go on streaming an empty screen."""
        try:
            return await self._open_in_workspace(package, window_id, **placement)
        except BaseException:
            await self._teardown_if_empty()
            raise

    async def attach_existing_task(
        self, package: str, window_id: str, task_id: str, **placement: Any,
    ) -> tuple[str, int, int, TaskBounds]:
        """Takes a running task into the Workspace (`_attach_existing_task`); a failure leaves no empty display behind."""
        try:
            return await self._attach_existing_task(package, window_id, task_id, **placement)
        except BaseException:
            await self._teardown_if_empty()
            raise

    async def _open_in_workspace(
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

        from ...device.deep_navigator import find_task_id_for_package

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

    async def _attach_existing_task(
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
        refused: Exception | None = None
        try:
            # Freeform at its box in the SAME transaction as the move: moved as fullscreen (the old mode=1), the task was
            # visible fullscreen on this freeform display for a moment, and HyperOS writes exactly that into the app's
            # remembered launch mode — every later start of the app then came up fullscreen (see `_start_freeform`).
            # Its density rides along: written after the move, the app laid itself out twice, and a chat scrolled back
            # lost its place in the passing layout (Claude, 2026-12-24).
            await move_task_to_display(
                self._adb, task_id, self._display_id, serial=serial, mode=5, bounds=android_target,
                density=android_density(density, freeform_scale),
            )
            wlog.info("🏠 [ECO WORKSPACE:MOVE_STACK_OK] task=%s display=%s üzerine taşındı", task_id, self._display_id)
        except Exception as exc:
            refused = exc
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
        if refused is not None:
            await self._require_on_display(serial, package, refused)

        ws_url, stream_w, stream_h, effective_bounds = await self._finalize_task_registration(
            window_id, package, task_id, target_bounds, serial, wlog, server,
            settle_log_tag="ACTUAL_BOUNDS", density=density, density_mode=density_mode,
        )
        wlog.info("🌱 [ECO WORKSPACE] %s dock ile katıldı (task=%s, bounds=%s, freeform_coerced=%s)", package, task_id, effective_bounds, component)
        return ws_url, stream_w, stream_h, effective_bounds

    async def _require_on_display(self, serial: str, package: str, refused: Exception) -> None:
        """The move was refused; the start that followed may still have brought the app over. When it did not, the caller must keep
        what it has: booked anyway, the Workspace showed an empty frame and the display the app was still on was taken down."""
        from ...device.deep_navigator import find_task_id_for_package

        if not await find_task_id_for_package(self._adb, package, display_id=self._display_id, serial=serial):
            raise RuntimeError(f"{package} çalışma alanına taşınamadı: {refused}") from refused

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
        from ...device.deep_navigator import find_task_id_for_package

        if str(task.task_id).isdigit():
            with contextlib.suppress(Exception):
                await self._adb.shell(f"am stack remove {task.task_id}", serial=serial, timeout_s=2.0)
        with contextlib.suppress(Exception):
            if self._display_id and not holds_the_line(task.package) and await find_task_id_for_package(
                self._adb, task.package, display_id=self._display_id, serial=serial,
            ):
                await self._adb.shell(f"am force-stop {shlex.quote(task.package)}", serial=serial, timeout_s=2.0)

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
        if task_id:
            result = await self.attach_existing_task(parked.package, window_id, task_id, bounds=slot, density=target)
        else:
            result = await self.open_in_workspace(parked.package, window_id, bounds=slot, density=target)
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
