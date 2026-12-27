"""WindowManager, closing a window: the two-phase close, teardown, orphaned servers."""
from __future__ import annotations

import asyncio
import contextlib
import time

from ...device import android_shell
from ...events import cancel_and_wait, spawn_background
from ...logging_config import window_logger
from ...storage import settings_db
from ...telemetry import markers as load_markers
from ..density_reconciler import Snapshot
from ..display_ids import known_display_id
from ..eco_workspace import ANCHOR_MARKER
from ..cdp_refresh import (
    land_window_watcher_on_phone,
    release_all_browser_watchers,
    stop_browser_auto_attach_watcher,
)
from ..mirror_packages import is_internal_package, is_mirror_package
from ..scrcpy_launcher import live_servers, reap_stale_forwards
from .common import log
from .session import WindowSession


class CloseMixin:
    # ------------------------------------------------------------------ close

    # How long a close request waits for the teardown before answering anyway (it carries on in the background).
    CLOSE_WAIT_S = 4.0
    # One teardown step that talks to the phone (stopping the scrcpy server): past this it is abandoned — the orphan reaper
    # collects what it left — so a wedged adb can never hold the device lock for ever.
    TEARDOWN_STEP_TIMEOUT_S = 10.0
    # One window's in-place rebuild after a link drop.
    HEAL_WINDOW_TIMEOUT_S = 20.0   # a rebuild takes 1-2 s; 60 kept the windows dead for a minute when the link flapped

    async def close_window(self, window_id: str) -> None:
        """The user closed the window. Two phases, because the device lock can be held for a long time by someone else (a
        link-recovery rebuild, a resize whose adb calls hang) exactly when the link is in trouble:

          1. NOW, without the lock: the window is marked ``closing`` — gone from the window list (a page reload cannot
             bring it back), never reused by an open, never healed — and whatever is rebuilding it is aborted;
          2. the teardown (stop the server, free the display) runs as a background task under the lock; this call waits
             for it at most CLOSE_WAIT_S and then answers: the user's decision is already effective.

        Idempotent; never raises for a window that is already gone."""
        session = self._sessions.get(window_id)
        if session is None:
            return
        session.closing = True
        self._abort_inflight_work(session)
        task = self._closers.get(window_id)
        if task is None:
            # Referenced by `_closers` until it finishes (asyncio holds tasks weakly); `_teardown` never raises.
            task = self._closers[window_id] = asyncio.get_running_loop().create_task(
                self._teardown(window_id), name=f"close-{window_id}",
            )
        await asyncio.wait({task}, timeout=self.CLOSE_WAIT_S)

    async def _teardown(self, window_id: str) -> None:
        try:
            async with self._lock:
                await self._close_window_locked(window_id)
        except Exception:
            window_logger(__name__, window_id).exception("[WindowManager:CLOSE] kapatma tamamlanamadı — oturum kayıttan düşürüldü")
            self._sessions.pop(window_id, None)
        finally:
            self._closers.pop(window_id, None)

    def _abort_inflight_work(self, session: WindowSession) -> None:
        """Lock-free: stop what would rebuild or re-launch a window that is being closed."""
        self._cancel_lifecycle_tasks(session)
        self._density.cancel(session.state.window_id)
        task = session.heal_task
        if task is not None and not task.done():
            task.cancel()

    async def _reap_closing_locked(self) -> None:
        """Under the lock: tear down every window the user closed whose teardown has not got the lock yet."""
        for window_id, session in list(self._sessions.items()):
            if session.closing:
                await self._close_window_locked(window_id)

    async def _close_window_locked(self, window_id: str) -> None:
        """Order matters: signal WS clients first, then tear down resources."""
        session = self._sessions.get(window_id)
        if session is None:
            return

        # Başıboş kalan AppLock/yaşam döngüsü görevlerini pencere kapanırken İPTAL et.
        self._cancel_lifecycle_tasks(session)
        self._density.cancel(window_id)  # bekleyen yoğunluk uzlaştırması: pencere yok, süreç yenilenmez
        # A request still waiting at the gate takes the lock after this and finds no session (404) — correct.
        self._resize_gates.pop(window_id, None)
        self._resize_gates.pop(f"task:{window_id}", None)

        if session.state.workspace_id != ANCHOR_MARKER:
            load_markers.record("window_close", package=session.state.package)

        if session.state.workspace_id == ANCHOR_MARKER:
            # EcoWorkspaceManager's own internal video-pump/WS-routing
            # session — never torn down directly here. Because it's
            # inserted into `_sessions` BEFORE any real Eco member (see
            # eco_workspace.py._ensure_shared_display), close_all()'s
            # snapshot-iteration would otherwise reach it first and stop the
            # shared server out from under still-live members. Just drop the
            # bookkeeping entry; EcoWorkspaceManager cleans up the real
            # server/pump itself once its LAST real member is removed (via
            # the "eco" branch below, later in this same sweep).
            self._sessions.pop(window_id, None)
            return

        if session.state.workspace_id == "eco":
            # Eco Workspace üyesi: server PAYLAŞIMLI, bu session'ın KENDİ
            # pump_task'ı hiç yoktur (video pump'ı EcoWorkspaceManager'ın
            # kendi dahili "anchor" session'ına bağlı, bkz. eco_workspace.py)
            # — burada cancel edilecek/broadcaster'dan düşürülecek bir şey
            # yok. EcoWorkspaceManager, son üye kalıp kalmadığına göre
            # paylaşımlı VD'yi (ve anchor'ın pump'ını) imha edip
            # etmeyeceğine kendi karar verir.
            await self._close_eco_member(window_id, session)
            return

        self._sessions.pop(window_id, None)
        # (The browser's tab watcher is keyed by package and belongs to the BROWSER on the phone, not to the window: it outlives
        # this close and ends when the browser gets a window again.)
        window_logger(__name__, window_id).info("🚪 [WindowManager:CLOSE ❌] Window %s (%s) kapatılıyor", window_id, session.state.package)
        self._broadcasters.remove(window_id)  # WS endpoints observe and close
        await cancel_and_wait(session.pump_task)
        # Reverse Stealth DPI: Before destroying the virtual display,
        # equalize its density to phone physical DPI.
        # Dipnot: Çarpıya (X) basıldığında Stealth DPI eşitlemesi yapılır; bu sayede kullanıcı telefona geçtiğinde veya son uygulamalardan (Recents) girdiğinde DPI şoku ve reflow yaşanmadan sorunsuz bir deneyim sağlanır. Ancak Display 0'a taşıma (display move) yapılmaz; Display 0'a taşıma yalnızca kullanıcı 'Telefona Geç' (Handoff) yaptığında çalışır.
        keep = await self._keeps_app(session)
        park_bracket: tuple[Snapshot | None, float | None] = (None, None)
        phone_dpr: float | None = None
        if self._adb and self._serial:
            with contextlib.suppress(Exception):
                disp_id = known_display_id(session)
                pkg = session.state.package
                if disp_id and not is_internal_package(pkg):
                    phys_dpi = await android_shell.phone_density(self._adb, self._serial)
                    if phys_dpi:  # unread → the display closes as it is; a guessed density would be worse
                        phone_dpr = phys_dpi / 160
                        if keep and self._closable_task_is_live(session):
                            park_bracket = await self._park_bracket(pkg, session.dpi or self._settings.VIRTUAL_DISPLAY_DPI, phys_dpi)
                        await android_shell.set_display_density(
                            self._adb, self._serial, disp_id, phys_dpi, daemon=self._daemon_client, timeout_s=1.5,
                        )
                        await asyncio.sleep(0.2)

        # The app outlives its display: its task goes to the phone's background instead of dying with the display
        # (ProjectSettings.window_close_action); the server below then stops with nothing left on the display to destroy.
        kept = False
        if self._serial and self._adb and keep and self._closable_task_is_live(session):
            kept = await self._keep_app_on_phone(session, park_bracket)
            if kept and phone_dpr:
                # A browser parked on the phone leaves the window's tab identity for the phone's, here and now: the window watcher must
                # not stand on over tabs that live on the phone (and, if the link goes next, leave a desktop-sized page behind).
                # In the background — the close itself does not wait for a reload; a disconnect waits for it (settle_browser_landings).
                spawn_background(
                    land_window_watcher_on_phone(pkg, phone_dpr), name=f"browser-landing-{window_id}",
                    owner=self._browser_landings,
                )

        if not keep and not session.state.handoff_to_phone:
            await self._end_app(session)
        # Stop the session cleanly (the task, if kept, is on Display 0 already: evacuate=None)
        try:
            await asyncio.wait_for(session.server.stop(evacuate=None), self.TEARDOWN_STEP_TIMEOUT_S)
        except TimeoutError:
            window_logger(__name__, window_id).warning(
                "[WindowManager:CLOSE] sunucu %.0f sn içinde durmadı (adb takılı?) — bırakıldı; öksüz süpürücü toplayacak",
                self.TEARDOWN_STEP_TIMEOUT_S,
            )
        window_logger(__name__, window_id).info("🚪 [WindowManager:CLOSED ✅] Pencere tamamen kapatıldı (%s)", session.state.package)
        # The display is gone (and, unless kept, the app's task) but the app's PROCESS can linger cached,
        # born under this window's density. Whatever opens the app next — the phone's launcher, Recents, another
        # window — would inherit that stale process (phone showing a 200 dpi UI: the "close it in Recents and reopen
        # it" ritual). `am kill` only ever removes processes that are safe to kill; skipped when any task remains.
        pkg = session.state.package
        # The window of an app that stands on the PHONE (handoff) closes with nothing to take down there: the browser's phone-mode tab
        # watcher keeps the tabs at the phone's scale and site, or the page falls back to the half-desktop layout it had in the window.
        if not kept and not session.state.handoff_to_phone:
            stop_browser_auto_attach_watcher(pkg)   # a browser that goes with its window: its window-mode tab watcher ends too
        if not kept and not (is_internal_package(pkg) or is_mirror_package(pkg)) and self._serial:
            spawn_background(self._discard_cached_process_later(pkg), name=f"density-discard-{window_id}")
        # Note: Do NOT execute 'wm density reset' on Display 0.
        # Virtual displays are destroyed via their own display id, leaving the physical phone's DPI 100% untouched.
        # Note: Master session audio is device-wide and persists even when all windows are closed; per-app audio
        # hands this app's sound back to the phone on its own (the session table drop above triggers it).

    CLOSE_EACH_S = 1.0

    def close_all_patience(self, base_s: float) -> float:
        """How long `close_all` may take: they close one after the other, so the time goes with their number. A fixed limit cut the
        last ones off before their apps were back on the phone."""
        return base_s + self.CLOSE_EACH_S * len(self._sessions)

    async def close_all(self) -> None:
        await self._presence.shutdown()
        await self._linked_apps.shutdown()
        async with self._lock:
            for window_id in list(self._sessions):
                await self._close_window_locked(window_id)
            # The session ends: a browser just parked on the phone finishes landing on the phone's tab identity, then every tab
            # watcher detaches cleanly — all BEFORE the caller drops the adb link (the user's "disconnect" does it next).
            if self._browser_landings:
                await asyncio.wait(set(self._browser_landings), timeout=8.0)
            await release_all_browser_watchers()
            await cancel_and_wait(self._handoff_monitor_task)
            self._handoff_monitor_task = None
            await cancel_and_wait(self._orphan_reaper_task)
            self._orphan_reaper_task = None
            await self._density.shutdown()
            await self._transition_gate.restore_now()   # the phone's animation setting must not outlive us at 0
            self._handoff.release("link_drop")  # must not outlive the windows it was for

    # ------------------------------------------------------------------ orphan server reaper

    ORPHAN_MIN_AGE_S = 20.0
    # How long a link drop holds handoff detection if its heal never lifts the hold (see _link_dropped).
    LINK_DROP_HOLD_S = 60.0
    ORPHAN_SWEEP_INTERVAL_S = 30.0
    # The sweep itself only looks at this process's own list (free). The adb side (`adb forward --list`, one process) runs
    # at start, after a sweep that found an orphan, and as a slow safety net — a server that ends normally removes its own
    # forward, so asking every 30 s found nothing (field log: 460 asks).
    STALE_FORWARD_EVERY_SWEEPS = 20

    def _owned_servers(self) -> set[int]:
        owned = {id(s.server) for s in self._sessions.values()}
        if self._eco_workspace.server is not None:
            owned.add(id(self._eco_workspace.server))
        audio_server = self._session_audio.active_server
        if audio_server is not None:
            owned.add(id(audio_server))
        return owned

    async def reap_orphan_servers(self, min_age_s: float | None = None) -> list[str]:
        """Hiçbir oturumun, Workspace'in ya da oturum sesinin sahiplenmediği CANLI scrcpy
        sunucularını durdurur (telefonda sahipsiz kalıp bir sanal ekran + donanım encoder'ı
        tutuyorlardı; cihazda canlı olarak görüldü: arayüzde hiç pencere yokken 6+ dk yaşayan,
        backend'e bağlı bir sunucu). Pencere yaşam döngüsü kilidi altında çalışır — devam eden
        bir open/dock/popout/migrate sırasında yeni doğmuş bir sunucuyu yanlışlıkla öldürmez;
        yine de `min_age_s`'den genç sunucular dokunulmaz. Döner: durdurulan scid'ler."""
        min_age = self.ORPHAN_MIN_AGE_S if min_age_s is None else min_age_s
        reaped: list[str] = []
        async with self._lock:
            owned = self._owned_servers()
            now = time.monotonic()
            for srv in live_servers():
                if id(srv) in owned:
                    continue
                age = now - (srv.spawned_at or now)  # bilinmiyorsa 'genç' say: dokunma
                if age < min_age:
                    continue
                log.warning(
                    "🧹 [OrphanReaper] sahipsiz scrcpy sunucusu durduruluyor: scid=%s display=%s yaş=%.0fs yaratan=%s",
                    srv.scid, srv.display_id, age, srv.created_by,
                )
                with contextlib.suppress(Exception):
                    await srv.stop()
                reaped.append(srv.scid)
        return reaped

    async def _run_orphan_reaper(self) -> None:
        # Once at once: a backend that was killed left its servers' adb forwards on this PC (scrcpy_launcher.reap_stale_forwards).
        if self._serial:
            await reap_stale_forwards(self._adb, self._serial)
        sweeps = 0
        while True:
            try:
                await asyncio.sleep(self.ORPHAN_SWEEP_INTERVAL_S)
                sweeps += 1
                reaped = await self.reap_orphan_servers()
                if self._serial and (reaped or sweeps % self.STALE_FORWARD_EVERY_SWEEPS == 0):
                    await reap_stale_forwards(self._adb, self._serial)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                log.debug("orphan reaper error: %s", exc)

    async def _end_app(self, session: WindowSession) -> None:
        """The user's X means "close the app" (window_close_action): its task is removed here, because the display no longer takes
        it along (scrcpy_launcher: vd_destroy_content=false). A task its dead display left on the phone counts too. Never raises."""
        pkg = session.state.package
        if is_internal_package(pkg) or is_mirror_package(pkg) or not (self._adb and self._serial):
            return
        from ...device.deep_navigator import find_task_id_for_package

        with contextlib.suppress(Exception):
            display = known_display_id(session) if session.server.is_alive else None
            task_id = await find_task_id_for_package(self._adb, pkg, display_id=display, serial=self._serial)
            if task_id and str(task_id).isdigit():
                await self._adb.shell(f"am stack remove {task_id}", serial=self._serial, timeout_s=2.0)

    async def _discard_cached_process_later(self, package: str) -> None:
        await asyncio.sleep(1.2)  # let the display teardown finish and the task list settle
        await self._density.discard_stale_cached_process(package)

    @staticmethod
    async def _keeps_app(session: WindowSession) -> bool:
        """Does this teardown leave the app running on the phone? The user's X (`closing`) does what their setting says;
        every other teardown (disconnect, exit) always keeps it — nobody asked for the apps to close."""
        if not session.closing:
            return True
        try:
            return (await settings_db.get_project_settings()).window_close_action == "keep"
        except Exception:  # noqa: BLE001 — unreadable settings: never destroy an app on a guess
            return True

    async def _park_bracket(self, package: str, from_dpi: int, phone_dpi: int) -> tuple[Snapshot | None, float | None]:
        """Process snapshot + clock mark taken BEFORE an app is parked on the phone, so that opening it there can tell
        whether it kept the window's layout (parked_apps.py). (None, None): the density does not change."""
        if from_dpi == phone_dpi:
            return None, None
        return await self._density.snapshot(package), await self._density.mark()

    async def _close_eco_member(self, window_id: str, session: WindowSession) -> None:
        """X on a Workspace window: the same rule as a window of its own (`_keeps_app`). Only the display is shared."""
        pkg = session.state.package
        window_logger(__name__, window_id).info("🚪 [WindowManager:CLOSE ❌] Eco Workspace üyesi %s (%s) kapatılıyor", window_id, pkg)
        keep = await self._keeps_app(session)
        self._sessions.pop(window_id, None)
        kept = False
        live = self._closable_task_is_live(session)
        if keep and live and self._serial and self._adb:
            bracket: tuple[Snapshot | None, float | None] = (None, None)
            with contextlib.suppress(Exception):
                task = self._eco_workspace.get_task(window_id)
                phone_dpi = await android_shell.phone_density(self._adb, self._serial)
                if task is not None and phone_dpi:
                    bracket = await self._park_bracket(pkg, task.density or self._settings.ECO_WORKSPACE_DPI, phone_dpi)
            kept = await self._keep_app_on_phone(session, bracket)
        # Left alone: already on the phone, or meant to be kept and nothing here to move (a dead shared server). A refused
        # move of a live task falls back to closing it — it would stay on the shared display otherwise.
        on_phone = kept or session.state.handoff_to_phone or (keep and not live)
        await self._eco_workspace.remove_task(window_id, keep_app=on_phone)
        if not on_phone and self._serial and not is_internal_package(pkg):
            spawn_background(self._discard_cached_process_later(pkg), name=f"density-discard-{window_id}")

    @staticmethod
    def _cancel_lifecycle_tasks(session: WindowSession) -> None:
        """AppLock bekleyicisi + yaşam döngüsü koordinatörü görevlerini iptal eder (idempotent)."""
        current = asyncio.current_task()
        for task in (session.applock_task, session.lifecycle_task):
            if task is not None and task is not current and not task.done():
                task.cancel()
        session.applock_task = None
        session.lifecycle_task = None
