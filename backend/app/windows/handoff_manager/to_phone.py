"""HandoffManager, PC -> phone: the move itself in steps, and the phone-side windowing mode."""
from __future__ import annotations

import asyncio
import contextlib
import inspect
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from ...device import android_shell
from ...logging_config import window_logger
from ...telemetry import markers as load_markers
from ..cdp_refresh import (
    BrowserTabAutoAttachWatcher,
)
from ..mirror_packages import is_internal_package, is_launcher_package
from ..task_windowing import settle_task_windowing

if TYPE_CHECKING:
    from ..window_manager import WindowSession

from . import deps
from .common import is_web_rendered_app, log


@dataclass
class _ToPhoneRun:
    """One PC -> phone move in flight: what it was asked to do and what its steps have found out so far. The steps share it, and the
    failure path reads it (a watcher already started, a veil already up, whether the app had moved)."""

    session: WindowSession
    pkg: str
    disp_id: str | None
    serial: str
    task_id: str | int | None
    source: str
    windowing: str | None
    prelanding: str | None
    moved: bool = False
    veiled: bool = False  # PC penceresinin üstündeki "Görünüm Optimize Ediliyor" perdesi açıldı mı (ön-iniş)
    browser_socket: str | None = None  # the app is a browser with a DevTools socket
    phone_watcher: BrowserTabAutoAttachWatcher | None = None  # its tab watcher for the phone, once started
    saved_scroll: dict[str, Any] | None = None  # what its tab in front showed before the handoff
    window_dpi: int = 0
    phys_dpi: int | None = None
    phone_size: tuple[int, int] | None = None
    moved_by_android: bool = False
    prelanded: bool = False
    density_before: Any = None
    changed_at: float | None = None
    rebuilt_by_move: bool = False
    launch_mode: int | None = None
    opened: bool = False  # the move itself opened it as a freeform window in its final box: nothing left to bring forward


