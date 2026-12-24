"""Uygulama kilidi durum makinesi.

Saha raporu: (a) kilidi jestle İPTAL edince sistem "kilit açıldı" sanıyordu, (b) "Tekrar dene" kilidi
yeniden sormuyordu, (c) kilit açılmadan pencere kapanınca yanlış "kilit açıldı" bildirimi geliyordu.
"""
from __future__ import annotations

import asyncio
import logging
from types import SimpleNamespace

import pytest

from app.windows import window_manager as wm_module
from app.windows.window_lifecycle_coordinator import (
    applock_alive_probe,
    classify_focus,
    wait_for_app_lock_unlock,
)
from app.windows.window_manager import WindowManager

PKG = "com.android.vending"

LOCK_FOCUS = "mCurrentFocus=Window{1a2b u0 com.miui.securitycenter/com.miui.applicationlock.AppLockActivity}"
APP_FOCUS = f"mCurrentFocus=Window{{3c4d u0 {PKG}/com.google.android.finsky.activities.MainActivity}}"
HOME_FOCUS = "mCurrentFocus=Window{5e6f u0 com.miui.home/com.miui.home.launcher.Launcher}"


# ---------------------------------------------------------------- saf sınıflandırma
def test_classify_focus():
    assert classify_focus(LOCK_FOCUS, PKG) == "locked"
    assert classify_focus("...ConfirmDeviceCredentialActivity...", PKG) == "locked"
    assert classify_focus(APP_FOCUS, PKG) == "unlocked"
    assert classify_focus(HOME_FOCUS, PKG) == "other"      # ESKİ HATA: burası "açıldı" sayılıyordu


# ---------------------------------------------------------------- sahte altyapı
class _Adb:
    def __init__(self, focus_script):
        self._focus = list(focus_script)
        self.calls: list[str] = []

    async def shell(self, cmd, *, serial=None, timeout_s=3.0):
        self.calls.append(cmd)
        if "mCurrentFocus" in cmd:
            # betik bitince son değeri tekrarla
            return self._focus.pop(0) if len(self._focus) > 1 else self._focus[0]
        return ""


class _Events:
    def __init__(self):
        self.emitted: list[tuple[str, dict]] = []

    async def emit(self, type_, **payload):
        self.emitted.append((type_, payload))

    async def wait_for(self, type_, predicate=None, timeout=None):
        await asyncio.sleep(0)
        raise asyncio.TimeoutError

    def kinds(self):
        return [k for k, _ in self.emitted]


def _wlog():
    return logging.LoggerAdapter(logging.getLogger("test.applock"), {"window_id": "w1"})


@pytest.fixture(autouse=True)
def _no_real_task_lookup(monkeypatch):
    """Kilit açılınca görev arama/taşıma gerçek adb istemesin."""
    from app.device import deep_navigator

    async def _find(_adb, pkg, display_id=None, serial=None):
        return None

    monkeypatch.setattr(deep_navigator, "find_task_id_for_package", _find)


async def _run(adb, events, **kw):
    return await wait_for_app_lock_unlock(
        adb=adb, events=events, serial="S", sockets=None, wlog=_wlog(),
        pkg_name=PKG, win_id="w1", disp_id="7", p1_dpi=420, **kw,
    )


# ---------------------------------------------------------------- durum makinesi
@pytest.mark.asyncio
async def test_real_unlock_resolves_once():
    adb, ev = _Adb([LOCK_FOCUS, LOCK_FOCUS, APP_FOCUS]), _Events()
    assert await _run(adb, ev, timeout_s=5.0) is True
    assert ev.kinds() == ["app_lock_pending", "app_lock_resolved"]


@pytest.mark.asyncio
async def test_gesture_cancel_is_NOT_reported_as_unlocked():
    """REGRESYON (asıl hata): kilit ekranı kaybolup odak ana ekrana gidince 'açıldı' DENMEZ."""
    adb, ev = _Adb([LOCK_FOCUS, HOME_FOCUS]), _Events()
    assert await _run(adb, ev, timeout_s=5.0) is False
    kinds = ev.kinds()
    assert "app_lock_resolved" not in kinds
    assert kinds == ["app_lock_pending", "app_lock_cancelled"]
    assert "reason" not in dict(ev.emitted)["app_lock_cancelled"]  # the user gave up: nothing went wrong


