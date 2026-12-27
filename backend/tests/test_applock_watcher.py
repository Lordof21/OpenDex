"""Pencere açıkken yeniden sorulan uygulama kilidi (saha: 2026-10-26 19:31, Chrome yeniden kurulunca AppLockActivity sanal ekranda)."""
from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from app.windows import applock_watcher
from app.windows.applock_watcher import AppLockWatcher

LOCK = dict(package="com.miui.securitycenter", activity="com.miui.applicationlock.AppLockActivity")


class _Events:
    def __init__(self):
        self.emitted: list[tuple[str, dict]] = []
        self.handlers: dict[str, list] = {}

    def on(self, type_, cb):
        self.handlers.setdefault(type_, []).append(cb)
        return lambda: self.handlers[type_].remove(cb)

    async def emit(self, type_, **payload):
        self.emitted.append((type_, payload))


def _session(wid="w1", pkg="com.android.chrome", display="218", waiter=None):
    return SimpleNamespace(state=SimpleNamespace(window_id=wid, package=pkg, display_id=display), applock_task=waiter)


def _watcher(*sessions):
    events = _Events()
    table = {s.state.window_id: s for s in sessions}
    return AppLockWatcher(events, table), events, table


async def _focus(w, display, package, activity="x.Main"):
    await w.on_task_focused(display_id=display, package=package, activity=activity, task_id=1)


@pytest.mark.asyncio
async def test_registers_on_pushed_events_only():
    w, events, _ = _watcher(_session())
    w.start()
    assert list(events.handlers) == ["device_task_focused", "device_states_update", "app_lock_pending", "device_tasks_update"]
    assert w._following is None                                    # kilit yokken yoklama / zamanlayıcı yok


@pytest.mark.asyncio
async def test_a_lock_on_the_windows_display_shows_the_overlay_once():
    w, events, _ = _watcher(_session())
    await _focus(w, 218, **LOCK)
    await _focus(w, 218, **LOCK)                                   # aynı kilit için tekrar gelen olay yeni bildirim üretmez
    assert [t for t, _ in events.emitted] == ["app_lock_pending"]
    payload = events.emitted[0][1]
    assert payload["window_id"] == "w1" and payload["package"] == "com.android.chrome" and payload["dynamic"] is True


@pytest.mark.asyncio
async def test_the_app_coming_back_to_its_display_resolves_it():
    w, events, _ = _watcher(_session())
    await _focus(w, 218, **LOCK)
    await _focus(w, 218, "com.android.chrome", "com.google.android.apps.chrome.Main")
    assert [t for t, _ in events.emitted] == ["app_lock_pending", "app_lock_resolved"]
    assert events.emitted[1][1]["dynamic"] is True
    await _focus(w, 218, "com.android.chrome")                     # bitti: tekrar "açıldı" denmez
    assert len(events.emitted) == 2


@pytest.mark.asyncio
async def test_something_else_coming_up_cancels_it():
    w, events, _ = _watcher(_session())
    await _focus(w, 218, **LOCK)
    await _focus(w, 218, "com.miui.home", "com.miui.home.launcher.Launcher")
    assert [t for t, _ in events.emitted] == ["app_lock_pending", "app_lock_cancelled"]


@pytest.mark.asyncio
async def test_a_focus_without_a_prior_lock_says_nothing():
    w, events, _ = _watcher(_session())
    await _focus(w, 218, "com.android.chrome")
    await _focus(w, 0, **LOCK)                                     # fiziksel ekran: pencerelerin değil
    await _focus(w, 999, **LOCK)                                   # hiçbir pencerenin ekranı değil
    assert events.emitted == []


@pytest.mark.asyncio
async def test_a_running_waiter_owns_the_lock():
    session = _session()
    session.applock_waiters = 1                                    # açılış, bildirim ya da "Tekrar dene" bekleyicisi
    w, events, _ = _watcher(session)
    await _focus(w, 218, **LOCK)
    assert events.emitted == []


