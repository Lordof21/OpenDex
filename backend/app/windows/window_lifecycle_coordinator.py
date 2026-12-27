"""Zero-Blink Task Migration, AppLock Coordinator & 2-Stage Stealth DPI Manager.

Split out of window_manager.py's ``_open_window_locked`` — runs as a
fire-and-forget background task right after a freshly opened (non-mirror)
window's virtual display comes up, and:

  1. Waits for the real (non-zero) virtual display id to appear.
  2. Detects an Android OEM AppLock intercept (Xiaomi HyperOS, Samsung Knox
     etc.) and, if present, waits (up to 15s) for the user to unlock on the
     physical phone before continuing.
  3. Migrates the app's existing task from Display 0 onto the new virtual
     display (or lets a cold start settle) — capturing/restoring UI
     continuity state around the move.
  4. Applies phase 2 of Stealth DPI (physical -> target density) once the
     task has landed.
  5. Emits vd_phase="live" so the frontend drops its "optimizing" overlay.

Never raises — any failure is logged and, if Stealth DPI was in flight,
still emits vd_phase="live" so the frontend overlay does not hang forever.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import shlex
from typing import TYPE_CHECKING, Any
from collections.abc import Callable

from .mirror_packages import holds_the_line
from ..device import android_shell, device_queries
from ..device.adb import Adb
from ..events import EventBus
from .scrcpy_launcher import ScrcpyServer, ScrcpySockets, serialize_start_app
from .display_ids import is_virtual_display_id
from .task_movement import move_task_to_display
from .task_windowing import land_fullscreen

if TYPE_CHECKING:
    from .window_manager import WindowSession

log = logging.getLogger(__name__)


def classify_focus(curr_focus: str, pkg_name: str) -> str:
    """Odaktaki pencereye bakarak kilit durumunu sınıflar.

    * ``"locked"``   — OEM kilit/kimlik doğrulama ekranı odakta (kullanıcı hâlâ kilidi açmaya çalışıyor).
    * ``"unlocked"`` — kilit ekranı YOK **ve hedef uygulama odakta** (gerçekten açıldı).
    * ``"other"``    — kilit ekranı yok AMA hedef uygulama da odakta değil (ana ekran, başka uygulama…).

    Eskiden başarı ölçütü yalnızca "odakta kilit ekranı yok"tu: kilidi jestle İPTAL etmek (ana ekrana
    çıkmak) ya da pencereyi kapatmak da "kilit açıldı" sayılıp yanlış bildirim üretiyordu.
    """
    if android_shell.is_app_lock(curr_focus):
        return "locked"
    if pkg_name and pkg_name in curr_focus:
        return "unlocked"
    return "other"


def applock_alive_probe(sessions: dict[str, WindowSession], win_id: str) -> Callable[[], bool]:
    """Bekleyicinin "hâlâ geçerli miyim?" sorusu: pencere kapanmadıysa VE bu bekleyiciden sonra yeni bir
    "Tekrar dene" başlatılmadıysa True. Çağrıldığı andaki ``applock_gen``'i yakalar."""
    session = sessions.get(win_id)
    gen = getattr(session, "applock_gen", 0)

    def _alive() -> bool:
        cur = sessions.get(win_id)
        return cur is not None and cur is session and getattr(cur, "applock_gen", 0) == gen

    return _alive


def applock_display_probe(sessions: dict[str, WindowSession], win_id: str) -> Callable[[], str | None]:
    """The window's CURRENT virtual display id. A lock is answered on the phone, and unlocking restarts the phone's adbd: the
    supervisor then rebuilds the window on a NEW display (field log 2026-10-16: 76 → 77) — the display the waiter was started
    with no longer exists by the time the lock is open."""
    def current() -> str | None:
        session = sessions.get(win_id)
        disp = getattr(getattr(session, "state", None), "display_id", None) if session is not None else None
        return str(disp) if disp else None

    return current


async def wait_for_app_lock_unlock(*, session: Any = None, **kwargs: Any) -> bool:
    """`_wait_for_unlock` with its place on the window's session: while it runs AppLockWatcher stays out of it and AppPresence does not
    take the missing app for a closed one, and the outcome stays readable there (`WindowSession.applock`)."""
    if session is None:
        return await _wait_for_unlock(**kwargs)
    session.applock_waiters = getattr(session, "applock_waiters", 0) + 1
    try:
        return await _wait_for_unlock(session=session, **kwargs)
    finally:
        session.applock_waiters -= 1