@pytest.mark.asyncio
async def test_window_closed_mid_wait_emits_no_notification():
    """REGRESYON: kilit açılmadan pencere kapanınca hiçbir 'kilit açıldı/iptal/zaman aşımı' bildirimi yok."""
    adb, ev = _Adb([LOCK_FOCUS, HOME_FOCUS]), _Events()
    ticks = {"n": 0}

    def alive():
        ticks["n"] += 1
        return ticks["n"] < 3          # birkaç yoklamadan sonra pencere kapandı

    assert await _run(adb, ev, timeout_s=5.0, is_alive=alive) is False
    kinds = ev.kinds()
    assert kinds == ["app_lock_pending"], kinds
    assert not {"app_lock_resolved", "app_lock_cancelled", "app_lock_timeout"} & set(kinds)


@pytest.mark.asyncio
async def test_still_locked_until_deadline_times_out():
    adb, ev = _Adb([LOCK_FOCUS]), _Events()
    assert await _run(adb, ev, timeout_s=0.05) is False
    assert ev.kinds()[-1] == "app_lock_timeout"


@pytest.mark.asyncio
async def test_empty_focus_reading_never_counts_as_cancel():
    """adb boş dönerse (okuma hatası) karar verilmez — sahte 'iptal' üretilmez."""
    adb, ev = _Adb(["", "", "", "", "  "]), _Events()
    assert await _run(adb, ev, timeout_s=0.05) is False
    assert ev.kinds()[-1] == "app_lock_timeout"


@pytest.mark.asyncio
async def test_retry_is_a_fresh_launch_that_forces_the_lock_prompt_again():
    """'Tekrar dene': önce zorla durdur (taze başlatma), sonra PENCERENİN KENDİ EKRANINDA başlat — kilit orada yeniden sorulur.
    REGRESYON (2026-12-13): Display 0'a monkey ile başlatma HyperOS'ta uygulamayı öne getirmiyordu; kilit hiç sorulmuyordu."""
    adb, ev = _Adb([LOCK_FOCUS, APP_FOCUS]), _Events()
    assert await _run(adb, ev, timeout_s=5.0, fresh=True) is True
    stop_i = next(i for i, c in enumerate(adb.calls) if c == f"am force-stop {PKG}")
    launch_i = next(i for i, c in enumerate(adb.calls) if c.startswith("am start --display 7 --windowingMode 1"))
    assert stop_i < launch_i
    assert not any(c.startswith("monkey") for c in adb.calls)


@pytest.mark.asyncio
async def test_retry_waits_longer_for_a_cold_start_before_calling_it_cancelled(monkeypatch):
    """A force-stopped app starts cold: the home screen in focus for the first seconds is not a cancel yet."""
    from app.windows import window_lifecycle_coordinator as coord

    clock = {"t": 0.0}

    class _Loop:
        def time(self):
            return clock["t"]

    async def fast_sleep(seconds):
        clock["t"] += seconds

    class _SlowAdb(_Adb):
        async def shell(self, cmd, *, serial=None, timeout_s=3.0):
            if "mCurrentFocus" in cmd:
                clock["t"] += 0.5
            return await super().shell(cmd, serial=serial, timeout_s=timeout_s)

    monkeypatch.setattr(coord.asyncio, "get_event_loop", lambda: _Loop())
    monkeypatch.setattr(coord.asyncio, "sleep", fast_sleep)
    # home for 5 s (cold start), then the lock, then the app
    adb, ev = _SlowAdb([HOME_FOCUS] * 10 + [LOCK_FOCUS, APP_FOCUS]), _Events()
    assert await _run(adb, ev, timeout_s=15.0, fresh=True) is True
    assert "app_lock_cancelled" not in ev.kinds()


