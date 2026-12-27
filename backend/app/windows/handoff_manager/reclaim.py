"""HandoffManager, phone -> PC: reclaim in steps, playback continuity and the re-inflate safety net."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from typing import TYPE_CHECKING, Any

from ..mirror_packages import holds_the_line
from ...device import android_shell
from ...events import spawn_background
from ...logging_config import window_logger
from ...telemetry import markers as load_markers
from ..cdp_refresh import (
    stop_browser_auto_attach_watcher,
    window_place,
)

if TYPE_CHECKING:
    from ..window_manager import WindowSession

from . import deps
from .common import Geometry, log


class ReclaimMixin:
    async def _land_on_vd(self, session: WindowSession, serial: str, task_id: str | int | None, wlog: logging.Logger) -> None:
        """The window's app is on its VD again: fullscreen there (task_windowing.land_fullscreen). Workspace members are
        freeform by design and never come through here."""
        if session.state.workspace_id is not None:
            return
        disp_id = self._resolve_display_id(session)
        if not disp_id:
            return
        await deps.land_fullscreen(
            self._adb, serial, session.state.package, disp_id, task_id=task_id, daemon=self._daemon_client_getter(), wlog=wlog,
        )

    async def _back_on_vd(self, session: WindowSession, serial: str, task_id: str | int | None) -> None:
        """Android brought the app back onto its virtual display (not our reclaim): the display returns to the window's
        geometry and the app lands fullscreen there — under the lifecycle lock, like every other display change."""
        async with self._locked():
            if self._sessions.get(session.state.window_id) is not session or getattr(session, "closing", False) is True:
                return
            if session.state.handoff_to_phone or session.state.window_id in self._active_transitions or self.is_package_held(session.state.package):
                return
            await self._restore_window_geometry(session, log)
            await self._land_on_vd(session, serial, task_id, log)

    async def reclaim(self, window_id: str, requested: Geometry | None = None) -> bool:
        """
        Telefon ➔ PC Reclaim: sanal ekran pencerenin yoğunluğunda (değişmedi — handoff ona dokunmaz); görev oraya
        TEK adımda taşınır, uygulama boyut + yoğunluk değişimini tek bir yeniden kurmayla karşılar. Kendini yeniden
        kurmadıysa density_reconciler bir kez, doğrulanmış olarak yeniler.

        Eskiden sanal ekran önce telefonun DPI'ına çekilip görev taşınıyor, sonra hedefe indiriliyordu: taşıma
        uygulamayı 520'de yeniden kurduruyor, ardından gelen 520→hedef değişimini uygulama yeniden kurulmadan yaşıyordu
        ("telefondan geri alınca DPI büyük geliyor, tek seferde düzelmiyor").

        Sunucu durmuş/donmuşsa (session.state.frozen): sadece unfreeze ile taze bir oturum başlatılır.

        'app_handoff_resolved' yayınlayarak arayüzdeki bilgilendirme kartını kaldırır.
        """
        serial = self._serial_getter()
        session = self._sessions.get(window_id)
        if not session or not serial or getattr(session, "closing", False) is True:
            return False

        if window_id in self._active_transitions:
            log.warning("⏳ [RECLAIM] window_id=%s için geçiş zaten devam ediyor (race-condition engellendi)", window_id)
            return False

        pkg = session.state.package
        self.hold(f"pkg_{pkg}", lease_s=5.0)
        self._active_transitions.add(window_id)
        try:
            disp_id = self._resolve_display_id(session)
            wlog = window_logger(__name__, window_id)
            wlog.info("📲 [RECLAIM WINDOW] %s PC penceresine geri alınıyor (disp_id=%s)...", pkg, disp_id)

            started = time.monotonic()
            playing, paused_page = await self._capture_continuity(pkg)
            from app.device.deep_navigator import find_task_id_for_package
            task_id = await find_task_id_for_package(self._adb, pkg, display_id="0", serial=serial)
            task_source = "display0"
            if not task_id:
                task_id = await find_task_id_for_package(self._adb, pkg, serial=serial)
                task_source = "genel" if task_id else "yok"
            wlog.info(
                "🔎 [RECLAIM: ADAY] %s task_id=%s (kaynak=%s) frozen=%s sunucu_canlı=%s disp_id=%s handoff_to_phone=%s",
                pkg, task_id, task_source, session.state.frozen, session.server.is_alive, disp_id,
                session.state.handoff_to_phone,
            )

            # Sonuç: "moved" = telefondaki CANLI görev sanal ekrana getirildi (kaldığı yerden devam);
            # "relaunched" = görev yoktu / taşınamadı (kullanıcı Son Kullanılanlar'dan silmiş olabilir) →
            # uygulama sanal ekranda SIFIRDAN başlatıldı (onDestroy kullanıcı eliyle yapıldı, bu doğal).
            outcome = "relaunched"
            if session.state.frozen or not session.server.is_alive or not disp_id:
                await self._reclaim_by_unfreeze(session, window_id, pkg, serial, wlog)
            else:
                outcome = await self._reclaim_onto_display(session, window_id, pkg, serial, disp_id, task_id, requested, wlog)

            session.state.handoff_to_phone = False
            load_markers.record("reclaim", package=pkg, detail=outcome)
            await self._events.emit("app_handoff_resolved", window_id=window_id, package=pkg)
            await self._events.emit("app_reclaim_result", window_id=window_id, package=pkg, outcome=outcome)
            wlog.info("✅ [RECLAIM: TAMAM] %s -> %s (süre=%dms)", pkg, outcome, (time.monotonic() - started) * 1000)
            self._resume_continuity(playing, paused_page, disp_id)
            return True
        finally:
            self._active_transitions.discard(window_id)

    async def _reclaim_by_unfreeze(
        self, session: WindowSession, window_id: str, pkg: str, serial: str, wlog: logging.LoggerAdapter,
    ) -> None:
        """The window has no live display (frozen, or its server is gone): a fresh one is built and the app comes back onto it."""
        wlog.info("❄️ [RECLAIM: UNFREEZE] Sunucu durmuş veya donmuş, yeniden başlatılıyor...")
        # Telefona verilmiş bir uygulama telefonun yoğunluğunda yaşıyor; yeni sanal ekrana START_APP ile geri
        # taşınınca pencerenin yoğunluğuna geçer (density_reconciler.py).
        density_before, changed_at = None, None
        # No live display to resize: the window's own size/density go back into the session, so the display the unfreeze
        # builds is the window's — not the phone-shaped one a pre-landing left in it.
        self._adopt_window_geometry(session)
        if session.state.handoff_to_phone:
            phys_dpi = await android_shell.phone_density(self._adb, serial)
            density_before, changed_at = await self._density_bracket_open(
                pkg, phys_dpi, session.dpi or self._settings.VIRTUAL_DISPLAY_DPI,
            )
        was_on_phone, session.state.handoff_to_phone = session.state.handoff_to_phone, False   # the unfreeze may take the app now
        try:
            await self._unfreeze_locked(window_id)
        except BaseException:
            session.state.handoff_to_phone = was_on_phone
            raise
        await self._land_on_vd(session, serial, None, wlog)
        if density_before is not None:
            self._density.schedule_settle(
                window_id, pkg, density_before,
                display=lambda: self._resolve_display_id(session) or session.state.display_id or None,
                reason="reclaim_unfreeze", quiet_s=0.3, changed_at=changed_at,
            )

    async def _reclaim_onto_display(
        self, session: WindowSession, window_id: str, pkg: str, serial: str, disp_id: str, task_id: str | int | None,
        requested: Geometry | None, wlog: logging.LoggerAdapter,
    ) -> str:
        """The window's display is alive: it gets the window's geometry back, the task is moved onto it and the app is brought to
        the front. Returns the outcome: "moved" or "relaunched"."""
        phys_dpi = await android_shell.phone_density(self._adb, serial)
        is_workspace = session.state.workspace_id is not None

        # Sanal ekran pencerenin geometrisinde (boyut + yoğunluk) olmalı: ön-iniş yapılmış bir aktarımdan sonra
        # telefonunkindedir. Boş olduğundan geri yazım hiçbir uygulamayı etkilemez; sonra taşıma, değişimin TAMAMINI
        # tek adımda taşır. Yapılmadıysa ekran zaten pencerenin değerindedir (yapılandırma değişikliği doğurmaz).
        restored = await self._restore_window_geometry(session, wlog, requested=requested)
        target_dpi = session.dpi or self._settings.VIRTUAL_DISPLAY_DPI
        if not restored:
            await self._set_density(disp_id, target_dpi, serial)

        density_before, changed_at = (None, None) if is_workspace else await self._density_bracket_open(
            pkg, phys_dpi, target_dpi,
        )

        # Geçiş öncesi runtime profili ve tarayıcı scroll çıpası (0,0) tespiti
        saved_scroll = None
        runtime_profile = await deps.inspect_app_runtime(self._adb, serial, pkg)
        if runtime_profile.is_browser_cdp and runtime_profile.cdp_socket:
            # The site the window's size needs (its watcher's mode): the page starts the baseline of the site measurement here,
            # still under the phone's identity (see capture_browser_scroll_state).
            window_mode, _ = window_place(session.target_display_w, session.target_display_h, target_dpi)
            saved_scroll = await deps.capture_browser_scroll_state(
                self._adb, serial, runtime_profile.cdp_socket, baseline_for=window_mode == "mobile",
            )

        outcome = await self._reclaim_move_task(session, pkg, serial, disp_id, task_id, wlog)

        # Ekrandaki aktiviteyi ön plana çıkar ve canlandır (reorder_only: aktivite yığınını ve scroll durumunu sıfırlamaz)
        wlog.info("✨ [RECLAIM: SANAL EKRANDA ÖNE ÇIKARMA] %s Display %s üzerinde öne çıkarılıyor", pkg, disp_id)
        # Görev kimliğiyle (intent YOK, telefona aktarmadaki gibi): `am start -n …LauncherActivity` uygulamanın açılış
        # etkinliğine yeni bir intent verir ve bazı uygulamalar (Medium) bunu ana sayfaya yönlendirip açık makaleyi/durumu
        # kaybeder. Daemon görevi yükseltemezse (eski jar, görev yok) intent'li yola düşülür.
        with contextlib.suppress(Exception):
            await android_shell.bring_task_to_front(
                self._adb, serial, pkg, disp_id, task_id=task_id or None, daemon=self._daemon_client_getter(),
                reorder_only=bool(task_id),
            )

        # A start of its own can fail too (and its error is swallowed above): said to be done, it left a black window behind.
        # Behind an app lock the app is legitimately not there yet.
        if outcome == "relaunched" and not getattr(session, "applock", None) and not await self._arrived(pkg, disp_id, serial, wait_s=2.5):
            raise RuntimeError(f"{pkg} PC penceresinde açılamadı. Uygulamayı telefonda açıp yeniden dene.")

        # Telefon tarafındaki sekme izleyicisini durdur (telefon kipi biter)
        with contextlib.suppress(Exception):
            stop_browser_auto_attach_watcher(pkg)

        await self._reclaim_refresh_browser(session, pkg, serial, wlog, runtime_profile, saved_scroll)

        # Uygulama süreci telefonun yoğunluğunda yaşıyordu ve pencerenin yoğunluğuna geçti: kendini yeniden kurmadıysa
        # bir kez, doğrulanmış yenileme. Görev kimliği burada TAŞIMADAN ÖNCEKİ kimlik (bayat olabilir) — uzlaştırıcı
        # görevi hedef ekranda taze çözer. Arka planda: kilit altında saniyelerce beklenmez.
        if self._density is not None and density_before is not None:
            self._density.schedule_settle(
                window_id, pkg, density_before, display=lambda: self._resolve_display_id(session) or disp_id,
                reason="reclaim", quiet_s=0.3, changed_at=changed_at,
            )
        return outcome

    async def _arrived(self, pkg: str, disp_id: str, serial: str, *, wait_s: float) -> bool:
        """Has the app a task on this display? Asked again for `wait_s`: Android books a move or a start a moment later. A phone
        that cannot be asked is not a no."""
        from app.device.deep_navigator import find_task_id_for_package

        deadline = time.monotonic() + wait_s
        while True:
            try:
                if await find_task_id_for_package(self._adb, pkg, display_id=str(disp_id), serial=serial):
                    return True
            except Exception:  # noqa: BLE001
                return True
            if time.monotonic() >= deadline:
                return False
            await asyncio.sleep(0.2)

    async def _reclaim_move_task(
        self, session: WindowSession, pkg: str, serial: str, disp_id: str, task_id: str | int | None, wlog: logging.LoggerAdapter,
    ) -> str:
        """The phone's live task onto the window's display, landed fullscreen. "moved", or "relaunched" when there was none to move."""
        outcome = "relaunched"
        if task_id:
            wlog.info("🚚 [RECLAIM: GÖREV TAŞIMA] Task %s Display 0'dan Display %s'ye taşınıyor", task_id, disp_id)
            # Merdiven: taşıma başarısız olabilir (Son Kullanılanlar'dan silinen görevin bayat kaydı, id değişmiş
            # olabilir). İstisna YUKARI ÇIKMAZ — aksi halde "yeniden başlat" dalı hiç çalışmaz, `handoff_to_phone`
            # True kalır ve kullanıcı "geri al" dediğinde hiçbir şey olmazdı.
            try:
                await deps.move_task_to_display(
                    self._adb, task_id, disp_id, serial=serial, timeout_s=2.0, daemon=self._daemon_client_getter(),
                    mode=1, clear_bounds=True,
                )
                if not await self._arrived(pkg, disp_id, serial, wait_s=0.6):
                    raise RuntimeError("görev pencerenin ekranında görünmüyor")
                outcome = "moved"
                # The task kept the mode it requested on the phone: a freeform handoff ("serbest pencere") must come
                # back FULLSCREEN into the VD window, not as a small frame inside the stream.
                await self._land_on_vd(session, serial, task_id, wlog)
            except Exception as exc:
                wlog.warning(
                    "⚠️ [RECLAIM: TAŞIMA BAŞARISIZ] task=%s taşınamadı (%s) — görev yok edilmiş/bayat; "
                    "%s sanal ekranda SIFIRDAN başlatılacak", task_id, exc, pkg,
                )
        else:
            wlog.info("🆕 [RECLAIM: GÖREV YOK] %s için canlı görev bulunamadı (Son Kullanılanlar'dan silinmiş) — sıfırdan başlatılacak", pkg)
        return outcome

    async def _reclaim_refresh_browser(
        self, session: WindowSession, pkg: str, serial: str, wlog: logging.LoggerAdapter, runtime_profile: Any,
        saved_scroll: dict[str, Any] | None,
    ) -> None:
        """A browser back in its window: its tab watcher is the window's again and the page in front is put back where it was."""
        # Tarayıcı layout'u ve (0,0) çıpasını PC penceresinde canlı olarak tazele
        if runtime_profile.is_browser_cdp and runtime_profile.cdp_socket:
            # Pencere kipi: telefonda MOBİL siteyle yüklenmiş sekmeler pencerede MASAÜSTÜ siteye geçer (video ve kaydırma korunur),
            # sonradan açılanlar da masaüstü kimliğiyle başlar; pencere yaşadıkça kalır (cdp_refresh.BrowserTabAutoAttachWatcher).
            desktop_watcher = None
            with contextlib.suppress(Exception):
                window_dpi = session.dpi or self._settings.VIRTUAL_DISPLAY_DPI
                desktop_watcher = deps.start_window_watcher(
                    self._adb, serial, runtime_profile.cdp_socket, pkg,
                    session.target_display_w, session.target_display_h, window_dpi, resume=saved_scroll,
                )
                if await desktop_watcher.wait_ready():
                    await desktop_watcher.wait_settled()
            if desktop_watcher is not None and desktop_watcher.reloaded_front:
                cdp_ok = False       # reloaded as the window's site: its own restore puts it back (one writer per document)
                wlog.info("⏭️ [RECLAIM: DÜRTME ATLANDI] %s ön sekmesi pencerenin sitesiyle yeniden yüklendi — kaldığı yer kendi "
                          "geri koymasıyla dönüyor", pkg)
            else:
                cdp_ok = await deps.refresh_browser_layout_inplace(
                    self._adb, serial, runtime_profile.cdp_socket, saved_scroll=saved_scroll,
                )
            if cdp_ok:
                wlog.info("✨ [RECLAIM: CANLI DÜRTME] %s web sitesi layout'u ve (0,0) çıpası CDP ile tazelendi", pkg)

    async def _capture_continuity(self, pkg: str) -> tuple[Any, Any]:
        """(playing snapshot, paused page) before a user's move. A PAUSED watch page is lost by the move like a playing one (device
        test 2026-10-27: a paused YouTube video handed to the phone fell to the home feed, the video shrunk into a black mini player),
        so its page is kept too — only when nothing plays (a playing one is `capture`'s, and restore reopens its page itself)."""
        playing = await self._playback.capture(pkg)
        return playing, (await self._playback.capture_page(pkg) if playing is None else None)

    def _resume_continuity(self, playing, paused_page, display_id=None) -> None:
        """After the move: the playing video goes on (restore), the paused page is reopened paused at its second if it was lost."""
        self._resume_playback(playing, display_id)
        if paused_page is not None:
            spawn_background(self._playback.repair_page(paused_page, display_id), f"repair-page-{paused_page.package}")

    def _resume_playback(self, snapshot, display_id=None) -> None:
        """The move is done: a video that was playing and is now stopped by the activity rebuild goes on from where it stopped.
        In the background — the caller's HTTP reply and the lifecycle lock are not held up by it."""
        if snapshot is not None:
            spawn_background(self._playback.restore(snapshot, display_id), f"resume-playback-{snapshot.package}")

    async def _reinflate(self, pkg: str, task_id: str | int) -> bool:
        """Rebuilds the app's view tree on the phone display: a state-preserving PROCESS restart (daemon) — except for an app
        that holds a media session (playing or paused), whose process must not die (the music or video would go with it,
        density_reconciler "Media is never cut"): that one is left as it is. True: the app was rebuilt."""
        if holds_the_line(pkg):
            return False
        if self._density is not None and await self._density.holds_media(pkg):
            log.info("🎵 [HANDOFF: REINFLATE] %s medya oturumu var — süreç yeniden başlatılmadı", pkg)
            return False
        daemon = self._daemon_client_getter() if callable(self._daemon_client_getter) else None
        if daemon and hasattr(daemon, "restart_task_activity"):
            before = await self._density.snapshot(pkg) if self._density is not None else None
            restarted = bool(await daemon.restart_task_activity(task_id))
            if restarted and before is not None:
                await self._ensure_relaunched(pkg, task_id, before, daemon)
            return restarted
        return False

    # How long a killed app gets to come back by itself before the task is relaunched by hand.
    _REBIRTH_WAIT_S = 3.0
    _REBIRTH_POLL_S = 0.3

    async def _ensure_relaunched(self, pkg: str, task_id: str | int, before: Any, daemon: Any) -> None:
        """`restart_task_activity` kills the app's process and only relaunches its activity when the task is VISIBLE at that
        moment. Right after a Home -> app transition (the HyperOS gesture unlock, or Android's own move of the task onto the
        phone) it is not yet: the process is killed and nothing relaunches it — the task stays on the phone screen with no
        process (`app=null`, visibleRequested=false) and the user sees a BLACK screen (field report 2026-10-17: YouTube tapped on
        the phone while open in a DeX window). So the rebirth is checked, and a task that did not come back is started again
        on the phone's screen. Never raises."""
        serial = self._serial_getter()
        if not serial:
            return
        try:
            loop = asyncio.get_running_loop()
            deadline = loop.time() + self._REBIRTH_WAIT_S
            while True:
                now = await self._density.snapshot(pkg)
                if now.identity is not None and now.identity != before.identity:
                    return                                   # a new process: it relaunched itself
                if loop.time() >= deadline:
                    break
                await asyncio.sleep(self._REBIRTH_POLL_S)
            if before.identity is not None and now.identity == before.identity:
                return                                       # the same process is still there: nothing was killed
            component = await self._task_top_component(task_id)
            log.warning("⚠️ [HANDOFF: REINFLATE] %s süreci öldürüldü ama geri gelmedi (siyah ekran riski) — telefonda yeniden başlatılıyor", pkg)
            await android_shell.bring_to_front(self._adb, serial, pkg, "0", reorder_only=False, component=component)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 — a handoff must not fail over its safety net
            log.warning("[HANDOFF: REINFLATE] %s yeniden başlatılamadı: %s", pkg, exc)