@pytest.mark.asyncio
async def test_a_lock_the_waiter_left_standing_is_followed_to_its_end():
    """Saha 2026-12-23 22:55:05: bekleyicinin süresi doldu, kilit 2 sn sonra açıldı."""
    session = _session()
    session.applock = "waiting"
    w, events, _ = _watcher(session)
    await _focus(w, 218, "com.android.chrome")
    assert [t for t, _ in events.emitted] == ["app_lock_resolved"] and session.applock is None


@pytest.mark.asyncio
async def test_a_lock_that_comes_back_after_a_cancel_is_announced_again():
    """Saha 2026-12-23 22:54:31: iptalden sonra aynı pencerede yeniden sorulan kilit hiç haber verilmedi."""
    w, events, _ = _watcher(_session())
    await _focus(w, 218, **LOCK)
    await _focus(w, 218, "com.miui.home", "com.miui.home.launcher.Launcher")
    await _focus(w, 218, **LOCK)
    assert [t for t, _ in events.emitted] == ["app_lock_pending", "app_lock_cancelled", "app_lock_pending"]


@pytest.mark.asyncio
async def test_two_windows_are_told_apart_by_their_display():
    w, events, _ = _watcher(_session("w1", "com.android.chrome", "218"), _session("w2", "com.whatsapp", "219"))
    await _focus(w, 219, **LOCK)
    assert events.emitted[0][1]["window_id"] == "w2" and events.emitted[0][1]["package"] == "com.whatsapp"


@pytest.mark.asyncio
async def test_a_closed_window_forgets_its_lock():
    w, events, table = _watcher(_session())
    await _focus(w, 218, **LOCK)
    table.clear()                                                  # pencere kapandı
    await _focus(w, 218, "com.android.chrome")
    assert [t for t, _ in events.emitted] == ["app_lock_pending"]  # kapanmış pencere için "açıldı" denmez


@pytest.mark.asyncio
async def test_the_phones_lock_list_is_read_when_the_phone_locks_and_only_then():
    """Only an app behind the phone's app lock asks again after the screen lock: only its window gets the "phone is locked" card."""
    asked = []

    class _Daemon:
        async def app_locks(self, packages):
            asked.append(packages)
            return {"com.android.chrome": True, "com.android.vending": False}      # com.other: unreadable

    sessions = [_session("w1"), _session("w2", "com.android.vending", "219"), _session("w3", "com.other", "220")]
    for s in sessions:
        s.state.app_lock_enabled = None
    events = _Events()
    w = AppLockWatcher(events, {s.state.window_id: s for s in sessions}, lambda: _Daemon())

    await w.on_states(states={"wifi": True})
    await w.on_states(states={"phone_locked": False})
    w.on_sessions_changed()
    assert w._refresh.task is None and asked == []

    await w.on_states(states={"phone_locked": True})
    await w._refresh.task
    assert asked == [["com.android.chrome", "com.android.vending", "com.other"]]
    assert [s.state.app_lock_enabled for s in sessions] == [True, False, None]
    assert [(t, p["window_id"], p["enabled"]) for t, p in events.emitted] == [("window_app_lock", "w1", True), ("window_app_lock", "w2", False)]

    w.on_sessions_changed()                                        # a window opened while locked: asked again, nothing new to tell
    await w._refresh.task
    assert len(asked) == 2 and len(events.emitted) == 2


# --- the lock goes without any event (device 2026-12-27 12:26 and 12:28): its activity lies in the app's own task

LOCK_TOP = "com.miui.securitycenter/com.miui.applicationlock.AppLockActivity"
CHROME_TOP = "com.android.chrome/com.google.android.apps.chrome.Main"


class _Phone:
    """What stands on each display, topmost first, as the daemon reads it."""

    def __init__(self, *tasks):
        self.tasks = [dict(task=i, display=d, visible=v, top=t) for i, (d, v, t) in enumerate(tasks)]
        self.asked = 0

    async def top_activities(self):
        self.asked += 1
        return self.tasks