async def _wait_for_unlock(
    *,
    session: Any = None,
    adb: Adb,
    events: EventBus,
    serial: str,
    sockets: ScrcpySockets | None,
    wlog: logging.LoggerAdapter,
    pkg_name: str,
    win_id: str,
    disp_id: str,
    p1_dpi: int,
    daemon: Any = None,
    timeout_s: float = 15.0,
    is_alive: Callable[[], bool] | None = None,
    fresh: bool = False,
    on_phone: bool = False,
    display_of: Callable[[], str | None] | None = None,
) -> bool:
    """Wakes the phone and watches (up to ``timeout_s``) how the lock is answered. Sonuç bir DURUM MAKİNESİdir:

    ==========  ===============================================  ==========================
    Odak        Anlamı                                           Sonuç
    ==========  ===============================================  ==========================
    kilit ekranı  kullanıcı hâlâ kilidi açmaya çalışıyor           beklemeye devam
    hedef uygulama kilit açıldı                                    ``app_lock_resolved``
    başka (ana ekran…) kilit iptal edildi (jest / geri)            ``app_lock_cancelled``
    —           pencere kapandı / yeni "Tekrar dene" başladı       SESSİZ çıkış (bildirim YOK)
    —           süre doldu, kilit pencerede duruyor                SESSİZ çıkış: AppLockWatcher izler
    —           süre doldu, kilit pencerede değil                  ``app_lock_timeout``
    ==========  ===============================================  ==========================

    Odak telefonun genelidir; "başka" görülünce pencerenin KENDİ ekranına da bakılır: kilit orada hâlâ duruyorsa beklemeye
    devam, uygulama oradaysa açıldı (alan günlüğü 2026-12-13: odak Display 0'daki ana ekrana geçti, kilit display 84'te
    bekliyordu, bekleyici iki kez yanlışlıkla "iptal" dedi).

    The lock stays on the WINDOW's display: the phone then asks for the fingerprint in its own small dialog and the app opens in
    the window by itself. It used to be started on Display 0 as well, which pulled the lock's full (white) page onto the phone's
    screen (field log 2026-12-23 22:51). ``on_phone=True`` does that on request: the page is where a PIN can be typed.

    ``fresh=True`` ("Tekrar dene"): uygulama önce ZORLA DURDURULUR. Kilidi jestle iptal ettiyseniz görev
    telefonda arka planda yaşar; yeniden başlatma niyeti onu OEM kilidi TETİKLEMEDEN öne alabilir. Taze
    (soğuk) başlatma kilit sorusunu garanti eder — "pencereyi kapat-aç"ın işe yaramasının nedeni bu. Taze başlatma
    pencerenin KENDİ ekranında yapılır (ilk soru da orada çıkar): Display 0'a `monkey` ile başlatılan uygulama HyperOS'ta
    hiç öne gelmiyordu, ana ekran odakta kalıyor ve bekleyici 4 sn sonra "iptal" diyordu (alan günlüğü 2026-12-13,
    Mesajlar, display 82). Soğuk açılış sürdüğü için kilit görülmeden "iptal" kararı da daha geç verilir.

    ``is_alive``: pencere kapanınca / yeni deneme başlayınca False döner; bekleyici hiçbir bildirim
    yayınlamadan çıkar (kapanmış pencere için "kilit açıldı" denmesin).

    Returns True yalnızca kilit gerçekten açıldıysa. Shared by the initial AppLock detection AND by
    ``WindowManager.retry_app_lock()`` (AppLockOverlay "Tekrar Dene").
    """
    from app.device.deep_navigator import find_task_id_for_package

    alive = is_alive or (lambda: True)
    loop = asyncio.get_event_loop()

    def note(state: str | None) -> None:
        if session is not None:
            session.applock = state

    def window_display() -> str:
        return str((display_of() if display_of is not None else None) or disp_id)

    with contextlib.suppress(Exception):
        await adb.shell("input keyevent KEYCODE_WAKEUP", serial=serial, timeout_s=1.0)

    if fresh and not holds_the_line(pkg_name):
        wlog.info("🔁 [KİLİT: YENİDEN İSTE] %s zorla durduruluyor; taze başlatma kilit sorusunu yeniden tetikler", pkg_name)
        with contextlib.suppress(Exception):
            await adb.shell(f"am force-stop {shlex.quote(pkg_name)}", serial=serial, timeout_s=2.0)
        await asyncio.sleep(0.4)
        if not alive():
            return False

    if fresh or on_phone:
        with contextlib.suppress(Exception):
            if await device_queries.close_app_lock(adb, serial, {window_display(), "0"}):
                wlog.info("🔁 [KİLİT: YENİDEN İSTE] eski kilit sayfası kapatıldı; yenisi parmak izini yeniden soracak")

    # The watcher may have announced this very lock a moment ago (its event comes first): one lock is announced once.
    if getattr(session, "applock", None) != "waiting":
        note("waiting")
        await events.emit(
            "app_lock_pending",
            package=pkg_name,
            window_id=win_id,
            display_id=str(disp_id),
        )

    if fresh:
        # The retry starts the app where its window is: the lock asks there, as it did the first time.
        target = window_display()
        try:
            # Full screen, as the window's display shows it (a VD start may otherwise come up as a small freeform window).
            out = await android_shell.bring_to_front(adb, serial, pkg_name, target, windowing_mode=1, timeout_s=3.0)
            wlog.info("🔁 [KİLİT: YENİDEN İSTE] %s Display %s üzerinde taze başlatıldı (%s)", pkg_name, target, (out or "").strip()[:120])
        except Exception as exc:  # noqa: BLE001 — the watch below still decides; the user is told by its outcome
            wlog.warning("🔁 [KİLİT: YENİDEN İSTE] %s Display %s üzerinde başlatılamadı: %s", pkg_name, target, exc)
    elif on_phone:
        # Not with `monkey`: when it finishes it releases the phone's rotation lock (WindowManager.thawRotation), which switched the
        # user's auto-rotate on after every such start (device log 2026-12-20).
        wlog.info("📱 [KİLİT: TELEFONDA] %s için kilit sayfası telefon ekranına alınıyor (şifre girişi)", pkg_name)
        with contextlib.suppress(Exception):
            await android_shell.bring_to_front(adb, serial, pkg_name, 0, windowing_mode=1, timeout_s=3.0)
    else:
        # Asked somewhere else (the app was already on the phone)? Then bring it to the window; a lock that is up there is left alone.
        with contextlib.suppress(Exception):
            target = window_display()
            if await device_queries.lock_state_on_display(adb, serial, target, pkg_name, timeout_s=1.5) is None:
                await android_shell.bring_to_front(adb, serial, pkg_name, target, windowing_mode=1, timeout_s=3.0)
    # Without the lock seen yet, "the lock went away" is only believed after this long: a force-stopped app starts cold.
    unseen_grace_s = 6.0 if fresh else 4.0

    outcome = "timeout"
    seen_locked = False
    other_streak = 0
    last_state: str | None = None
    start_time = loop.time()
    while (loop.time() - start_time) < timeout_s:
        if not alive():
            wlog.info("ℹ️ [KİLİT: DURDURULDU] %s penceresi kapandı ya da yeni deneme başladı — bildirim yok", pkg_name)
            return False

        # Hızlı yol YALNIZCA uyandırma ipucu: karar her zaman odak denetiminden çıkar (olay tek başına
        # "açıldı" DEMEZ — uygulama kilitten ÖNCE kısa süre odak alabilir).
        with contextlib.suppress(asyncio.TimeoutError):
            await events.wait_for(
                "device_task_focused",
                predicate=lambda d: d.get("package") == pkg_name,
                timeout=0.5,
            )
        if not alive():
            return False

        try:
            curr_focus = await device_queries.focus_text(adb, serial, timeout_s=1.5)
        except Exception as exc:  # noqa: BLE001 — a lost shell is not a verdict
            # Unlocking (and locking) restarts the phone's adbd: the shell is offline for a moment and the supervisor
            # reconnects and rebuilds the window. The old waiter died here ("device offline"), nothing ever closed the overlay and
            # the user had to press "Kilidi açtım" by hand. Keep watching; the timeout still decides if the phone never answers.
            wlog.debug("[KİLİT: YOKLAMA] %s odak okunamadı (%s) — izlemeye devam", pkg_name, exc)
            await asyncio.sleep(0.5)
            continue
        if not (curr_focus or "").strip():
            continue  # okuma başarısız/boş: karar verme
        state = classify_focus(curr_focus, pkg_name)
        if state == "other":
            # The focus is the phone's, not the window's: it can move to the launcher on Display 0 while the lock still waits on
            # the window's display (field log 2026-12-13, display 84: "cancelled" twice while AppLockActivity stayed visible there,
            # so "Kilidi yeniden iste" never seemed to work). The window's own display has the last word.
            here = (display_of() if display_of is not None else None) or disp_id
            if here and str(here) != "0":
                with contextlib.suppress(Exception):
                    on_display = await device_queries.lock_state_on_display(adb, serial, str(here), pkg_name, timeout_s=1.5)
                    if on_display is not None:
                        state = on_display
                        curr_focus = f"{curr_focus.strip()} (Display {here}: {on_display})"
            if state == "other" and on_phone:
                # Asked on the phone: its page may stand behind something else for a moment (a call, the notification shade, the home
                # screen). As long as it is there the user can still answer it.
                with contextlib.suppress(Exception):
                    if await device_queries.app_lock_page_on(adb, serial, "0"):
                        state = "locked"
        wlog.debug("[KİLİT: YOKLAMA] %s odak=%s durum=%s", pkg_name, curr_focus.strip()[:120], state)
        if state != last_state:
            wlog.info(
                "[KİLİT: DURUM] %s %s → %s (%.1f sn, odak=%s)",
                pkg_name, last_state or "başlangıç", state, loop.time() - start_time, curr_focus.strip()[:100],
            )
            last_state = state

        if state == "locked":
            seen_locked = True
            other_streak = 0
            continue
        if state == "unlocked":
            outcome = "unlocked"
            break
        # "other": kilit ekranı gitti ama uygulama da yok. Geçici geçişleri (biyometrik sonrası) elemek için
        # art arda 3 yoklama ve (kilit görüldüyse VEYA kilit hiç görülmeden bekleme payı geçtiyse) iptal say.
        other_streak += 1
        if other_streak >= 3 and (seen_locked or (loop.time() - start_time) > unseen_grace_s):
            outcome = "cancelled"
            break

    if not alive():
        return False

    if outcome == "timeout" and not on_phone:
        on_display = None
        with contextlib.suppress(Exception):
            on_display = await device_queries.lock_state_on_display(adb, serial, window_display(), pkg_name, timeout_s=1.5)
        if on_display == "locked":
            wlog.info("🔒 [KİLİT: BEKLİYOR] %s kilidi pencerede duruyor — bundan sonrasını olaylar izliyor", pkg_name)
            return False
        if on_display == "unlocked":
            outcome = "unlocked"

    if outcome == "unlocked":
        # After a successful unlock the OEM AppLock hands the ORIGINAL intent back to the app by itself — the conversation of
        # the notification that was tapped, a deep link — so the task already stands where the user wanted. Starting the
        # app's launcher entry again (`am start -n .Main`, scrcpy START_APP) would reset that task to its home page (field
        # log 2026-10-16, WhatsApp: Conversation → HomeActivity). A task that exists is therefore only MOVED / RAISED by
        # id; the launcher start remains for the case where the app has no task at all.
        # The window may stand on ANOTHER display than the one this waiter started with: unlocking restarts the phone's adbd and
        # the supervisor rebuilds the window on a new virtual display (field log 2026-10-16: 76 → 77).
        disp_id = window_display()
        on_target = False
        try:
            target_display = str(disp_id)
            target_task_id = await find_task_id_for_package(adb, pkg_name, display_id=target_display, serial=serial)
            on_target = bool(target_task_id)
            if not target_task_id:
                target_task_id = await find_task_id_for_package(adb, pkg_name, display_id="0", serial=serial)
            if not target_task_id:
                target_task_id = await find_task_id_for_package(adb, pkg_name, serial=serial)

            raised = False
            if target_task_id:
                if on_target:
                    wlog.info("🔓 [KİLİT AÇILDI!] %s (task %s) zaten Display %s üzerinde — yeniden başlatılmadan öne alınıyor", pkg_name, target_task_id, disp_id)
                else:
                    wlog.info("🔓 [KİLİT AÇILDI!] %s için Task %s Display 0'dan Display %s'ye taşınıyor (@ %d DPI)", pkg_name, target_task_id, disp_id, p1_dpi)
                    with contextlib.suppress(Exception):
                        await move_task_to_display(adb, target_task_id, disp_id, serial=serial, daemon=daemon)
                    # It may arrive with the mode it requested on the phone (freeform): fullscreen on a VD window's display.
                    await land_fullscreen(adb, serial, pkg_name, disp_id, task_id=target_task_id, daemon=daemon, wlog=wlog)
                with contextlib.suppress(Exception):
                    raised = bool(daemon is not None and await daemon.reorder_task(target_task_id, front=True))
            else:
                wlog.info("🔓 [KİLİT AÇILDI!] %s kilit ekranı aşıldı, görevi bulunamadı; Display %s üzerinde başlatılıyor", pkg_name, disp_id)

            if not raised:
                # An older jar (no `task_reorder`) or no task at all: the launcher start is the only way left to bring it up.
                # A task that EXISTS is raised on the activity it is showing (its `top`), not on the app's launcher activity: that intent
                # would send e.g. Medium back to its home screen. No task → there is nothing to preserve, the launcher start is right.
                top: str | None = None
                if target_task_id and daemon is not None:
                    with contextlib.suppress(Exception):
                        info = await daemon.task_info(target_task_id)
                        top = info.get("top") if isinstance(info, dict) and isinstance(info.get("top"), str) else None
                with contextlib.suppress(Exception):
                    await android_shell.bring_to_front(adb, serial, pkg_name, disp_id, component=top, reorder_only=bool(top))
                if sockets and sockets.control:
                    with contextlib.suppress(Exception):
                        await sockets.control.send(serialize_start_app(pkg_name))

        except Exception as exc:  # noqa: BLE001 — the overlay must never be left waiting on a verdict that will not come
            wlog.warning("⚠️ [KİLİT: AÇILDI AMA DEVİR BAŞARISIZ] %s: %s", pkg_name, exc)
            if alive():
                note("cancelled")
                await events.emit(
                    "app_lock_cancelled", package=pkg_name, window_id=win_id, display_id=str(disp_id),
                    reason="handover_failed",  # it was unlocked, but the app could not be brought into the window
                )
            return False

        if not alive():
            return False
        note(None)
        await events.emit("app_lock_resolved", package=pkg_name, window_id=win_id, display_id=str(disp_id), dynamic=on_target)
        await asyncio.sleep(0.3)
        return True

    if outcome == "cancelled":
        wlog.info("🚫 [KİLİT İPTAL EDİLDİ] %s için kilit ekranı kapatıldı ama uygulama açılmadı (jest/ana ekran)", pkg_name)
        note("cancelled")
        await events.emit(
            "app_lock_cancelled", package=pkg_name, window_id=win_id, display_id=str(disp_id),
        )
        return False

    wlog.info("⏳ [KİLİT ZAMAN AŞIMI] %s için kilit açılmadı.", pkg_name)
    note("timeout")
    await events.emit("app_lock_timeout", package=pkg_name, window_id=win_id, display_id=str(disp_id))
    return False


