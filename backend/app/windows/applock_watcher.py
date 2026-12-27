"""Uygulama kilidi, pencere AÇIKKEN de — olay güdümlü, yoklamasız.

Saha hatası (2026-10-26 19:31): pencere açıkken boyut/yoğunluk değişince Chrome kendini yeniden kurdu ve Xiaomi AppLock kilidi YENİDEN
sordu (sanal ekran 218'de `AppLockActivity`). Kilit katmanını yalnızca AÇILIŞ bekleyicisi (`wait_for_app_lock_unlock`) gösteriyordu ve o,
açılıştan sonra biter: pencere ~12 sn katmansız siyah kaldı.

Burada hiçbir şey yoklanmaz: daemon'un zaten ittiği `device_task_focused` olayı (display_id + paket + etkinlik) dinlenir. Bir pencerenin
sanal ekranında kilit etkinliği odağa gelirse `app_lock_pending`, aynı ekranda uygulama geri gelirse `app_lock_resolved`, başka bir şey
(ana ekran…) gelirse `app_lock_cancelled` yayınlanır — arayüzdeki katman aynı olaylarla çalışır (`dynamic: true` = uygulama zaten
pencerede, aktarılacak bir şey yok). Bir bekleyici (açılış, bildirim, "Tekrar dene") çalışıyorsa o sahiptir; bu izleyici karışmaz.
Bekleyici, kilit pencerede hâlâ dururken süresini doldurursa devri buraya bırakır: kilidin durumu oturumdadır (`applock`).

Ayrıca: hangi pencerenin uygulaması telefonda uygulama kilidinin ARKASINDA? Telefonun ekran kilidi gelince yalnız onlar yeniden sorar;
kilitsiz uygulamanın penceresi çalışmaya devam eder, "telefonun kilitli" kartı ona gösterilmez. Liste telefondan okunur (`app_locks`)
ve yalnız gerektiğinde: ekran kilitlenince ve kilitliyken yeni pencere açılınca (kullanıcı listeyi arada değiştirmiş olabilir).
"""
from __future__ import annotations

import logging
from typing import Any
from collections.abc import Callable

from ..device import android_shell
from ..events import Coalescer

log = logging.getLogger(__name__)



class AppLockWatcher:
    def __init__(self, events: Any, sessions: Any, daemon_getter: Callable[[], Any] | None = None) -> None:
        self._events = events
        self._sessions = sessions
        self._daemon = daemon_getter or (lambda: None)
        self._phone_locked = False
        self._refresh = Coalescer(self.refresh_enabled, "app-lock-list")

    def start(self) -> Callable[[], None]:
        """Registers on the event bus; returns the unsubscribe."""
        offs = [
            self._events.on("device_task_focused", self.on_task_focused),
            self._events.on("device_states_update", self.on_states),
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

    def _session_on(self, display: str) -> Any | None:
        for session in list(self._sessions.values()):
            state = getattr(session, "state", None)
            if state is not None and str(getattr(state, "display_id", "") or "") == display:
                return session
        return None

    async def on_task_focused(self, display_id: Any = None, package: Any = None, activity: Any = None, **_: Any) -> None:
        display = str(display_id) if display_id is not None else ""
        if not display or display == "0":
            return
        session = self._session_on(display)
        if session is None:
            return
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