class _DumpAdb(_Adb):
    """`dumpsys activity activities` answers with the lock still on display 7 (the window's) — the phone's focus is elsewhere."""

    async def shell(self, cmd, *, serial=None, timeout_s=3.0):
        if cmd == "dumpsys activity activities":
            self.calls.append(cmd)
            return (
                "Display #0 (activities from top to bottom):\n  * Task{1 #1 A=com.miui.home}\n"
                "Display #7 (activities from top to bottom):\n"
                "  * ActivityRecord{9f u0 com.miui.securitycenter/com.miui.applicationlock.AppLockActivity t4573}\n"
            )
        return await super().shell(cmd, serial=serial, timeout_s=timeout_s)


@pytest.mark.asyncio
async def test_focus_on_the_phone_home_screen_is_not_a_cancel_while_the_lock_waits_on_the_window_display():
    """REGRESYON (alan günlüğü 2026-12-13, display 84): odak Display 0'daki ana ekrana geçti, AppLockActivity pencerenin ekranında
    görünür kaldı; bekleyici yine de "iptal" dedi — "Kilidi yeniden iste" hiç çalışmıyor gibiydi."""
    adb, ev = _DumpAdb([LOCK_FOCUS, HOME_FOCUS]), _Events()
    session = SimpleNamespace(applock=None, applock_waiters=0)
    assert await _run(adb, ev, timeout_s=0.3, fresh=True, session=session) is False
    # the lock still stands in the window: no "timed out" either — AppLockWatcher follows it from here
    assert ev.kinds() == ["app_lock_pending"]
    assert session.applock == "waiting" and session.applock_waiters == 0


@pytest.mark.asyncio
async def test_an_unlock_on_the_window_display_counts_even_while_the_focus_stays_on_display_0(monkeypatch):
    """Parmak izi telefonda okutulunca uygulama pencerenin ekranında açılır; telefonun odağı ana ekranda kalabilir."""
    from app.device import daemon_registry

    seen = {"n": 0}

    class _Tops:
        async def top_activities(self):
            seen["n"] += 1
            top = "com.miui.securitycenter/com.miui.applicationlock.AppLockActivity" if seen["n"] < 3 \
                else f"{PKG}/com.google.android.finsky.activities.MainActivity"
            return [
                {"task": 1, "display": 0, "visible": True, "top": "com.miui.home/.launcher.Launcher"},
                {"task": 4573, "display": 7, "visible": True, "top": top},
            ]

    real_live = daemon_registry.live
    monkeypatch.setattr(daemon_registry, "live", lambda cap: _Tops() if cap == "top_activities" else real_live(cap))
    adb, ev = _Adb([LOCK_FOCUS, HOME_FOCUS]), _Events()
    assert await _run(adb, ev, timeout_s=5.0, fresh=True) is True
    assert ev.kinds()[-1] == "app_lock_resolved"
    assert "app_lock_cancelled" not in ev.kinds()


# ---------------------------------------------------------------- görev takibi
def test_alive_probe_goes_false_when_window_closes_or_a_retry_supersedes():
    s = SimpleNamespace(applock_gen=0)
    sessions = {"w1": s}
    probe = applock_alive_probe(sessions, "w1")
    assert probe() is True
    s.applock_gen += 1                     # yeni "Tekrar dene" başladı → eski bekleyici sessizce çıkar
    assert probe() is False
    probe2 = applock_alive_probe(sessions, "w1")
    assert probe2() is True
    sessions.pop("w1")                     # pencere kapandı
    assert probe2() is False


@pytest.mark.asyncio
async def test_closing_a_window_cancels_its_background_applock_tasks():
    async def _forever():
        await asyncio.sleep(3600)

    t1, t2 = asyncio.create_task(_forever()), asyncio.create_task(_forever())
    session = SimpleNamespace(applock_task=t1, lifecycle_task=t2)
    WindowManager._cancel_lifecycle_tasks(session)
    await asyncio.sleep(0)
    assert t1.cancelled() or t1.cancelling()
    assert t2.cancelled() or t2.cancelling()
    assert session.applock_task is None and session.lifecycle_task is None


