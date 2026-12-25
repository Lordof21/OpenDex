"""The countdown before this PC is locked or put to sleep (power.py)."""
from __future__ import annotations

import asyncio

import pytest
from remote_fakes import FakeSwitch, Pc, PhoneEnd

from opendex_remote import power
from opendex_remote.power import CANCELLED, DONE, Power

FAST_S = 0.02


@pytest.fixture(autouse=True)
def quick(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(power, "TICK_S", FAST_S)


class Counted:
    def __init__(self) -> None:
        self.switch = FakeSwitch()
        self.told: list[tuple[str, int]] = []
        self.power = Power(self.switch, lambda act, left: self.told.append((act, left)))

    async def ends(self) -> None:
        async with asyncio.timeout(5):
            while not self.switch.done:
                await asyncio.sleep(FAST_S / 4)


async def test_five_seconds_and_then_it_is_done() -> None:
    it = Counted()
    it.power.request("lock")
    await it.ends()
    assert it.told == [("lock", left) for left in (5, 4, 3, 2, 1, DONE)]
    assert it.switch.done == ["lock"]
    it.power.cancel()
    assert it.told[-1] == ("lock", DONE), "too late, and nothing is said twice"


async def test_a_countdown_is_called_off() -> None:
    it = Counted()
    it.power.request("sleep")
    await asyncio.sleep(FAST_S / 4)
    it.power.cancel()
    await asyncio.sleep(FAST_S * 8)
    assert it.told == [("sleep", 5), ("sleep", CANCELLED)]
    assert it.switch.done == []


async def test_a_second_wish_takes_the_place_of_the_first() -> None:
    it = Counted()
    it.power.request("sleep")
    await asyncio.sleep(FAST_S / 4)
    it.power.request("lock")
    await it.ends()
    assert it.switch.done == ["lock"]
    assert it.told[:2] == [("sleep", 5), ("lock", 5)]


async def test_a_phone_that_leaves_does_not_stop_it(pc: Pc, phone: PhoneEnd) -> None:
    phone.tell("power", rid=1, act="lock")
    assert (await phone.hears("power.count"))["left"] == 5
    phone.tell("bye", reason="background")
    await pc.until(lambda: pc.switch.done == ["lock"])


async def test_without_the_permission_nothing_is_counted(pc: Pc, phone: PhoneEnd) -> None:
    await pc.remote.set_control(pc.store.all()[0], False)
    phone.tell("power", rid=1, act="sleep")
    assert (await phone.hears("result"))["code"] == "permission_off"
    assert pc.switch.done == []


async def test_a_locked_pc_can_still_be_put_to_sleep(pc: Pc, phone: PhoneEnd) -> None:
    pc.win.is_open = False
    phone.tell("power", rid=1, act="sleep")
    await pc.until(lambda: pc.switch.done == ["sleep"])


async def test_without_the_countdown_an_old_one_ends_too() -> None:
    it = Counted()
    it.power.request("sleep")
    await asyncio.sleep(FAST_S / 4)
    await it.power.lock_now()
    await asyncio.sleep(FAST_S * 8)
    assert it.switch.done == ["lock"]
