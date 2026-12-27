"""Uygulama kilidi, pencere AÇIKKEN de — kilidin gelişi olaydan, gidişi ayrıca ekranın kendisinden öğrenilir.

Saha hatası (2026-10-26 19:31): pencere açıkken boyut/yoğunluk değişince Chrome kendini yeniden kurdu ve Xiaomi AppLock kilidi YENİDEN
sordu (sanal ekran 218'de `AppLockActivity`). Kilit katmanını yalnızca AÇILIŞ bekleyicisi (`wait_for_app_lock_unlock`) gösteriyordu ve o,
açılıştan sonra biter: pencere ~12 sn katmansız siyah kaldı.

Kilidin gelişi yoklanmaz: daemon'un zaten ittiği `device_task_focused` olayı (display_id + paket + etkinlik) dinlenir. Bir pencerenin
sanal ekranında kilit etkinliği odağa gelirse `app_lock_pending`, aynı ekranda uygulama geri gelirse `app_lock_resolved`, başka bir şey
(ana ekran…) gelirse `app_lock_cancelled` yayınlanır — arayüzdeki katman aynı olaylarla çalışır (`dynamic: true` = uygulama zaten
pencerede, aktarılacak bir şey yok). Bir bekleyici (açılış, bildirim, "Tekrar dene") çalışıyorsa o sahiptir; bu izleyici karışmaz.
Bekleyici, kilit pencerede hâlâ dururken süresini doldurursa devri buraya bırakır: kilidin durumu oturumdadır (`applock`).

Kilidin GİDİŞİ için olay yetmez (saha 2026-12-27 12:26, 12:28): kilit etkinliği uygulamanın kendi görevinde açılıp kapanır, Android aynı
görev içindeki değişikliği haber vermez, daemon'un 6 sn'lik emniyet okuması da yalnız ODAKTAKİ ekranı görür. Uygulama dönmüşken katman 3 sn,
odak telefonun ekranındaysa süresiz kalıyordu. Bu yüzden yalnız bir kilit beklenirken o ekranın en üstteki etkinliği sorulur (`_follow`).

Ayrıca: hangi pencerenin uygulaması telefonda uygulama kilidinin ARKASINDA? Telefonun ekran kilidi gelince yalnız onlar yeniden sorar;
kilitsiz uygulamanın penceresi çalışmaya devam eder, "telefonun kilitli" kartı ona gösterilmez. Liste telefondan okunur (`app_locks`)
ve yalnız gerektiğinde: ekran kilitlenince ve kilitliyken yeni pencere açılınca (kullanıcı listeyi arada değiştirmiş olabilir).

Son iş: penceresi giden kilit. Kilit sayfası çoğu zaman KENDİ görevidir; sanal ekran kapanınca Android onu telefonun ekranına bırakır.
Orada pencerenin küçük yoğunluğunda çizilmiş kalır (yazı 25 px, cihaz 2026-12-27) ve kullanıcının telefonda açmadığı bir uygulamayı sorar.
Kapatılır (`_close_left_behind`): hiçbir şeyin kilidi açılmaz, uygulama telefonda açılınca kilit baştan ve doğru boyda sorulur.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any
from collections.abc import Awaitable, Callable

from ..device import android_shell
from ..events import Coalescer, spawn_background

log = logging.getLogger(__name__)

LOOK_S = 0.4                 # while a lock is being answered: one Binder read in the daemon
LOOK_SLOWLY_S = 2.0          # the phone itself is locked, or nobody has answered for a while
ANSWERED_WITHIN_S = 60.0
LEFT_BEHIND_LOOKS = 12       # × LOOK_S: how long a lock that reached the phone waits for its window to be gone


class AppLockWatcher:
    def __init__(self, events: Any, sessions: Any, daemon_getter: Callable[[], Any] | None = None,
                 close_task: Callable[[int], Awaitable[Any]] | None = None) -> None:
        self._events = events
        self._sessions = sessions
        self._daemon = daemon_getter or (lambda: None)
        self._phone_locked = False
        self._following: asyncio.Task | None = None
        self._close_task = close_task
        self._window_locks: dict[int, tuple[str, str]] = {}   # lock page's task → (the window's display, the page's package)
        self._refresh = Coalescer(self.refresh_enabled, "app-lock-list")

    def start(self) -> Callable[[], None]:
        """Registers on the event bus; returns the unsubscribe."""
        offs = [
            self._events.on("device_task_focused", self.on_task_focused),
            self._events.on("device_states_update", self.on_states),
            self._events.on("app_lock_pending", self.on_lock_pending),
            self._events.on("device_tasks_update", self.on_tasks),
        ]

        def stop() -> None:
            for off in offs:
                off()

        return stop

    async def on_states(self, states: Any = None, **_: Any) -> None:
        locked = states.get("phone_locked") if isinstance(states, dict) else None
        if not isinstance(locked, bool) or locked == self._phone_locked:
            return
        self._phone_locked = locked
        if locked:
            self._refresh()

    def on_sessions_changed(self) -> None:
        """SessionTable listener: a window opened while the phone is locked has to know it too."""
        if self._phone_locked:
            self._refresh()

    async def refresh_enabled(self) -> None:
        states = [s.state for s in list(self._sessions.values()) if getattr(s, "state", None) is not None]
        read = getattr(self._daemon(), "app_locks", None)
        if not states or read is None:
            return
        locks = await read(sorted({st.package for st in states}))
        for st in states:
            enabled = (locks or {}).get(st.package)
            if enabled is None or st.app_lock_enabled == enabled:
                continue
            st.app_lock_enabled = enabled
            await self._events.emit("window_app_lock", window_id=st.window_id, package=st.package, enabled=enabled)

    async def on_lock_pending(self, **_: Any) -> None:
        """Whoever announced it (this watcher or a waiter): from now on the layer has to go when the lock does."""
        if self._following is None or self._following.done():
            self._following = spawn_background(self._follow(), name="app-lock-follow")

    async def on_tasks(self, tasks: Any = None, **_: Any) -> None:
        if not self._window_locks or not isinstance(tasks, list):
            return
        for task in tasks:
            seen = self._window_locks.get(task.get("id")) if isinstance(task, dict) else None
            # The page's package on the task itself: a lock standing INSIDE the app's own task goes with the app, and is not closed.
            if seen is None or str(task.get("display")) != "0" or task.get("package") != seen[1]:
                continue
            del self._window_locks[task["id"]]
            spawn_background(self._close_left_behind(task["id"], seen[0]), name=f"app-lock-left-{task['id']}")

    async def _close_left_behind(self, task_id: int, display: str) -> None:
        """While the window is still there the lock may have been brought to the phone to be answered: it is left alone."""
        for _ in range(LEFT_BEHIND_LOOKS):
            if self._session_on(display) is None:
                break
            await asyncio.sleep(LOOK_S)
        else:
            return
        if self._close_task is not None:
            log.info("🧹 [KİLİT: GERİDE KALAN] display %s kapandı, kilit sayfası (task=%s) telefonda kaldı — kapatılıyor", display, task_id)
            await self._close_task(task_id)

    def _waiting(self) -> list[Any]:
        return [s for s in list(self._sessions.values()) if getattr(s, "applock", None) == "waiting"]

    async def _follow(self) -> None:
        clock = asyncio.get_running_loop().time
        began = clock()
        while self._waiting():
            slow = self._phone_locked or clock() - began > ANSWERED_WITHIN_S
            await asyncio.sleep(LOOK_SLOWLY_S if slow else LOOK_S)
            await self.look_at_locks()

    async def look_at_locks(self) -> None:
        """Only the app's return is concluded here; a home screen that passes by for a moment is no cancelled lock."""
        waiting = self._waiting()
        read = getattr(self._daemon(), "top_activities", None)
        if not waiting or read is None:
            return
        top: dict[str, str] = {}                # display → its topmost visible activity (root tasks come top to bottom)
        for task in await read() or ():
            if task.get("visible") and task.get("top"):
                top.setdefault(str(task.get("display")), task["top"])
        for session in waiting:
            display = str(getattr(session.state, "display_id", "") or "")
            package, _, activity = top.get(display, "").partition("/")
            if package == session.state.package:
                await self.on_task_focused(display_id=display, package=package, activity=activity)

    def _session_on(self, display: str) -> Any | None:
        for session in list(self._sessions.values()):
            state = getattr(session, "state", None)
            if state is not None and str(getattr(state, "display_id", "") or "") == display:
                return session
        return None

    async def on_task_focused(self, display_id: Any = None, package: Any = None, activity: Any = None,
                              task_id: Any = None, **_: Any) -> None:
        display = str(display_id) if display_id is not None else ""
        if not display or display == "0":
            return
        session = self._session_on(display)
        if session is None:
            return
        if isinstance(task_id, int) and android_shell.is_app_lock(f"{package}/{activity}"):
            self._window_locks[task_id] = (display, str(package))
        wid = session.state.window_id
        pkg = session.state.package
        if getattr(session, "applock_waiters", 0):
            return                              # a waiter (open, notification, "Tekrar dene") owns this window's lock
        known = getattr(session, "applock", None)

        if android_shell.is_app_lock(f"{package}/{activity}"):
            if known == "waiting":
                return
            session.applock = "waiting"
            log.info("🔒 [KİLİT: SONRADAN] %s penceresinde (display %s) kilit yeniden soruldu — katman gösteriliyor", pkg, display)
            await self._events.emit(
                "app_lock_pending", package=pkg, window_id=wid, display_id=display, dynamic=True,
            )
            return

        if known is None:
            return
        if package == pkg:
            session.applock = None
            log.info("🔓 [KİLİT: SONRADAN AÇILDI] %s penceresi (display %s) kilit ekranından döndü", pkg, display)
            await self._events.emit("app_lock_resolved", package=pkg, window_id=wid, display_id=display, dynamic=True)
        elif known == "waiting":
            session.applock = "cancelled"
            log.info("🚫 [KİLİT: SONRADAN İPTAL] %s penceresinde kilit kapandı ama uygulama gelmedi (odak=%s)", pkg, package)
            await self._events.emit(
                "app_lock_cancelled", package=pkg, window_id=wid, display_id=display, dynamic=True,
            )