@pytest.mark.asyncio
async def test_retry_app_lock_starts_a_fresh_waiter_and_supersedes_the_old_one(monkeypatch):
    captured: dict = {}

    async def _stub(**kw):
        captured.update(kw)

    monkeypatch.setattr(wm_module.opening, "wait_for_app_lock_unlock", _stub)

    mgr = WindowManager.__new__(WindowManager)
    session = SimpleNamespace(
        state=SimpleNamespace(display_id="7", package=PKG),
        server=SimpleNamespace(sockets=None), dpi=420,
        applock_gen=0, applock_task=None, lifecycle_task=None, applock=None, applock_waiters=0,
    )
    mgr._sessions = {"w1": session}
    mgr._serial = "S"
    mgr._adb = object()
    mgr._events = object()
    mgr._daemon_client = None

    old_probe = applock_alive_probe(mgr._sessions, "w1")
    assert await mgr.retry_app_lock("w1") is True
    await asyncio.sleep(0)

    assert captured["fresh"] is True
    assert callable(captured["is_alive"]) and captured["is_alive"]() is True
    assert old_probe() is False                       # eski bekleyici artık geçersiz

    assert await mgr.retry_app_lock("w1", on_phone=True) is True
    await asyncio.sleep(0)
    assert captured["fresh"] is False and captured["on_phone"] is True and captured["timeout_s"] == mgr.APPLOCK_ON_PHONE_WAIT_S


@pytest.mark.asyncio
async def test_retry_app_lock_without_a_virtual_display_reports_failure():
    mgr = WindowManager.__new__(WindowManager)
    mgr._sessions = {"w1": SimpleNamespace(state=SimpleNamespace(display_id="0", package=PKG))}
    mgr._serial = "S"
    assert await mgr.retry_app_lock("w1") is False


# ---------------------------------------------------------------- Stealth DPI 2. faz × araya giren resize
@pytest.mark.parametrize("resized_dpi, applied", [(None, [("7", 240)]), (300, [])])
@pytest.mark.asyncio
async def test_stealth_phase2_never_overwrites_a_density_a_resize_already_set(monkeypatch, resized_dpi, applied):
    from app.windows import window_lifecycle_coordinator as coord

    calls = []

    async def fake_density(_adb, _serial, disp_id, dpi, daemon=None):
        calls.append((disp_id, dpi))

    async def no_sleep(_s):
        return None

    monkeypatch.setattr(coord.android_shell, "set_display_density", fake_density)
    monkeypatch.setattr(coord.asyncio, "sleep", no_sleep)

    async def display_id():
        return "7"

    server = SimpleNamespace(wait_for_display_id=display_id)
    session = SimpleNamespace(server=server, dpi=resized_dpi or 240, state=SimpleNamespace(display_id="", stealth_phase=True))
    await coord.coordinate_window_lifecycle(
        adb=_Adb([APP_FOCUS]), events=_Events(), sessions={"w": session}, serial="S", sockets=None,
        wlog=logging.getLogger("t"), pkg_name=PKG, target_server=server, win_id="w",
        p1_dpi=480, p2_dpi=240, stealth_active=True, auto_start=False, lock=asyncio.Lock(),
    )
    assert calls == applied
    assert session.dpi == (resized_dpi or 240) and session.state.stealth_phase is False


# ---------------------------------------------------------------- unlock: do not restart what the AppLock restored
class _Daemon:
    def __init__(self, raises=True):
        self.reorder_calls: list[tuple] = []
        self._raises = raises

    async def reorder_task(self, task_id, *, front):
        self.reorder_calls.append((task_id, front))
        return self._raises


def _task_on_display(monkeypatch, where):
    """`where`: display ids that hold the app's task (task id 42)."""
    from app.device import deep_navigator

    async def _find(_adb, pkg, display_id=None, serial=None):
        return "42" if where and (display_id is None or str(display_id) in where) else None

    monkeypatch.setattr(deep_navigator, "find_task_id_for_package", _find)


def _starts(adb):
    return [c for c in adb.calls if c.startswith("am start")]