def _locked(phone, waiters=0):
    session = _session()
    session.applock, session.applock_waiters = "waiting", waiters
    events = _Events()
    return AppLockWatcher(events, {"w1": session}, lambda: phone), events, session


@pytest.mark.asyncio
async def test_the_layer_goes_though_the_phones_own_screen_has_the_focus():
    w, events, session = _locked(_Phone((0, True, "com.opendex.phone/.MainActivity"), (218, True, CHROME_TOP)))
    await w.look_at_locks()
    assert [t for t, _ in events.emitted] == ["app_lock_resolved"] and session.applock is None


@pytest.mark.asyncio
@pytest.mark.parametrize("tasks", [
    [(218, True, LOCK_TOP)],                                       # the lock is still asked
    [(218, True, LOCK_TOP), (218, True, CHROME_TOP)],              # in a task of its own, the app under it
    [(218, False, CHROME_TOP)],                                    # nothing visible yet
    [(218, True, "com.miui.home/.Launcher")],                      # passing by: only a real focus change cancels
    [(219, True, CHROME_TOP)],                                     # another window's display
    [(218, True, None)],
    [],                                                            # the phone could not be read
])
async def test_the_layer_stays_while_the_app_is_not_back(tasks):
    w, events, session = _locked(_Phone(*tasks))
    await w.look_at_locks()
    assert events.emitted == [] and session.applock == "waiting"


@pytest.mark.asyncio
async def test_a_waiter_that_owns_the_lock_is_not_overtaken():
    w, events, session = _locked(_Phone((218, True, CHROME_TOP)), waiters=1)
    await w.look_at_locks()
    assert events.emitted == [] and session.applock == "waiting"


@pytest.mark.asyncio
async def test_the_phone_is_asked_until_the_lock_is_gone_and_not_after(monkeypatch):
    monkeypatch.setattr(applock_watcher, "LOOK_S", 0.001)
    phone = _Phone((218, True, LOCK_TOP))
    w, events, _ = _locked(phone)
    await w.on_lock_pending()
    following = w._following
    await w.on_lock_pending()
    assert w._following is following, "one look at a time"
    while phone.asked < 3:
        await asyncio.sleep(0.001)
    phone.tasks[0]["top"] = CHROME_TOP
    await asyncio.wait_for(following, 2)
    asked = phone.asked
    await asyncio.sleep(0.01)
    assert phone.asked == asked and [t for t, _ in events.emitted] == ["app_lock_resolved"]


# ---------------------------------------------------------------- the lock page of a window that is gone (device 2026-12-27)

async def _lock_reaches_the_phone(monkeypatch, *, package=LOCK["package"], window_gone=True):
    monkeypatch.setattr(applock_watcher, "LOOK_S", 0)
    session = _session(display="608")
    table = {"w1": session}
    closed: list[int] = []

    async def close(task_id):
        closed.append(task_id)

    w = AppLockWatcher(_Events(), table, close_task=close)
    await w.on_task_focused(display_id=608, task_id=6332, **LOCK)
    if window_gone:
        table.clear()
    for _ in range(2):                                             # the snapshot is pushed again and again
        await w.on_tasks(tasks=[{"id": 6332, "display": 0, "visible": True, "package": package}, {"id": 7, "display": 0, "package": "a.b"}])
    await asyncio.sleep(0.05)
    return closed


@pytest.mark.asyncio
async def test_a_lock_page_left_on_the_phone_by_a_closed_window_is_closed_once(monkeypatch):
    assert await _lock_reaches_the_phone(monkeypatch) == [6332]


@pytest.mark.asyncio
async def test_a_lock_page_is_left_alone_while_its_window_lives(monkeypatch):
    assert await _lock_reaches_the_phone(monkeypatch, window_gone=False) == []


@pytest.mark.asyncio
async def test_a_lock_inside_the_apps_own_task_is_never_closed(monkeypatch):
    assert await _lock_reaches_the_phone(monkeypatch, package="com.miui.notes") == []
