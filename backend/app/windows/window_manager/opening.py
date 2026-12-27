"""WindowManager, opening a window: reuse, encoder budget, density at birth, the server, the app lock."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import uuid
from typing import Literal

from ...device import android_shell
from ...device.device_manager import DeviceNotBoundError
from ...events import spawn_background
from ...logging_config import window_logger
from ...schemas import (
    ProjectSettings,
    WindowHandle,
    WindowState,
)
from ...storage import settings_db
from ...telemetry import markers as load_markers
from .. import resource_budget
from ..density_reconciler import Snapshot
from ..dpi_policy import negotiate_dpi
from ..cdp_refresh import stop_browser_auto_attach_watcher
from ..mirror_packages import is_mirror_package
from ..spawn_profile import bring_up_server, spawn_window_server
from ..session_reconfigure import resolution_aware_bitrate
from ..window_lifecycle_coordinator import (
    applock_alive_probe,
    applock_display_probe,
    coordinate_window_lifecycle,
    wait_for_app_lock_unlock,
)
from ..scrcpy_launcher import ScrcpyServer, serialize_start_app
from .common import log
from .session import (
    DEFAULT_DISPLAY_H, DEFAULT_DISPLAY_W, MIN_API_FOR_VIRTUAL_DISPLAY_LAUNCH,
    EncoderLimitError, UnsupportedDeviceError, WindowSession,
)


class OpenMixin:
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
                    if s.state.handoff_to_phone:
                        await self._reclaim_locked(s.state.window_id)   # frozen AND on the phone: the app comes along
                    else:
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

        def alive() -> WindowSession | None:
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

    APPLOCK_ON_PHONE_WAIT_S = 180.0            # typing a PIN takes longer than a fingerprint, and nothing else watches Display 0

    async def retry_app_lock(self, window_id: str, *, on_phone: bool = False) -> bool:
        """AppLockOverlay's "Tekrar Dene" button: re-runs the up-to-15s
        unlock-wait sequence (see window_lifecycle_coordinator.wait_for_app_lock_unlock)
        for a window still stuck behind an OEM lock screen, instead of
        forcing the user to close and cold-relaunch the whole app after a
        failed fingerprint/PIN attempt. ``on_phone``: the lock's page is shown on the phone's own screen instead (to type the PIN); the
        app is not stopped and comes to the window once it is unlocked.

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
                session=session,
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
                fresh=not on_phone,
                on_phone=on_phone,
                timeout_s=self.APPLOCK_ON_PHONE_WAIT_S if on_phone else 15.0,
            ),
            name=f"window-applock-retry-{window_id}",
        )
        return True