class ToPhoneMixin:
    # `am start --windowingMode 5` görevi HyperOS'un küçük varsayılan kutusuna (588×1220 → sw183dp) koyar; uygulama o kutuda
    # telefonun düzeniyle DEĞİL, sıkışık çizilir. Kullanıcı bu geçici hâli görür: bu yüzden doğru kutu, görev serbest kipe
    # girer girmez verilir (cihazda ölçüldü: ~0,25 sn'de verilen kutu kalıcıdır) ve sonra doğrulanır (settle_task_windowing).
    # Bunun arkasında CDP yenilemesi / yeniden kurma gibi saniyelerce süren işler BEKLEMEZ.
    _FREEFORM_ENTRY_TIMEOUT_S = 1.5
    _FREEFORM_ENTRY_POLL_S = 0.04

    async def _await_freeform_entered(self, task_id: str | int, serial: str) -> bool:
        """Waits until the task reads as freeform (the system's entry has begun and the box can be given). False: it did not
        within the budget or could not be read — the caller goes on (settle_task_windowing verifies and corrects)."""
        loop = asyncio.get_running_loop()
        deadline = loop.time() + self._FREEFORM_ENTRY_TIMEOUT_S
        while loop.time() < deadline:
            state = await deps.read_task_windowing(self._adb, serial, str(task_id))
            if not state.found:
                return False
            if state.windowing_mode == 5:
                return True
            await asyncio.sleep(self._FREEFORM_ENTRY_POLL_S)
        return False

    async def _task_top_component(self, task_id: str | int | None) -> str | None:
        if not task_id:
            return None
        daemon = self._daemon_client_getter() if callable(self._daemon_client_getter) else None
        if daemon is None or not hasattr(daemon, "task_info"):
            return None
        with contextlib.suppress(Exception):
            t_call = daemon.task_info(task_id)
            t_info = await t_call if inspect.isawaitable(t_call) else t_call
            if isinstance(t_info, dict) and isinstance(t_info.get("top"), str):
                return t_info["top"]
        return None

    async def _enter_freeform_via_shell(self, pkg: str, task_id: str | int, serial: str) -> None:
        """Tam ekrandaki görevi serbest kipe HyperOS'un KENDİ geçişiyle alır: `am start --windowingMode 5` Shell'de
        FULLSCREEN_TO_FREEFORM geçişini (MiuiFreeformModeAnimation) çalıştırır ve SystemUI görevi kaydeder.
        WCT ile (geçişsiz) freeform'a almak çerçeve çizdirir ama miuiFreeformTaskInfo oluşmaz: sürükleme/boyutlandırma ölü,
        içerik beyaz kalır (ekran kapat-aç düzeltir). Görev zaten serbestse hiçbir şey gönderilmez."""
        with contextlib.suppress(Exception):
            current = await deps.read_task_windowing(self._adb, serial, str(task_id))
            if current.found and current.windowing_mode == 5:
                return
        top_component = await self._task_top_component(task_id)
        try:
            await android_shell.bring_to_front(
                self._adb, serial, pkg, "0", reorder_only=True, component=top_component, windowing_mode=5,
            )
            if not await self._await_freeform_entered(task_id, serial):
                log.debug("[HANDOFF] %s serbest kipe girdiği okunamadı — kutu yine de verilip doğrulanacak", pkg)
        except Exception as exc:  # noqa: BLE001 — WCT yedeği (settle_task_windowing) devralır
            log.warning("⚠️ [HANDOFF] %s serbest kip geçişi (am start --windowingMode 5) başarısız: %s", pkg, exc)

    async def _settle_phone_windowing(
        self, pkg: str, task_id: str | int | None, serial: str, *, phone_size: tuple[int, int] | None = None,
        windowing: str | None = None,
    ) -> None:
        """Telefona aktarılan görevin pencereleme kipini seçilen ayara göre doğrular/oturtur. Görev zaten
        hedefteyse HİÇBİR komut gitmez (`skip_if_ok`); uygulama ASLA yeniden başlatılmaz (Workspace'ten farklı olarak
        bu görev hiç freeform olmadı). Geçiş raporu (`[TRANSFER]`) logda."""
        try:
            target = windowing or "fullscreen"
            if windowing is None:  # no choice made for THIS handoff: the user's setting
                with contextlib.suppress(Exception):
                    from app.storage import settings_db
                    target = (await settings_db.get_project_settings()).phone_handoff_windowing
            from app.device.deep_navigator import find_task_id_for_package
            tid = task_id or await find_task_id_for_package(self._adb, pkg, display_id="0", serial=serial)
            if not tid:
                return
            if target == "freeform":
                await self._enter_freeform_via_shell(pkg, tid, serial)
            await settle_task_windowing(
                self._adb, serial, str(tid), pkg, target=target, display_id="0",
                daemon=self._daemon_client_getter(), wlog=log, skip_if_ok=True,
            )
        except Exception as exc:  # noqa: BLE001 — doğrulama geçişi asla bozmaz
            log.warning("⚠️ [TRANSFER] %s pencereleme doğrulaması başarısız: %s", pkg, exc)

    # The app was already moved by Android (focus event / watchdog) when we noticed: its own rebuild on the phone may
    # predate our mark by this much.
    _ALREADY_MOVED_LOOKBACK_S = 3.0

    async def _phone_foreground_task(self, pkg: str, task_id: str | int | None) -> int | None:
        """Telefonun (Display 0) şu an ön planda gördüğü kullanıcı görevi — aktarımdan ÖNCE okunur. Aktarım bu görevi Home'a
        itmek yerine hedefin arkasında tutar (bkz. `android_shell.unlock_display0_gesture_navigation`). None: okunamadı, en üstteki
        görünür görev Home/başlatıcı, kendi/OpenDeX görevi ya da hedefin kendisi → Home ara görevi olarak kalır."""
        daemon = self._daemon_client_getter() if callable(self._daemon_client_getter) else None
        if daemon is None:
            return None
        try:
            tasks = await daemon.tasks()
        except Exception:  # noqa: BLE001 — okunamazsa Home ara görevi (eski davranış)
            return None
        for item in tasks or []:
            if not isinstance(item, dict) or item.get("display") != 0 or not item.get("visible"):
                continue
            package = item.get("package")
            if str(item.get("id")) == str(task_id) or package == pkg:
                continue
            # Görünür görevlerin en üstteki ilki ön plandır; o bir başlatıcı/dahili pencere ya da paketsiz ise Home yeterli.
            if not package or is_launcher_package(package) or is_internal_package(package):
                return None
            with contextlib.suppress(TypeError, ValueError):
                return int(item["id"])
            return None
        return None

    async def _execute_to_phone(
        self,
        session: "WindowSession",
        pkg: str,
        disp_id: str | None,
        serial: str,
        task_id: str | int | None = None,
        source: str = "pc",
        windowing: str | None = None,
        prelanding: str | None = None,
    ) -> bool:
        """PC ➔ telefon (Display 0) — PC'deki "Telefona Aktar" ya da uygulamanın telefonda açılması (focus olayı /
        watchdog):

        0. (yalnız kaynak="pc") ÖN-İNİŞ: sanal ekran telefonun boyutuna VE yoğunluğuna çekilir ve uygulama orada, PC
           perdesinin arkasında uzlaştırılır (bkz. `_prelanding`); ardından taşıma boyut- ve yoğunluk-nötr olur.
        1. Görev Display 0'a taşınır (ya da telefonda başlatılır). Ön-iniş yoksa (uygulamayı Android taşıdı, ayar kapalı…)
           sanal ekranın geometrisine DOKUNULMAZ: taşıma boyut + yoğunluk değişimini tek adımda taşır.
        2. Tam ekran yığınına oturtulur, pencereleme kipi doğrulanır, telefon uyandırılır.
        3. density_reconciler: uygulama kendini yeniden kurduysa hiçbir şey yapılmaz; kurmadıysa bir kez, doğrulanmış
           olarak yenilenir (arka planda — küresel kilit tutulmaz).

        Pencereleme kipi önceliği (özel > genel): bu aktarım için seçilen kip (`windowing`, başlık menüsü) > Ayarlar'daki
        varsayılan (`phone_handoff_windowing`, YALNIZ kaynak="pc": kullanıcının "Telefona aktar" düğmesi) > tam ekran.
        Uygulama telefonda Android'in ya da kullanıcının eliyle açıldıysa (display0 / watchdog) HER ZAMAN tam ekrandır:
        serbest pencere ayarı kendi başına açılan uygulamaya uygulanmaz.

        Ön-iniş önceliği de aynı: pencerenin kendi seçimi (`prelanding`: DeX Ayarları › Bu pencere / Hub) > Ayarlar'daki
        `handoff_prelanding` (bkz. `_prelanding_choice`).

        Döner: uygulama telefonda mı. False yalnız taşıma yapılamadıysa; taşımadan SONRAKİ adımların hatası bunu değiştirmez."""
        run = _ToPhoneRun(session, pkg, disp_id, serial, task_id, source, windowing, prelanding)
        if windowing is None and source != "pc":
            run.windowing = "fullscreen"
        try:
            await self._to_phone_read(run)
            await self._to_phone_preland(run)
            behind_task = await self._to_phone_move(run)
            await self._to_phone_bring_forward(run, behind_task)
            restarted = await self._to_phone_refresh_layout(run)
            await self._to_phone_settle(run, restarted)
        except Exception as exc:
            log.error("❌ [HANDOFF KRİTİK HATA] %s için geçiş hatası: %s", pkg, exc, exc_info=True)
            if run.phone_watcher is not None and not session.state.handoff_to_phone:
                # The phone's identity was given before the move and the move never came: the browser still stands in its window —
                # the window's watcher (its size class, its scale) comes back.
                with contextlib.suppress(Exception):
                    deps.start_window_watcher(self._adb, serial, run.browser_socket, pkg, session.target_display_w, session.target_display_h,
                                         session.dpi, resume=run.saved_scroll)
        finally:
            if run.veiled:  # perde ne olursa olsun kalkar (başarısız aktarımda pencere donuk kalmasın)
                with contextlib.suppress(Exception):
                    await self._events.emit("vd_phase", window_id=session.state.window_id, package=pkg, phase="live")
        return run.moved

    async def _to_phone_read(self, run: _ToPhoneRun) -> None:
        """What is being moved and onto what: task, the phone's size and density, the app's runtime profile."""
        from app.device.deep_navigator import find_task_id_for_package

        log.info("📱 [HANDOFF] Başlatılıyor (kaynak=%s, pkg=%s, disp=%s)...", run.source, run.pkg, run.disp_id)
        if not run.task_id:
            if run.disp_id:
                run.task_id = await find_task_id_for_package(self._adb, run.pkg, display_id=str(run.disp_id), serial=run.serial)
            if not run.task_id:
                run.task_id = await find_task_id_for_package(self._adb, run.pkg, serial=run.serial)

        run.window_dpi = run.session.dpi or self._settings.VIRTUAL_DISPLAY_DPI
        # The phone's CURRENT density (the user's smallest width included) and size, read live through the daemon: the
        # app is landed on exactly these. Unreadable → no pre-landing of that part (never a guessed value), the move
        # settles. The size is only read when a pre-landing could use it.
        run.phys_dpi = await android_shell.phone_density(self._adb, run.serial)
        run.phone_size = (
            await android_shell.phone_size(self._adb, run.serial)
            if run.source == "pc" and self._resize_display is not None else None
        )
        run.moved_by_android = run.source in ("display0", "watchdog")
        log.info(
            "📱 [HANDOFF] Parametreler: kaynak=%s, pkg=%s, task=%s, disp=%s, pencere=%dx%d @ %d DPI → telefon=%s @ %s DPI",
            run.source, run.pkg, run.task_id, run.disp_id, run.session.target_display_w, run.session.target_display_h, run.window_dpi,
            "x".join(map(str, run.phone_size)) if run.phone_size else "boyut okunamadı", run.phys_dpi if run.phys_dpi else "okunamadı",
        )

        # Telefon ekranını aktarımın başında erkenden uyandır (panel açılış gecikmesini ve siyah ekranı önle) — uygulamanın
        # çalışma profili okunurken: ikisi birbirine bağlı değil, sırayla yapmak (özellikle `dumpsys meminfo` ~0,4 sn) boşa bekletiyordu.
        async def wake() -> None:
            with contextlib.suppress(Exception):
                await android_shell.wake_and_unlock(self._adb, run.serial)

        # Geçiş öncesi runtime profili ve tarayıcı scroll çıpası (0,0) tespiti. Tarayıcı sayfası telefon kimliğine geçecek: "yeniden
        # yükleme bir şey değiştirir mi?" ölçümünün ÖNCE yarısı burada, sayfanın yüklendiği kimlikle başlar ve arka planda sürer.
        _, runtime_profile = await asyncio.gather(wake(), deps.inspect_app_runtime(self._adb, run.serial, run.pkg))
        if runtime_profile.is_browser_cdp and runtime_profile.cdp_socket:
            run.browser_socket = runtime_profile.cdp_socket
            run.saved_scroll = await deps.capture_browser_scroll_state(self._adb, run.serial, run.browser_socket, baseline_for=True)

    async def _to_phone_preland(self, run: _ToPhoneRun) -> None:
        """Step 0: give the display the phone's geometry behind the veil (when wanted), and open the density bracket for what is left to the move."""
        # ÖN-İNİŞ (yalnız PC'den aktarım): yoğunluk değişimi perdenin arkasında, sanal ekranda yaşanır; taşıma nötr olur.
        run.prelanded = False
        run.density_before, run.changed_at = None, None
        # Seçim (özel > genel): "off" hiç, "auto" çift yeniden kurulacak uygulama dışında, "on" her uygun aktarımda.
        choice = await self._prelanding_choice(run.prelanding) if run.source == "pc" else "off"
        landing = await self._prelanding_wanted(run.session, run.pkg, run.disp_id, run.task_id, run.window_dpi, run.phys_dpi, run.phone_size, run.source, choice)
        run.rebuilt_by_move = landing and choice == "auto" and await self._rebuilt_on_landing_and_move(run.pkg, run.task_id)
        if landing and choice == "on":
            log.info("🛬 [HANDOFF: ÖN-İNİŞ] %s için ön-iniş açık seçildi%s — çift yeniden kurulum kuralı sorulmadı",
                     run.pkg, " (pencerenin kendi ayarı)" if run.prelanding == "on" else "")
        if landing and not run.rebuilt_by_move:
            run.veiled = True
            run.prelanded, run.density_before, run.changed_at, rebuilt = await self._prelanding(
                run.session, run.pkg, run.disp_id, run.window_dpi, run.phys_dpi, run.phone_size, run.task_id, run.serial,
            )
            # Yeniden kurulan uygulama (Chrome: yeni render süreci) ilk karesini yeni yoğunlukta çizmeden görev
            # taşınırsa telefon siyah kalır ve yazılar eski yoğunluğa göre dizilir. 13 Eylül akışı 0,3 sn bekliyordu;
            # uzlaştırıcının "adapted" kanıtı ~0,1 sn'de gelip taşımayı erkene çekiyordu. Perde hâlâ açık. Yeniden
            # KURULMAYAN uygulama (yalnız boyut, medya oturumu korunan) yalnız yerleşimini yeniler: kısa bekleme yeter —
            # 0,8 sn her aktarımda (oynayan YouTube dahil) boşa gidiyordu.
            quiet = asyncio.sleep(
                self._settings.HANDOFF_PRELANDING_STABILIZE_S if rebuilt
                else self._settings.HANDOFF_PRELANDING_QUIET_STABILIZE_S
            )
            if run.browser_socket and self._landed_as_phone(run.session, run.phone_size, run.phys_dpi):
                # Sayfa sanal ekranda artık telefondakiyle aynı genişlik ve yoğunlukta: site kararı ve gerekirse yeniden yükleme
                # BURADA, perdenin arkasında yapılır — görev telefona doğru siteyle iner (eskiden telefonda önce masaüstü sayfası
                # görünüyor, 2-5 sn sonra yeniden yükleniyordu). Bekleme, yukarıdaki sessizlikle aynı anda geçer.
                run.phone_watcher = self._start_phone_watcher(run.serial, run.browser_socket, run.pkg, run.phys_dpi, run.saved_scroll)
                await asyncio.gather(quiet, self._site_before_move(run.phone_watcher, run.pkg) if run.phone_watcher else asyncio.sleep(0))
            else:
                await quiet
            if run.prelanded and rebuilt:
                run.density_before, run.changed_at = None, None  # nothing left for the move to answer
            # An app with media was left as it is on the way (KEPT_PLAYING): the settle after the move looks at it again.
        if not run.prelanded and run.density_before is None:
            # Süreç kimliği + cihaz saati, yoğunluğu değiştiren adımdan (taşıma) HEMEN önce (density_reconciler.py).
            run.density_before, run.changed_at = await self._density_bracket_open(
                run.pkg, run.window_dpi, run.phys_dpi, lookback_s=self._ALREADY_MOVED_LOOKBACK_S if run.moved_by_android else 0.0,
            )

    async def _to_phone_move(self, run: _ToPhoneRun) -> int | None:
        """Step 1: the task onto display 0 (or the app started there). Returns the task that was in front on the phone before it."""
        # Telefonun şu an ön planındaki uygulama (taşıma onu örter): hedefin arkasında görünür kalsın diye ŞİMDİ okunur.
        behind_task = await self._phone_foreground_task(run.pkg, run.task_id) if run.task_id else None
        try:
            run.opened = await self._open_freeform_on_phone(run)
            if run.opened:
                log.info("🪟 [HANDOFF] Task %s telefonda serbest pencere olarak açıldı (tek adım)", run.task_id)
            elif run.task_id:
                log.info("🚚 [HANDOFF: GÖREV TAŞIMA] Task %s Display %s'den Display 0'a taşınıyor", run.task_id, run.disp_id)
                await deps.move_task_to_display(
                    self._adb, run.task_id, "0", serial=run.serial, timeout_s=2.0, daemon=self._daemon_client_getter(),
                    mode=1, clear_bounds=True,
                )
            else:
                log.info("🚀 [HANDOFF: TELEFONDA BAŞLATMA] %s Display 0'da başlatılıyor", run.pkg)
                # Not `monkey`: it releases the phone's rotation lock when it finishes (thawRotation), so the user's auto-rotate
                # came on by itself. A plain start of the launcher activity does the same work and touches no setting.
                await android_shell.bring_to_front(self._adb, run.serial, run.pkg, 0, timeout_s=3.0)
        except Exception as exc:
            if run.source == "pc":
                raise          # nobody else moved it: this handoff failed
            log.warning("⚠️ [HANDOFF] taşıma yinelenemedi (uygulama zaten telefonda): %s", exc)
        run.moved = True
        run.session.state.handoff_to_phone = True
        if run.browser_socket and run.phone_watcher is None:
            # Tarayıcı telefonda ama kimliği henüz verilmedi (ön-iniş yok ya da ekran telefonun geometrisine çekilemedi): izleyici
            # ŞİMDİ başlar ve bağlantısını aşağıdaki öne alma / odak adımlarıyla aynı anda kurar. Arkadaki sekmenin "görünmüyorum"
            # yanıtı beklenir (`_FRONT_WAIT_MS`), uygulama öne gelince karar verilir.
            run.phone_watcher = self._start_phone_watcher(run.serial, run.browser_socket, run.pkg, run.phys_dpi, run.saved_scroll)
        return behind_task

    # The opening is booked in WindowManager this soon; read earlier, the task still looks parked.
    _OPENED_SETTLE_S = 0.3

    async def _phone_target(self, run: _ToPhoneRun) -> str:
        """How this handoff lands: the choice made for it, else the user's setting, else full screen."""
        if run.windowing is not None:
            return run.windowing
        with contextlib.suppress(Exception):
            from app.storage import settings_db
            return (await settings_db.get_project_settings()).phone_handoff_windowing
        return "fullscreen"

    async def _open_freeform_on_phone(self, run: _ToPhoneRun) -> bool:
        """A freeform landing in one step (task_windowing.land_opened): the window appears at its place and scale. Moved first and made
        freeform afterwards, it was full screen for a moment, then a small box, then grew. False: the step-by-step way."""
        if run.source != "pc" or not run.task_id or await self._phone_target(run) != "freeform":
            return False
        box = await deps.phone_freeform_box(self._adb, run.serial)
        if box is None or not await deps.land_opened(self._daemon_client_getter(), run.task_id, "0", box):
            return False
        await asyncio.sleep(self._OPENED_SETTLE_S)
        return True

    async def _to_phone_bring_forward(self, run: _ToPhoneRun, behind_task: int | None) -> None:
        """Step 2: the app to the front on the phone (HyperOS gesture unlock included); a freeform landing gets its box at once."""
        if run.opened:
            run.launch_mode = 5
            await self._settle_phone_windowing(run.pkg, run.task_id, run.serial, phone_size=run.phone_size, windowing="freeform")
            return
        # 2. Android'in tam ekran yığınına oturmasını sağla & HyperOS Jest Kilidini Çöz
        run.launch_mode = None
        try:
            daemon = self._daemon_client_getter() if callable(self._daemon_client_getter) else None
            top_component = await self._task_top_component(run.task_id)

            run.launch_mode = 5 if await self._phone_target(run) == "freeform" else None

            out_start = ""
            # HyperOS/MIUI: görev WCT ile taşındıysa Home'a gerçek bir ön-plan geçişi verilmeli, yoksa kenar geri jesti
            # (GestureStub) dokunuşa kapalı kalır — ara görev → uygulama (kök neden: docs/design/HANDOFF.md §4).
            # Başlatma komutu hata verirse (çözülemeyen intent) kullanıcı Home'da kalmasın: düz öne getirmeye düşülür.
            if run.task_id and await android_shell.is_miui_or_hyperos(self._adb, run.serial):
                try:
                    out_start = await android_shell.unlock_display0_gesture_navigation(
                        self._adb, run.serial, run.pkg, windowing_mode=run.launch_mode,
                        behind_task_id=behind_task, daemon=daemon, task_id=run.task_id,
                    )
                except Exception as exc:  # noqa: BLE001 — düz öne getirmeye düşülür
                    log.warning("⚠️ [HANDOFF: HYPEROS JEST KİLİDİ] Home → %s geçişi başarısız: %s", run.pkg, exc)
                if "error" in (out_start or "").lower():
                    out_start = ""
                elif out_start:
                    log.info("🧭 [HANDOFF: HYPEROS JEST KİLİDİ] Home → %s geçişi yapıldı (onForegroundChanged → GestureStub)", run.pkg)
            if not out_start and run.task_id and daemon and run.launch_mode is None:
                # Tam ekran: görev kimliğiyle öne alınır — `am start -n … --activity-reorder-to-front` zaten açık
                # uygulamaya gereksiz bir yeni intent (onNewIntent) verir.
                with contextlib.suppress(Exception):
                    if await daemon.reorder_task(run.task_id, front=True):
                        out_start = f"görev {run.task_id} kimliğiyle öne alındı (intent yok)"
            if not out_start:
                try:
                    out_start = await android_shell.bring_to_front(
                        self._adb, run.serial, run.pkg, "0", reorder_only=bool(run.task_id), component=top_component,
                        windowing_mode=run.launch_mode,
                    )
                except Exception as exc:
                    # A task whose top activity is not exported (Udemy's course player) cannot be named by the shell
                    # (SecurityException): the daemon raises it by id instead, so it does not stay behind the launcher.
                    if not (run.task_id and daemon and await daemon.reorder_task(run.task_id, front=True)):
                        raise
                    out_start = f"görev {run.task_id} kimliğiyle öne alındı ({exc.__class__.__name__})"
            log.info("🎯 [HANDOFF] Display 0'da öne alındı (comp=%s mode=%s): '%s'", top_component or "auto", run.launch_mode, out_start.strip() if out_start else "OK")
        except Exception as exc:
            log.warning("⚠️ [HANDOFF] am start --display 0 uyarısı: %s", exc)

        # 2a. Serbest kip: doğru pencere kutusu HEMEN verilir — aşağıdaki saniyelerce süren işler (CDP yenilemesi, yeniden
        # kurma) bitene kadar kullanıcı sıkışık varsayılan kutuyu görmesin. Tam ekranda bu adım 4'te kalır.
        if run.launch_mode == 5 and run.task_id:
            await self._await_freeform_entered(run.task_id, run.serial)
            await self._settle_phone_windowing(run.pkg, run.task_id, run.serial, phone_size=run.phone_size, windowing=run.windowing)

    async def _to_phone_refresh_layout(self, run: _ToPhoneRun) -> bool:
        """Step 3: the app draws itself for the phone: a browser in place over CDP, a pre-landed app not at all, else a re-inflate. True: its process was restarted."""
        # 3. View Ağacı Re-Inflate / Canlı Web Layout Yenileme (Evrensel Sıfır State Kaybı)
        restarted = False

        if run.browser_socket:
            # ── KADEME 1: CDP Destekli Tarayıcı (Chrome, Chromium, Brave, Edge vb.) ──
            # Süreci ÖLDÜRME! Sekme izleyicisi (yukarıda başladı: ön-inişte taşımadan önce, yoksa taşımayla birlikte): tüm sekmeler
            # (açık olanlar ve sonradan açılacaklar) telefonun yerel ölçeğine ve kimliğine oturur — Chrome'un tablet kipi sürece bağlı,
            # telefonda ×1,2 ölçek ve masaüstü sitesi taşır (cdp_refresh/). Sonra web sayfasına canlı layout re-evaluation ve
            # (0,0) scroll çıpalama dürtmesi: ölçek zaten yerinde olduğundan çıpa tutar.
            if run.phone_watcher is not None:
                with contextlib.suppress(Exception):
                    if await run.phone_watcher.wait_ready():   # not reachable: nothing to wait for (it retries in the background)
                        await run.phone_watcher.wait_settled()   # the tab in front is the right site first; the scroll anchor comes after
            if run.phone_watcher is not None and run.phone_watcher.reloaded_front:
                # Ön sekme yeni kimliğiyle yeniden yüklendi: kaldığı yeri kendi geri koyması getirir (belge başına tek yazıcı).
                # Dürtme ikinci bir yazıcı olurdu; atlanır, aktarım beklemeden biter.
                cdp_ok = True
                log.info("⏭️ [HANDOFF: DÜRTME ATLANDI] %s ön sekmesi telefon sitesiyle yeniden yüklendi — kaldığı yer kendi geri "
                         "koymasıyla dönüyor", run.pkg)
            else:
                cdp_ok = await deps.refresh_browser_layout_inplace(
                    self._adb, run.serial, run.browser_socket, saved_scroll=run.saved_scroll,
                )
            if cdp_ok:
                log.info(
                    "✨ [HANDOFF: CANLI DÜRTME] %s web sitesi layout'u CDP ile canlı tazelendi — süreç ve sekmeler korundu",
                    run.pkg,
                )
            if not cdp_ok:
                # CDP dürtmesi yanıt vermezse ve ön-iniş yapılmadıysa güvenli geri çekilme (restart fallback)
                if not run.prelanded and run.task_id and self._daemon_client_getter:
                    restarted = await self._reinflate(run.pkg, run.task_id)

        elif run.prelanded and not is_web_rendered_app(run.pkg):
            # ── KADEME 2: Ön-İnişli Yerel ve Hibrit Uygulamalar (Sıfır Durum Kaybı) ──
            # (Gallery, Dosya Yöneticisi, X/Twitter, Google Analytics, WhatsApp, Instagram vb.)
            # Ön-iniş zaten yapıldı, arayüz telefon DPI'ına kusursuz oturdu.
            # İster 0 ister 10 WebView içersin, süreç ve aktivite ASLA öldürülmez!
            # Scroll, açık fotoğraf, klasör konumu, form verisi %100 KORUNUR!
            log.info(
                "🛡️ [HANDOFF: DURUM KORUNDU] %s yerel/hibrit uygulama — konum ve durum kaybını önlemek için restart atlandı",
                run.pkg,
            )

        else:
            # ── KADEME 3: Ön-İnişsiz Geçişler veya CDP'siz Web Tarayıcıları ──
            # Android MOVED the task itself (the user tapped the app's icon on the phone, or a watchdog saw it there): the
            # system already re-applied the phone display's configuration and recreated the activity (the reconciler's
            # "adapted [system: ...]" evidence), so a forced process kill is not needed — and it is what left the app with
            # no process and a BLACK screen (field report 2026-10-17). The evidence-based settle at the end of this
            # method decides, and restarts only an app that provably did not adapt.
            # The same holds for an app the move itself recreates (`rebuilt_by_move`, pre-landing skipped for it): Android's
            # relaunch carries the phone's density, and a kill would lose the page that relaunch keeps.
            should_reinflate = (not run.prelanded or is_web_rendered_app(run.pkg)) and not run.moved_by_android and not run.rebuilt_by_move
            if should_reinflate and run.task_id and self._daemon_client_getter:
                try:
                    restarted = await self._reinflate(run.pkg, run.task_id)
                    if restarted:
                        log.info(
                            "🎯 [HANDOFF: REINFLATE] %s View ağacı Display 0 üzerinde telefon düzenine göre yeniden oluşturuldu",
                            run.pkg,
                        )
                except Exception as exc:
                    log.debug("restart_task_activity atlandı/uyarı: %s", exc)
        return restarted

    async def _to_phone_settle(self, run: _ToPhoneRun, restarted: bool) -> None:
        """Steps 4 and 5: the chosen windowing mode, and the density reconciler for an app that was not restarted."""
        # 4. Pencereleme kipi: seçilen aktarma kipine (tam ekran | serbest) göre doğrula/oturt.
        await self._settle_phone_windowing(run.pkg, run.task_id, run.serial, phone_size=run.phone_size, windowing=run.windowing)

        # 5. Re-inflate başarılı olduysa redundant settle yapılmaz; olmadıysa reconciler'a bırak
        if restarted:
            run.density_before = None
        elif self._density is not None and run.density_before is not None:
            self._density.schedule_settle(
                run.session.state.window_id, run.pkg, run.density_before, display="0", reason=f"to_phone:{run.source}",
                quiet_s=0.3, changed_at=run.changed_at,
            )

        log.info("✨ [HANDOFF BAŞARILI] %s Display 0'a aktarıldı", run.pkg)

    async def handoff_to_phone(self, window_id: str, windowing: str | None = None, prelanding: str | None = None) -> bool:
        """PC ➔ Telefon Handoff (bkz. _execute_to_phone). Sanal ekran pencerenin yoğunluğunda kalır: geri alındığında
        (reclaim) görev aynı ekrana, aynı yoğunluğa döner."""
        serial = self._serial_getter()
        session = self._sessions.get(window_id)
        if not session or not serial or getattr(session, "closing", False) is True:
            return False

        if window_id in self._active_transitions:
            log.warning("⏳ [HANDOFF] window_id=%s için geçiş zaten devam ediyor (race-condition engellendi)", window_id)
            return False

        pkg = session.state.package
        self.hold(f"pkg_{pkg}", lease_s=5.0)
        self._active_transitions.add(window_id)
        try:
            disp_id = self._resolve_display_id(session)
            wlog = window_logger(__name__, window_id)
            wlog.info("📱 [HANDOFF TO PHONE] %s telefona aktarılıyor (disp_id=%s)...", pkg, disp_id)

            playing, paused_page = await self._capture_continuity(pkg)
            if not await self._execute_to_phone(
                session, pkg, disp_id, serial, source="pc", windowing=windowing, prelanding=prelanding,
            ):
                # Nothing moved: a pre-landing is undone and the app, still in its window, plays on.
                await self._restore_window_geometry(session, wlog)
                self._resume_continuity(playing, paused_page, disp_id)
                return False
            session.state.handoff_to_phone = True
            load_markers.record("handoff", package=pkg)
            self._resume_continuity(playing, paused_page, "0")

            await self._events.emit(
                "app_handoff_to_phone",
                window_id=window_id,
                package=pkg,
                display_id="0",
            )
            return True
        finally:
            self._active_transitions.discard(window_id)