@pytest.mark.asyncio
async def test_the_lock_is_shown_on_the_phone_only_on_request_and_without_monkey(monkeypatch):
    """Field log 2026-12-20: `monkey` released the phone's rotation lock (thawRotation) every time it ran — the user's auto-rotate came
    on by itself after an AppLock start. Moving the lock's page to the phone ("Şifreyi telefonda gir") is an ordinary `am start`, and stops nothing."""
    _task_on_display(monkeypatch, {"7"})
    adb, ev, daemon = _Adb([LOCK_FOCUS, APP_FOCUS]), _Events(), _Daemon()
    sockets = SimpleNamespace(control=SimpleNamespace(send=lambda data: asyncio.sleep(0)))
    await wait_for_app_lock_unlock(
        adb=adb, events=ev, serial="S", sockets=sockets, wlog=_wlog(),
        pkg_name=PKG, win_id="w1", disp_id="7", p1_dpi=420, daemon=daemon, timeout_s=5.0, on_phone=True,
    )
    assert not any("force-stop" in c for c in adb.calls)
    assert not any(c.startswith("monkey") for c in adb.calls)
    launches = [c for c in _starts(adb) if "--display 0" in c]
    assert len(launches) == 1 and PKG in launches[0] and launches[0].endswith("-f 0x10000000")   # a plain new-task start of the app


@pytest.mark.asyncio
async def test_unlock_leaves_the_task_the_applock_restored_alone(monkeypatch):
    """Field log 2026-10-16 (WhatsApp notification): the AppLock re-delivered the tapped conversation after the unlock, and the
    launcher start that followed (`am start -n .Main`, START_APP) reset the task to its home page."""
    _task_on_display(monkeypatch, {"7"})
    adb, ev, daemon = _DumpAdb([LOCK_FOCUS, APP_FOCUS]), _Events(), _Daemon()
    sent = []
    sockets = SimpleNamespace(control=SimpleNamespace(send=lambda data: sent.append(data) or asyncio.sleep(0)))

    assert await wait_for_app_lock_unlock(
        adb=adb, events=ev, serial="S", sockets=sockets, wlog=_wlog(),
        pkg_name=PKG, win_id="w1", disp_id="7", p1_dpi=420, daemon=daemon, timeout_s=5.0,
    ) is True

    assert daemon.reorder_calls == [("42", True)]       # raised by id, nothing started on the window's own display
    assert _starts(adb) == [] and sent == []            # …nor on the phone: that drew the lock's white page there (2026-12-23)
    assert ev.kinds() == ["app_lock_pending", "app_lock_resolved"]


@pytest.mark.asyncio
async def test_unlock_without_the_daemon_falls_back_to_the_launcher_start(monkeypatch):
    _task_on_display(monkeypatch, {"7"})
    adb, ev = _Adb([LOCK_FOCUS, APP_FOCUS]), _Events()

    assert await _run(adb, ev, timeout_s=5.0) is True      # no daemon: the old way is the only way left

    assert any("am start --display 7" in c for c in _starts(adb))


@pytest.mark.asyncio
async def test_unlock_of_an_app_that_has_no_task_still_launches_it(monkeypatch):
    _task_on_display(monkeypatch, set())
    adb, ev = _Adb([LOCK_FOCUS, APP_FOCUS]), _Events()
    daemon = _Daemon()

    assert await _run(adb, ev, timeout_s=5.0, daemon=daemon) is True

    assert daemon.reorder_calls == []
    assert any("am start --display 7" in c for c in _starts(adb))


# ---------------------------------------------------------------- unlocking restarts the phone's adbd
class _FlakyAdb(_Adb):
    """The shell is offline for the first `offline` focus reads (adbd restarting), then answers from the script."""

    def __init__(self, focus_script, offline):
        super().__init__(focus_script)
        self._offline = offline

    async def shell(self, cmd, *, serial=None, timeout_s=3.0):
        if "mCurrentFocus" in cmd and self._offline > 0:
            self._offline -= 1
            raise RuntimeError("adb.exe: device offline")
        return await super().shell(cmd, serial=serial, timeout_s=timeout_s)


@pytest.mark.asyncio
async def test_the_waiter_survives_the_adbd_restart_an_unlock_causes(monkeypatch):
    """Field log 2026-10-16: the unlock restarted adbd, the focus read raised `device offline`, the waiter died and nothing ever
    closed the overlay — the user had to press "Kilidi açtım" by hand. A lost shell is not a verdict: it keeps watching."""
    _task_on_display(monkeypatch, {"7"})
    adb, ev = _FlakyAdb([LOCK_FOCUS, APP_FOCUS], offline=3), _Events()

    assert await _run(adb, ev, timeout_s=10.0) is True
    assert ev.kinds() == ["app_lock_pending", "app_lock_resolved"]


