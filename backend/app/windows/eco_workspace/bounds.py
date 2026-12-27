"""EcoWorkspaceManager, where a task really is: freeform scale, mini-window restore, reading back its box."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import re
from typing import TYPE_CHECKING, Any

from ...device import android_shell
from ...storage import settings_db
from ..task_windowing import task_block
from .. import surfaceflinger_probe

if TYPE_CHECKING:
    pass

from .common import log
from .geometry import (
    TaskBounds, UNSCALED_FROM, _SCALE_EPSILON, _same_box, android_to_visible_bounds, is_mini_scale, next_freeform_scale, parse_mini_task_info,
)


class BoundsMixin:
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
        await self._store_scale(scale)

    async def _store_scale(self, scale: float) -> None:
        profile = self._profile_getter()
        if profile is None:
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
        return visible is not None and all(abs(a - e) <= tolerance for a, e in zip(visible, expected, strict=False))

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

        # The third case: the resize is still being ANIMATED (SCALE_STILL_S). The frame in the UI took the animation's 1.00 for the task's
        # scale, stood 1/0.7 too big around the app, and the 1.00 was remembered as the device's (log 2026-12-24 00:09:55). On HyperOS
        # "no scaling" is therefore doubted even when 1.0 is what is stored: that is how a device looks after such a reading.
        shrinks = await android_shell.is_miui_or_hyperos(self._adb, serial)

        def doubtful(g: Any) -> bool:
            if not (g and g.render_bounds):
                return False
            if not g.scale_measured:
                return shrinks                                  # no scale in the transform: drawn 1:1 at this moment
            if is_mini_scale(g.scale_x, freeform_scale):
                return False
            return abs(g.scale_x - freeform_scale) > _SCALE_EPSILON or (shrinks and g.scale_x >= UNSCALED_FROM)

        loop = asyncio.get_running_loop()
        started = still_since = loop.time()
        still_at: float | None = None
        behind = 0
        geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task_id)
        while True:
            if doubtful(geom):
                now = loop.time()
                if still_at is None or abs(geom.scale_x - still_at) > _SCALE_EPSILON:
                    still_at, still_since = geom.scale_x, now
                elif now - still_since >= self.SCALE_STILL_S:
                    break
                if now - started > self.SCALE_WAIT_MAX_S:
                    if wm_bounds is None:
                        break
                    if wlog:
                        wlog.info("⏳ [OMNI-ADAPTER] task=%s ölçek durulmadı (%.2f): WM kutusu kullanılıyor: %s", task_id, geom.scale_x, wm_bounds)
                    return wm_bounds, (freeform_scale, freeform_scale)
            elif lagging(geom) and behind < self.SF_CATCHUP_TRIES:
                behind += 1
            else:
                break
            await asyncio.sleep(self.SF_CATCHUP_STEP_S)
            geom = await surfaceflinger_probe.probe_omni_geometry(self._adb, serial, task_id)
        if not doubtful(geom) and lagging(geom):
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