async def _start_in_window(sockets: ScrcpySockets, pkg_name: str, wlog: logging.LoggerAdapter) -> None:
    """Asks the scrcpy server to start the app on the window's display (the cold-start path)."""
    if sockets.control is None:
        return
    wlog.info("🚀 [PENCERE AÇILIŞI] %s taşınacak görev bulunamadı — pencerede başlatılıyor", pkg_name)
    with contextlib.suppress(Exception):
        await sockets.control.send(serialize_start_app(pkg_name))


async def _launch_if_not_moved(
    adb: Adb, sockets: ScrcpySockets, serial: str, pkg_name: str, disp_id: str, wlog: logging.LoggerAdapter,
) -> None:
    """After a task move the app's task must be on the window's display. If it is not (the phone refused the move) the app is
    started there, so a window never opens onto a blank display."""
    from app.device.deep_navigator import find_task_id_for_package
    with contextlib.suppress(Exception):
        if await find_task_id_for_package(adb, pkg_name, display_id=disp_id, serial=serial):
            return
    await _start_in_window(sockets, pkg_name, wlog)


async def _watch_browser_tabs(adb: Adb, serial: str, pkg_name: str, wlog: logging.LoggerAdapter,
                              width: int | None = None, height: int | None = None, dpi: int | None = None) -> None:
    """Starts the window's tab watcher when ``pkg_name`` is a DevTools browser. The window's size decides the site its tabs get (a phone-sized
    window the mobile site, a tablet / DeX one the desktop site) and ``dpi`` gives them the window's real scale (Chrome would otherwise run them
    at x1.2 of it). Never raises, never holds the window up."""
    try:
        from .cdp_refresh import start_window_watcher
        from .web_inspector import inspect_app_runtime
        profile = await asyncio.wait_for(inspect_app_runtime(adb, serial, pkg_name), timeout=3.0)
        if profile.is_browser_cdp and profile.cdp_socket:
            start_window_watcher(adb, serial, profile.cdp_socket, pkg_name, width, height, dpi)
    except Exception as exc:  # noqa: BLE001 — a nicety: the window works without it
        wlog.debug("[CDP_WATCHER] pencere kipi izleyicisi başlatılamadı: %s", exc)


