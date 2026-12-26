"""Pencereler açıkken telefon uyutulmaz; kapanınca kullanıcının KENDİ değeri geri gelir (device/phone_awake.py)."""
import asyncio
import re

import pytest

from app.device.phone_awake import ORIGINAL_KEY, SETTING, PhoneAwakeLease


class _Phone:
    """`settings get/put/delete global` yapan sahte cihaz."""

    def __init__(self, **globals_):
        self.g = dict(globals_)

    async def shell(self, cmd, serial=None, timeout_s=None):
        m = re.fullmatch(r"settings (get|put|delete) global (\w+)(?: (\S+))?", cmd)
        verb, key, value = m.groups()
        if verb == "put":
            self.g[key] = value
        elif verb == "delete":
            self.g.pop(key, None)
        return self.g.get(key, "null") if verb == "get" else ""


def _lease(phone, live):
    return PhoneAwakeLease(phone, lambda: "SER", lambda: live[0])


@pytest.mark.asyncio
async def test_held_while_windows_exist_and_the_users_own_value_comes_back():
    phone, live = _Phone(**{SETTING: "3"}), [False]
    lease = _lease(phone, live)

    live[0] = True
    await lease.sync()
    assert phone.g[SETTING] == "7" and phone.g[ORIGINAL_KEY] == "3"

    live[0] = False
    await lease.sync()
    assert phone.g[SETTING] == "3" and ORIGINAL_KEY not in phone.g


@pytest.mark.asyncio
async def test_a_crashed_session_is_undone_on_the_next_bind_and_never_overwrites_the_original():
    phone, live = _Phone(**{SETTING: "7", ORIGINAL_KEY: "0"}), [False]   # arka uç 7'yi yazıp çöktü
    await _lease(phone, live).sync()                                      # yeni oturum, pencere yok
    assert phone.g[SETTING] == "0" and ORIGINAL_KEY not in phone.g

    phone, live = _Phone(**{SETTING: "7", ORIGINAL_KEY: "0"}), [True]    # çökme sonrası pencere açık geldi
    await _lease(phone, live).sync()
    assert phone.g[ORIGINAL_KEY] == "0"                                   # 7, "özgün" diye yedeklenmedi


# ---------------------------------------------------------------- a phone that is not charging (Wi-Fi): the setting does nothing there


class _Daemon:
    def __init__(self, **battery):
        self.last_battery_state = battery
        self.nudges = 0

    async def keep_awake(self):
        self.nudges += 1
        return True


async def _awake_for(daemon, monkeypatch, live=None, seconds=0.06):
    from app.device import phone_awake

    monkeypatch.setattr(phone_awake, "NUDGE_S", 0.01, raising=False)
    live = live or [True]
    try:
        lease = PhoneAwakeLease(_Phone(**{SETTING: "0"}), lambda: "SER", lambda: live[0], daemon_getter=lambda: daemon)
    except TypeError:                                  # before: nobody to ask
        lease = PhoneAwakeLease(_Phone(**{SETTING: "0"}), lambda: "SER", lambda: live[0])
    await lease.sync()
    await asyncio.sleep(seconds)
    return lease


async def test_a_phone_on_battery_is_kept_awake_while_a_window_is_open_and_no_longer(monkeypatch):
    daemon, live = _Daemon(level=80, is_charging=False), [True]
    lease = await _awake_for(daemon, monkeypatch, live)
    assert daemon.nudges >= 3
    live[0] = False
    await lease.sync()
    done = daemon.nudges
    await asyncio.sleep(0.05)
    assert daemon.nudges == done


@pytest.mark.parametrize("battery", [{"level": 80, "is_charging": True}, {"level": 15, "is_charging": False}])
async def test_a_charging_phone_needs_none_and_an_empty_one_gets_none(monkeypatch, battery):
    daemon = _Daemon(**battery)
    lease = await _awake_for(daemon, monkeypatch)
    assert daemon.nudges == 0
    await lease.release("SER")
