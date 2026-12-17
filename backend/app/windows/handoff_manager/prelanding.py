"""HandoffManager, the pre-landing: the window's display takes the phone's size and density before the app moves, and gives them back."""
from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import TYPE_CHECKING, Any

from ...logging_config import window_logger
from ..cdp_refresh import (
    BrowserTabAutoAttachWatcher,
)
from ..display_ids import is_virtual_display_id
from ..mirror_packages import is_internal_package, is_launcher_package, is_mirror_package

if TYPE_CHECKING:
    from ..window_manager import WindowSession

from . import deps
from .common import _NOT_REBUILT, Geometry, Landing, _fits_display, log


class PrelandingMixin:

    # Ön-iniş bütçesi: nazik yeniden kurma (~2-4 sn) ya da doğrulanmış süreç yeniden başlatma (~6-8 sn) buraya sığar. Aşılırsa
    # taşıma yine yapılır ve taşıma-sonrası uzlaştırma (aşağıda) işi bitirir. Arayüz perdesinin süresi buna bağlıdır.
    _PRELANDING_BUDGET_S = 9.0
    _PRELANDING_VEIL_MARGIN_S = 4.0
    # Ekranın yeniden boyutlandırılması (sunucu onayı en çok FLEX_RESIZE_TIMEOUT_S) + uygulamanın yeni boyuta yerleşmesi.
    _SIZE_LANDING_BUDGET_S = 5.0
    _GEOMETRY_WAIT_S = 1.5
    _GEOMETRY_POLL_S = 0.12
    # A browser landed on the phone's exact geometry gets its phone identity BEFORE the move, behind the veil (`_site_before_move`). The
    # move waits this long at most for the tab in front to be the right site; past it the move goes on and the watcher finishes on the
    # phone (what every handoff did before). Measured cost of the work: decision 0.1-2.9 s + a reload to its document 0.5-1.5 s.
    _SITE_BEFORE_MOVE_BUDGET_S = 3.5

    @staticmethod
    def _landed_as_phone(session: "WindowSession", phone_size: tuple[int, int] | None, phys_dpi: int | None) -> bool:
        """The window's display has the phone's own size AND density right now (a pre-landing put it there): a page laid out on it is laid
        out exactly as it will be on the phone, so the phone's site can be given to it here."""
        return (bool(phone_size) and bool(phys_dpi)
                and (session.target_display_w, session.target_display_h) == tuple(phone_size) and session.dpi == phys_dpi)

    def _start_phone_watcher(self, serial: str, socket: str, pkg: str, phys_dpi: int | None,
                             saved_scroll: dict[str, Any] | None) -> BrowserTabAutoAttachWatcher | None:
        """The browser's tab watcher for the PHONE (its identity, its own scale; the window's watcher is replaced). Never raises."""
        try:
            return deps.start_browser_auto_attach_watcher(
                self._adb, serial, socket, pkg, phys_dpi / 160 if phys_dpi else None, resume=saved_scroll,
            )
        except Exception as exc:  # noqa: BLE001 — the in-place nudge after the move still runs
            log.warning("⚠️ [HANDOFF] %s sekme izleyicisi başlatılamadı: %s", pkg, exc)
            return None

    async def _site_before_move(self, watcher: BrowserTabAutoAttachWatcher, pkg: str) -> None:
        """Waits — bounded — until the tab in front is the phone's site: decided, and reloaded to its new document when it had to be. Its
        restore goes on by itself; the move that follows changes nothing the page could see (same size, same density). Never raises."""
        loop = asyncio.get_running_loop()
        started = loop.time()
        deadline = started + self._SITE_BEFORE_MOVE_BUDGET_S
        try:
            ready = await watcher.wait_ready(self._SITE_BEFORE_MOVE_BUDGET_S)
            settled = ready and await watcher.wait_settled(max(0.05, deadline - loop.time()))
        except Exception as exc:  # noqa: BLE001 — the move goes on; the watcher keeps working on the phone
            log.debug("[HANDOFF] taşıma öncesi site hazırlığı: %s", exc)
            return
        if not ready:
            log.warning("⚠️ [HANDOFF: SİTE TAŞIMADAN ÖNCE] %s: tarayıcının DevTools soketine bağlanılamadı (%d ms) — taşıma beklemeden "
                        "yapılıyor, izleyici arka planda yeniden deniyor", pkg, int((loop.time() - started) * 1000))
            return
        log.info(
            "🌐 [HANDOFF: SİTE TAŞIMADAN ÖNCE] %s: ön sekme %s %d ms'de (%s) — görev telefona doğru siteyle iner",
            pkg, "telefon kimliğinde hazır" if settled else "henüz hazır değil, telefonda bitirilecek",
            int((loop.time() - started) * 1000), "yeniden yüklendi" if watcher.reloaded_front else "yeniden yükleme gerekmedi",
        )

    @staticmethod
    def _window_geometry(session: "WindowSession") -> Geometry:
        """What the PC window needs of its display: the geometry from BEFORE a pre-landing when one is still in force."""
        current = Geometry(session.target_display_w, session.target_display_h, session.dpi)
        landing = session.landing
        # A display the user resized since is no longer the pre-landing's: what it has now is what the window asked for.
        return landing.window if landing is not None and current == landing.landed else current

    @staticmethod
    def _landing_size_needed(session: "WindowSession", phone_size: tuple[int, int] | None) -> bool:
        return phone_size is not None and (session.target_display_w, session.target_display_h) != tuple(phone_size)

    @staticmethod
    async def _prelanding_choice(own: str | None) -> str:
        """'auto' | 'on' | 'off' for this handoff: the window's own choice (özel > genel), else the user's setting
        (`handoff_prelanding`). 'off' whatever was chosen when density refresh is off: there is nothing to reconcile on the
        display. An unreadable settings store means the defaults."""
        try:
            from app.storage import settings_db

            project = await settings_db.get_project_settings()
        except Exception:  # noqa: BLE001 — the defaults: density refresh on, pre-landing automatic
            return own if own in ("auto", "on", "off") else "auto"
        if not getattr(project, "density_refresh_enabled", True):
            return "off"
        if own in ("auto", "on", "off"):
            return own
        setting = getattr(project, "handoff_prelanding", "auto")
        return setting if setting in ("auto", "on", "off") else "auto"

    async def _prelanding_wanted(
        self, session: "WindowSession", pkg: str, disp_id: str | None, task_id: str | int | None,
        window_dpi: int, phys_dpi: int | None, phone_size: tuple[int, int] | None, source: str, choice: str = "auto",
    ) -> bool:
        """Only the PC-initiated handoff of a live app on a real window: elsewhere there is no PC window to hide the
        rebuild behind (the app already stands on the phone) or nothing to reconcile. Wanted when the display differs
        from the phone in Target DP (Smallest Width dp), density, OR size. ``choice`` (`_prelanding_choice`): 'off' never;
        'auto' and 'on' differ only later — whether an app rebuilt by both steps skips it (`_rebuilt_on_landing_and_move`)."""
        if choice == "off" or source != "pc" or not task_id or not is_virtual_display_id(disp_id):
            return False
        if not phys_dpi:
            return False  # an unread phone density is never guessed: no pre-landing, the post-move settle covers it

        tw = getattr(session, "target_display_w", None)
        th = getattr(session, "target_display_h", None)
        if isinstance(tw, (int, float)) and isinstance(th, (int, float)):
            short_side = min(tw, th)
        elif hasattr(session, "state") and isinstance(getattr(session.state, "width", None), (int, float)):
            short_side = min(session.state.width, session.state.height)
        else:
            short_side = 720

        pw = phone_size[0] if (phone_size and len(phone_size) > 0 and isinstance(phone_size[0], (int, float))) else None
        phone_dp = round(pw * 160 / phys_dpi) if (pw and phys_dpi) else 360
        window_dp = round(short_side * 160 / (window_dpi or 160))

        needs_dpi = self._density is not None and window_dpi > 0 and window_dpi != phys_dpi
        needs_dp = abs(window_dp - phone_dp) > 16
        needs_size = self._resize_display is not None and self._landing_size_needed(session, phone_size)

        log.debug(
            "[HANDOFF:DP_EVAL] pkg=%s window_dp=%ddp vs phone_dp=%ddp (needs_dp=%s, needs_dpi=%s, needs_size=%s)",
            pkg, window_dp, phone_dp, needs_dp, needs_dpi, needs_size,
        )

        if not (needs_dpi or needs_dp or needs_size):
            return False
        state = session.state
        if state.workspace_id is not None or state.frozen or not session.server.is_alive:
            return False
        return not (is_internal_package(pkg) or is_mirror_package(pkg) or is_launcher_package(pkg))

    # ActivityInfo.configChanges bits. The pre-landing changes density and screen size on the window's display; the move onto
    # the phone still changes touchscreen and colorMode, which no pre-landing can match (docs/design/HANDOFF.md §6).
    _LANDING_CONFIG = 0x1000 | 0x0400
    _MOVE_CONFIG = 0x0008 | 0x4000

    async def _task_config_changes(self, task_id: str | int | None) -> int | None:
        """The task's top activity's raw `ActivityInfo.configChanges` bitmask, read fresh through the daemon. None: no
        task, no daemon, an older jar, or an unreadable answer — never guessed."""
        daemon = self._daemon_client_getter() if callable(self._daemon_client_getter) else None
        if not task_id or daemon is None or not hasattr(daemon, "task_density_info"):
            return None
        try:
            info = await daemon.task_density_info(task_id)
        except Exception:  # noqa: BLE001 — unreadable
            return None
        changes = info.get("config_changes") if isinstance(info, dict) else None
        return changes if isinstance(changes, int) and not isinstance(changes, bool) else None

    async def _rebuilt_on_landing_and_move(self, pkg: str, task_id: str | int | None) -> bool:
        """True when the app's top activity handles neither the pre-landing's changes nor the move's: Android would recreate
        it twice ~1 s apart, and an app still restoring its page after the first comes back on its home page after the
        second (log 2026-10-30, com.ntech.app: relaunch 0x1400 then 0x2804008; reclaim's single relaunch 0x2805408 kept the
        page). Without a pre-landing the move's one relaunch carries the density too. Unknown (no daemon, older jar,
        unreadable) → False: the pre-landing stays."""
        changes = await self._task_config_changes(task_id)
        if changes is None:
            return False
        twice = (changes & self._LANDING_CONFIG) != self._LANDING_CONFIG and (changes & self._MOVE_CONFIG) != self._MOVE_CONFIG
        if twice:
            log.info(
                "🛬 [HANDOFF: ÖN-İNİŞ ATLANDI] %s hem yoğunluk/boyut hem taşıma değişiminde yeniden kuruluyor "
                "(configChanges=0x%x): tek yeniden kurulum taşımada olur, sayfa korunur",
                pkg, changes,
            )
        return twice

    async def predict_seamless_handoff(self, task_id: str | int | None) -> bool | None:
        """True: the app's top activity declares `configChanges` covering BOTH touchscreen and colorMode — the only two
        bits a PC→phone move can never pre-settle (no pre-landing reaches them; see `_MOVE_CONFIG`,
        docs/design/HANDOFF.md §6), so the move will not recreate it. False: it is missing one or both, Android will
        recreate it on the move (state may be lost). None: unknown — a task not found yet, no daemon, or an unreadable
        answer; callers show nothing rather than guess."""
        changes = await self._task_config_changes(task_id)
        return None if changes is None else (changes & self._MOVE_CONFIG) == self._MOVE_CONFIG

    async def _land_size(
        self, session: "WindowSession", phone_size: tuple[int, int], phys_dpi: int, wlog: logging.Logger,
    ) -> bool:
        """Resizes the window's display to the phone's size AND density in one step and notes what the window itself needs
        (`session.landing`). False: it could not be done in place — nothing changed, the caller falls back to density only."""
        window = self._window_geometry(session)
        target = Geometry(int(phone_size[0]), int(phone_size[1]), int(phys_dpi))
        try:
            ok = await self._resize_display(session.state.window_id, target.width, target.height, target.dpi, in_place_only=True)
        except Exception as exc:  # noqa: BLE001 — the density-only pre-landing is the fallback
            wlog.warning("⚠️ [HANDOFF: ÖN-İNİŞ] sanal ekran %dx%d'e çekilemedi: %s", target.width, target.height, exc)
            return False
        if not ok:
            return False
        session.landing = Landing(window=window, landed=Geometry(session.target_display_w, session.target_display_h, session.dpi))
        wlog.info(
            "🛬 [HANDOFF: ÖN-İNİŞ] sanal ekran %dx%d @ %d → %dx%d @ %d DPI (telefonun kendi boyutu ve yoğunluğu)",
            window.width, window.height, window.dpi, target.width, target.height, target.dpi,
        )
        return True

    async def _await_task_geometry(
        self, task_id: str | int, size: tuple[int, int], serial: str, before: tuple[int, int, int, int] | None = None,
    ) -> bool:
        """Waits briefly until the task's window has taken the display's new size: Android lays the app out asynchronously
        after a display change. Unreadable geometry returns at once (nothing to wait for); the move never depends on it.

        Done when the box fills the display — or when it has MOVED from ``before`` and holds still for two readings: an app
        with a maximum aspect ratio (YouTube) is letterboxed and never fills a 1220x2712 phone screen, and waiting for it to
        do so spent the whole budget on every handoff (field log 2026-10-25: 1.55 s of each 3.8 s "Telefona aktar")."""
        loop = asyncio.get_running_loop()
        started = loop.time()
        deadline = started + self._GEOMETRY_WAIT_S
        previous: tuple[int, int, int, int] | None = None
        while True:
            state = await deps.read_task_windowing(self._adb, serial, str(task_id))
            if not state.found or state.bounds is None:
                return False
            bounds = tuple(state.bounds)
            if _fits_display(bounds, size):
                verdict = "fills"
            elif previous is not None and bounds == previous and before is not None and bounds != tuple(before):
                verdict = "settled"
            elif loop.time() >= deadline:
                verdict = "timeout"
            else:
                previous = bounds
                await asyncio.sleep(self._GEOMETRY_POLL_S)
                continue
            log.info(
                "🛬 [HANDOFF: ÖN-İNİŞ] task=%s geometri %s: %s (önce=%s, ekran=%s) %d ms",
                task_id, verdict, bounds, before, size, int((loop.time() - started) * 1000),
            )
            return verdict != "timeout"

    async def _prelanding(
        self, session: "WindowSession", pkg: str, disp_id: str, window_dpi: int, phys_dpi: int,
        phone_size: tuple[int, int] | None, task_id: str | int | None, serial: str,
    ) -> tuple[bool, Any, float | None, bool]:
        """Settles the app under the PHONE's size and density while it is still on its virtual display (behind the PC
        window's veil), so the move onto display 0 changes neither.

        Returns (done, snapshot, changed_at, rebuilt). ``rebuilt``: the app was (or may have been) rebuilt under the new
        density — its first frame needs a moment before the move; False when it provably was not (size only, media kept). ``done``: nothing is left for the move to answer — the display now has the
        phone's geometry and, where the density changed, the app was proven to rebuild under it (it did by itself,
        Android did, or a verified relaunch/restart). Not done (the reconciler could not prove it, or the budget ran out):
        the snapshot/mark are handed back so the settle that runs after the move finishes the job, exactly as before.
        (False, None, None) when nothing was written."""
        wid = session.state.window_id
        wlog = window_logger(__name__, wid)
        needs_dpi = self._density is not None and window_dpi != phys_dpi
        needs_size = self._resize_display is not None and self._landing_size_needed(session, phone_size)
        veil_s = self._PRELANDING_BUDGET_S + self._PRELANDING_VEIL_MARGIN_S + (self._SIZE_LANDING_BUDGET_S if needs_size else 0.0)
        await self._events.emit("vd_phase", window_id=wid, package=pkg, phase="stealth", deadline_ms=int(veil_s * 1000))

        before, changed_at = await self._density_bracket_open(pkg, window_dpi, phys_dpi) if needs_dpi else (None, None)

        # The task's box BEFORE the resize: "it moved and holds still" ends the wait below. Unreadable now = unreadable then:
        # nothing to wait for.
        readable, box_before = False, None
        if needs_size and task_id:
            with contextlib.suppress(Exception):
                state_before = await deps.read_task_windowing(self._adb, serial, str(task_id))
                readable, box_before = state_before.found and state_before.bounds is not None, state_before.bounds
        landed = needs_size and await self._land_size(session, phone_size, phys_dpi, wlog)
        if landed and readable:
            await self._await_task_geometry(task_id, phone_size, serial, before=box_before)
        if needs_dpi and not (landed and session.dpi == phys_dpi):  # the resize carried the density when it could
            if not await self._set_density(disp_id, phys_dpi, serial):
                return False, None, None, False
            log.info("🛬 [HANDOFF: ÖN-İNİŞ] %s: sanal ekran %d → %d DPI (telefon); taşıma öncesi uzlaştırılıyor", pkg, window_dpi, phys_dpi)

        if not needs_dpi:
            return landed, None, None, False  # size only: the app has nothing to rebuild for a density it does not change
        if before is None:
            return landed, None, None, True
        try:
            outcome = await asyncio.wait_for(
                self._density.settle(pkg, before=before, display=disp_id, reason="pre_landing", changed_at=changed_at),
                timeout=self._PRELANDING_BUDGET_S,
            )
        except asyncio.TimeoutError:
            log.warning("⚠️ [HANDOFF: ÖN-İNİŞ] %s: %.0f sn bütçesi doldu — taşıma sonrası uzlaştırmaya bırakıldı",
                        pkg, self._PRELANDING_BUDGET_S)
            return False, before, changed_at, True
        if not outcome.ok:
            log.warning("⚠️ [HANDOFF: ÖN-İNİŞ] %s: uzlaştırma doğrulanamadı (%s) — taşıma sonrası yeniden denenecek",
                        pkg, outcome.action)
        return outcome.ok, before, changed_at, outcome.action not in _NOT_REBUILT

    async def _restore_window_geometry(
        self, session: "WindowSession", wlog: logging.Logger, requested: "Geometry | None" = None,
    ) -> bool:
        """The display goes back to what the PC window needs — BEFORE the app returns to it (it is empty now: nothing is
        rebuilt by the change). True: restored by an actual resize. A window the user resized in the meantime keeps the
        geometry it asked for (no-op, False). Never raises.

        ``requested``: the exact pixels the window asked for while the app was on the phone (the frontend sends them with the
        reclaim). They win over the landing book, which is then dropped."""
        landing, session.landing = session.landing, None
        if requested is not None:
            window = requested
            if not window.dpi:
                # A plain drag carries no density (the display still has the phone's): the window's own comes back with its size —
                # the same rule as a window resized without a "geri al" payload (_geometry_to_restore).
                window = Geometry(window.width, window.height, landing.window.dpi if landing is not None else (session.dpi or 0))
            if self._resize_display is None or (session.target_display_w, session.target_display_h, session.dpi) == (
                window.width, window.height, window.dpi,
            ):
                return False
            try:
                ok = await self._resize_display(session.state.window_id, window.width, window.height, window.dpi, in_place_only=False)
            except Exception as exc:  # noqa: BLE001 — the move still carries the app to whatever the display is
                wlog.warning("⚠️ [HANDOFF: GERİ ALMA] istenen %dx%d @ %d DPI uygulanamadı: %s", window.width, window.height, window.dpi, exc)
                return False
            if ok:
                wlog.info("↩️ [HANDOFF: GERİ ALMA] pencerenin telefondayken istediği boyut: %dx%d @ %d DPI", window.width, window.height, window.dpi)
            return ok
        if landing is None:
            return False
        window = self._geometry_to_restore(session, landing)
        if window is None:
            wlog.info("[HANDOFF: GERİ ALMA] pencere telefondayken yeniden boyutlandırılmış — geometrisi olduğu gibi bırakıldı")
            return False
        if self._resize_display is None:
            return False
        try:
            ok = await self._resize_display(session.state.window_id, window.width, window.height, window.dpi, in_place_only=False)
        except Exception as exc:  # noqa: BLE001 — the move still carries the app to whatever the display is
            wlog.warning("⚠️ [HANDOFF: GERİ ALMA] sanal ekran %dx%d'e döndürülemedi: %s", window.width, window.height, exc)
            return False
        if ok:
            wlog.info("↩️ [HANDOFF: GERİ ALMA] sanal ekran pencere geometrisine döndü: %dx%d @ %d DPI", window.width, window.height, window.dpi)
        return ok

    @staticmethod
    def _geometry_to_restore(session: "WindowSession", landing: "Landing") -> Geometry | None:
        """What the display must be before the app returns to it. None: leave it as it is.

        A window the user resized while its app was on the phone keeps the SIZE it asked for — but a plain drag carries no density,
        so the display still has the phone's (the pre-landing's): that density goes back to the window's, or the app would come
        back drawn at the phone's scale inside a window-sized display. A density the user chose themselves (the DP setting) stays."""
        current = Geometry(session.target_display_w, session.target_display_h, session.dpi)
        if current == landing.landed:
            return landing.window
        if current.dpi == landing.landed.dpi and landing.window.dpi != current.dpi:
            return Geometry(current.width, current.height, landing.window.dpi)
        return None

    @staticmethod
    def _adopt_window_geometry(session: "WindowSession") -> None:
        """No live display to resize (frozen / its server gone): the window's geometry goes back into the session, so the
        display the unfreeze builds is the window's, not the phone's."""
        landing, session.landing = session.landing, None
        if landing is None:
            return
        window = PrelandingMixin._geometry_to_restore(session, landing)
        if window is None:
            return  # resized in the meantime: that is what the window asked for
        session.target_display_w, session.target_display_h, session.dpi = window.width, window.height, window.dpi
        session.state.width, session.state.height = window.width, window.height