async def coordinate_window_lifecycle(
    *,
    adb: Adb,
    events: EventBus,
    sessions: dict[str, WindowSession],
    serial: str,
    sockets: ScrcpySockets,
    wlog: logging.LoggerAdapter,
    pkg_name: str,
    target_server: ScrcpyServer,
    win_id: str,
    p1_dpi: int,
    p2_dpi: int,
    stealth_active: bool,
    auto_start: bool,
    server_launched_app: bool = True,
    daemon: Any = None,
    lock: asyncio.Lock | None = None,
    density: Any = None,
    density_before: Any = None,
    continuity: Any = None,
) -> None:
    """``server_launched_app``: the scrcpy server was told to start the app (nothing to move). False: the app already ran on
    the phone and THIS function moves its task onto the window — and starts it itself if that move did not take place."""
    page: Any = None   # the watch page the app was on when it was moved off the phone (playback_continuity.capture_page)
    playing: Any = None   # the app's PLAYING video when it was moved (playback_continuity.capture): resumed if the move paused it
    try:
        # The server reports its display id in its own log ("New display: …(id=N)"); the daemon's display_added event
        # is the second source for a late line (single candidate only). Never a guess from `dumpsys display`.
        disp_id = await target_server.wait_for_display_id()

        sess = sessions.get(win_id)
        if sess and disp_id:
            sess.state.display_id = str(disp_id)

        if not is_virtual_display_id(disp_id):
            wlog.error("❌ [STEALTH DPI HATA] display_id 3.75s içinde tespit edilemedi! Faz 2 (DPI %d) uygulanamıyor.", p2_dpi)
            if stealth_active:
                await events.emit("vd_phase", window_id=win_id, package=pkg_name, phase="live", target_dpi=p2_dpi)
            return

        wlog.info("🎯 [STEALTH DPI] display_id=%s tespit edildi (Faz 1 DPI=%d, Hedef Faz 2 DPI=%d)", disp_id, p1_dpi, p2_dpi)

        # Pencere sabit boyutlu bir kutu: dikey isteyen uygulama (YouTube) ekranı döndürüp görüntüyü yatay pencerede dar bir şeride
        # sıkıştırmasın. Ekran başına bir ayar; ekranla birlikte gider.
        if await android_shell.ignore_orientation_requests(adb, serial, disp_id):
            wlog.debug("[Orientation] display=%s yön istekleri yok sayılıyor", disp_id)

        from app.device.deep_navigator import find_task_id_for_package

        # Yoğunluk uzlaştırma için: yoğunluğu değiştiren SON adımdan hemen önceki cihaz saati (density_reconciler.mark).
        # Uygulamanın bundan sonra kendini yeniden kurması "uyum sağladı" kanıtıdır.
        warm = density is not None and getattr(density_before, "identity", None) is not None
        changed_at: float | None = None

        task_id: str | None = None
        is_app_lock_flow = False
        # 1. Check if Android OEM AppLock intercepted the launch
        if auto_start:
            is_app_lock = False
            for _ in range(3):
                focus_raw = await device_queries.focus_text(adb, serial, timeout_s=1.5)
                if android_shell.is_app_lock(focus_raw):
                    is_app_lock = True
                    break
                await asyncio.sleep(0.15)

            if is_app_lock:
                is_app_lock_flow = True
                wlog.info("🔒 [UYGULAMA KİLİDİ DEVREDE] %s için AppLock algılandı. PC ekranı ve telefon uyarılıyor...", pkg_name)
                if warm:
                    changed_at = await density.mark()  # the move onto the window happens inside, after the unlock
                await wait_for_app_lock_unlock(
                    session=sessions.get(win_id),
                    adb=adb,
                    events=events,
                    serial=serial,
                    sockets=sockets,
                    wlog=wlog,
                    pkg_name=pkg_name,
                    win_id=win_id,
                    disp_id=str(disp_id),
                    p1_dpi=p1_dpi,
                    daemon=daemon,
                    is_alive=applock_alive_probe(sessions, win_id),
                    display_of=applock_display_probe(sessions, win_id),
                )
            else:
                task_id = await find_task_id_for_package(adb, pkg_name, display_id="0", serial=serial)
                if task_id:
                    wlog.info("🚚 [PENCERE GÖREV IŞINLAMA] %s için Task %s Display 0'dan Display %s'ye taşınıyor (@ %d DPI)", pkg_name, task_id, disp_id, p1_dpi)
                    if continuity is not None:   # paused or playing: the rebuild after the move is what loses a watch page
                        with contextlib.suppress(Exception):
                            page = await continuity.capture_page(pkg_name)
                        with contextlib.suppress(Exception):
                            playing = await continuity.capture(pkg_name)
                    if warm:
                        changed_at = await density.mark()
                    with contextlib.suppress(Exception):
                        await move_task_to_display(adb, task_id, disp_id, serial=serial, daemon=daemon)
                    if not server_launched_app:
                        await _launch_if_not_moved(adb, sockets, serial, pkg_name, str(disp_id), wlog)
                    # Telefonda serbest pencere olarak açılmış görev aynı kipi taşır: VD penceresinde tam ekran olmalı.
                    await land_fullscreen(adb, serial, pkg_name, disp_id, task_id=task_id, daemon=daemon, wlog=wlog)
                    # Sanal display üzerinde görevi öne çıkar ve resume ettir
                    with contextlib.suppress(Exception):
                        await android_shell.bring_task_to_front(adb, serial, pkg_name, disp_id, task_id=task_id, daemon=daemon)
                    # Display 0 ve sanal display aynı DPI'da (520 DPI) olduğundan Chrome reflow ve scroll kaybı yaşamaz
                    await asyncio.sleep(0.4)
                else:
                    if not server_launched_app:        # the task vanished between the open and here: nothing was started
                        await _start_in_window(sockets, pkg_name, wlog)
                    # Cold start: uygulamanın ayağa kalkması için kısa bir süre
                    await asyncio.sleep(0.3)
        else:
            await asyncio.sleep(0.3)

        # 2. Phase 2: Stealth DPI Geçişi (fiziksel DPI -> hedef DPI) — pencere yaşam döngüsü kilidi altında. Arada bir
        # resize (açılışın hemen ardından gelen otomatik resize) yoğunluğu devraldıysa — canlı DPI yazdı ya da VD'yi
        # yeniden kurdu — açılış anındaki hedefle ÜSTÜNE YAZILMAZ.
        if stealth_active and p1_dpi != p2_dpi:
            async with lock or contextlib.nullcontext():
                sess = sessions.get(win_id)
                if sess is not None and sess.server is target_server and sess.dpi == p2_dpi:
                    wlog.info("🎯 [STEALTH DPI PHASE 2] Display %s geçişi uygulanıyor: %d DPI -> %d DPI", disp_id, p1_dpi, p2_dpi)
                    if warm:
                        # The move above happened at the phone's density (a size-only change a relaunch may already have
                        # answered under 520): the density change the app must adapt to is THIS write.
                        changed_at = await density.mark()
                    try:
                        path = await android_shell.set_display_density(adb, serial, disp_id, p2_dpi, daemon=daemon)
                        wlog.info("🎯 [STEALTH DPI PHASE 2] Display %s -> %d DPI uygulandı (%s)", disp_id, p2_dpi, path)
                    except Exception as exc:
                        wlog.error("❌ [STEALTH DPI PHASE 2] density uygulanamadı: %s", exc, exc_info=True)
                elif sess is not None:
                    wlog.info("🎯 [STEALTH DPI PHASE 2] atlandı: yoğunluğu arada bir resize devraldı (dpi=%d)", sess.dpi)
                if sess is not None:
                    sess.state.stealth_phase = False
            await asyncio.sleep(0.3)

        # 3. Yoğunluk uzlaştırma (density_reconciler.py). Açılıştan ÖNCE canlı bir uygulama süreci vardıysa o süreç telefonun
        #    yoğunluğunda doğmuştur ve az önce pencerenin yoğunluğuna taşındı. Chrome bunu kendisi karşılar, YouTube gibi
        #    uygulamalar arayüzünü doğum yoğunluğunda dondurur; ikisi manifest'ten ayırt edilemez. Süreç kimliği aynıysa
        #    (arada yeniden doğmadıysa) durum korunarak yeniden başlatılır ve kimliğin gerçekten değiştiği DOĞRULANIR.
        #    Kaplama (vd_phase) bu süre boyunca açık kalır: kullanıcı yarım yenilenmiş bir uygulama görmez.
        if warm:
            try:
                process_dpi = p1_dpi if stealth_active else await android_shell.phone_density(adb, serial)
                if process_dpi != p2_dpi:  # unread (None) counts as a change: the reconciler verifies the adaptation
                    outcome = await density.settle(
                        pkg_name, before=density_before, display=str(disp_id), reason="open", changed_at=changed_at,
                    )
                    wlog.info("🔄 [DENSITY] %s: %s → %d DPI uzlaştırma sonucu = %s%s", pkg_name, process_dpi or "?", p2_dpi,
                              outcome.action, f" ({outcome.detail})" if outcome.detail else "")
            except Exception as exc:  # noqa: BLE001 — uzlaştırma hatası pencere açılışını asla bozmaz
                wlog.warning("⚠️ [DENSITY] %s uzlaştırma hatası: %s", pkg_name, exc)

        # 4. Live fazına geçiş bildirimi
        if stealth_active:
            wlog.info("✨ [STEALTH DPI TAMAMLANDI] %s penceresi 'live' fazına geçirildi (DPI=%d)", pkg_name, p2_dpi)
            await events.emit(
                "vd_phase",
                window_id=win_id,
                package=pkg_name,
                phase="live",
                final_dpi=p2_dpi,
                physical_dpi=p1_dpi,
            )

        # 4b. A browser in a window: its tabs follow the WINDOW's mode (desktop site) for as long as the window lives — a tab the phone
        #     loaded as the mobile site is switched (video and scroll kept), new tabs start as desktop (cdp_refresh watcher).
        if auto_start and not is_app_lock_flow:
            window = sessions.get(win_id)
            await _watch_browser_tabs(
                adb, serial, pkg_name, wlog,
                getattr(window, "target_display_w", None), getattr(window, "target_display_h", None), p2_dpi,
            )

        # 5. The app was rebuilt by the move (and maybe restarted by the density settle): if it is no longer on the watch page it
        #    was on, that page is reopened where it was — paused when it was paused. After 'live': the window is already usable.
        outcome = "skipped"
        if page is not None and continuity is not None:
            outcome = await continuity.repair_page(page, disp_id)
            wlog.info("▶ [SÜREKLİLİK] %s sayfa onarımı: %s", pkg_name, outcome)
        # 6. The page is right but the rebuild stopped the video that was playing: it goes on from where it stopped (a page that was
        #    reopened is already playing; a video that kept playing is left alone).
        if playing is not None and continuity is not None and outcome != "reopened":
            result = await continuity.restore(playing, disp_id)
            wlog.info("▶ [SÜREKLİLİK] %s oynatma devamı: %s", pkg_name, result)
    except Exception as exc:
        wlog.error("❌ [STEALTH COORDINATION KRİTİK HATA] %s: %s", pkg_name, exc, exc_info=True)
        if stealth_active:
            with contextlib.suppress(Exception):
                await events.emit("vd_phase", window_id=win_id, package=pkg_name, phase="live", target_dpi=p2_dpi)
    finally:
        # On every way out (no display id, an error half way): a window left "preparing" is never judged "closed on the phone".
        sess = sessions.get(win_id)
        if stealth_active and sess is not None:
            sess.state.stealth_phase = False