@pytest.mark.asyncio
async def test_a_phone_that_never_comes_back_ends_in_a_timeout_event_not_in_silence():
    adb, ev = _FlakyAdb([LOCK_FOCUS], offline=10_000), _Events()

    assert await _run(adb, ev, timeout_s=1.2) is False
    assert ev.kinds() == ["app_lock_pending", "app_lock_timeout"]


@pytest.mark.asyncio
async def test_the_unlock_is_answered_on_the_display_the_window_has_NOW(monkeypatch):
    """The supervisor rebuilt the window on a new display (7 → 9) while the lock was open: the task goes there, and the event says so."""
    _task_on_display(monkeypatch, {"9"})
    adb, ev = _Adb([LOCK_FOCUS, APP_FOCUS]), _Events()

    assert await _run(adb, ev, timeout_s=5.0, display_of=lambda: "9") is True

    assert dict(ev.emitted)["app_lock_resolved"]["display_id"] == "9"
    assert all("--display 7" not in c for c in _starts(adb))


@pytest.mark.asyncio
async def test_an_unlock_whose_hand_over_fails_closes_the_overlay_with_a_retry_message(monkeypatch):
    from app.device import deep_navigator

    async def _boom(_adb, pkg, display_id=None, serial=None):
        raise RuntimeError("adb.exe: device offline")

    monkeypatch.setattr(deep_navigator, "find_task_id_for_package", _boom)
    adb, ev = _Adb([LOCK_FOCUS, APP_FOCUS]), _Events()

    assert await _run(adb, ev, timeout_s=5.0) is False
    assert ev.kinds() == ["app_lock_pending", "app_lock_cancelled"]
    assert dict(ev.emitted)["app_lock_cancelled"]["reason"] == "handover_failed"


# ---------------------------------------------------------------- one lock, one announcement, one state
@pytest.mark.asyncio
async def test_a_lock_the_watcher_already_announced_is_not_announced_again():
    adb, ev = _DumpAdb([LOCK_FOCUS, APP_FOCUS]), _Events()
    session = SimpleNamespace(applock="waiting", applock_waiters=0)

    assert await _run(adb, ev, timeout_s=5.0, session=session) is True
    assert ev.kinds() == ["app_lock_resolved"] and session.applock is None and session.applock_waiters == 0


@pytest.mark.asyncio
async def test_a_cancel_is_kept_on_the_session_so_the_next_lock_is_announced():
    adb, ev = _Adb([LOCK_FOCUS, HOME_FOCUS]), _Events()
    session = SimpleNamespace(applock=None, applock_waiters=0)
    assert await _run(adb, ev, timeout_s=5.0, session=session) is False
    assert session.applock == "cancelled"


@pytest.mark.parametrize("how", [{"fresh": True}, {"on_phone": True}])
@pytest.mark.asyncio
async def test_asking_again_closes_the_old_lock_page_first_so_the_fingerprint_is_asked_anew(monkeypatch, how):
    """Device log 2026-12-23 23:10:31: the fingerprint dialog had been dismissed; the start only raised the same page and asked nothing.
    Another window's lock (display 8) is not ours to close."""
    from app.device import daemon_registry

    lock = "com.miui.securitycenter/com.miui.applicationlock.AppLockActivity"

    class _Tops:
        async def top_activities(self):
            return [{"task": 5796, "display": 7, "visible": True, "top": lock}, {"task": 5800, "display": 8, "visible": True, "top": lock},
                    {"task": 1, "display": 0, "visible": True, "top": "com.miui.home/.launcher.Launcher"}]

    real_live = daemon_registry.live
    monkeypatch.setattr(daemon_registry, "live", lambda cap: _Tops() if cap == "top_activities" else real_live(cap))
    adb, ev = _Adb([LOCK_FOCUS, APP_FOCUS]), _Events()
    assert await _run(adb, ev, timeout_s=5.0, **how) is True

    assert [c for c in adb.calls if c.startswith("am stack remove")] == ["am stack remove 5796"]
    assert adb.calls.index("am stack remove 5796") < next(i for i, c in enumerate(adb.calls) if c.startswith("am start"))
