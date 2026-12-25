"""Letters without a keycode, through the phone app's keyboard (input/keyboard_control.py, SpecialTyper) and past it."""
from __future__ import annotations

import asyncio
import random
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.v1.endpoints.input import KeyRequest, input_key
from app.input import keyboard_control as module
from app.input.keyboard_control import SpecialTyper

APP = "com.example"
LETTERS = {29 + index: letter for index, letter in enumerate("abcdefghijklmnopqrstuvwxyz")}


class Phone:
    """One text field that is reached by the control socket (keycodes and pastes) and by the daemon."""

    def __init__(self):
        self.field = ""
        self.ours = False                   # whose keyboard is in use
        self.asked: list[bool] = []
        self.refusals: list[str] = []       # one per call, before the calls succeed
        self.calls: list[str] = []
        self.pastes = 0
        self.opens = True
        self.slow = 0.0

    async def send(self, payload: bytes) -> None:
        if payload[0] == module._TYPE_INJECT_KEYCODE:
            if payload[1] == 0:
                self.field += LETTERS[int.from_bytes(payload[2:6], "big")]
        else:
            self.pastes += 1
            self.field += payload[14:].decode()

    async def companion_ime(self, on: bool) -> dict:
        self.asked.append(on)
        await asyncio.sleep(0)
        if not self.opens:
            return {"ok": False, "code": "ime_failed"}
        self.ours = on
        return {"ok": True}

    async def companion_call(self, method: str, data: dict) -> dict:
        assert method == "type" and data["package"] == APP
        self.calls.append(data["text"])
        await asyncio.sleep(self.slow)
        if self.refusals:
            return {"ok": False, "code": self.refusals.pop(0)}
        if not self.ours:
            return {"ok": False, "code": "not_active"}
        self.field += data["text"]
        return {"ok": True, "data": {}}


class Desk:
    def __init__(self, monkeypatch):
        monkeypatch.setattr(SpecialTyper, "SETTLE_S", 0.0)
        self.phone, self.on, self.there, self.pasting = Phone(), True, True, 0
        self.typer = SpecialTyper(lambda: self.phone if self.there else None, self._wanted, self._pasted)

    async def _wanted(self):
        return self.on

    def _pasted(self):
        self.pasting += 1

    async def write(self, text):
        async with self.typer.order:
            await self.typer.write(self.phone, text, window_id="w", package=APP)

    async def open(self):
        """The first letter is pasted, and the keyboard is there for the next one."""
        await self.write("ş")
        await until(lambda: self.typer._open)
        self.phone.field, self.phone.pastes, self.pasting = "", 0, 0


async def until(true):
    async with asyncio.timeout(2):
        while not true():
            await asyncio.sleep(0)


@pytest.fixture
def desk(monkeypatch):
    return Desk(monkeypatch)


@pytest.mark.parametrize("on, there", [(False, True), (True, False)])
async def test_without_the_choice_or_the_app_nothing_changes(desk, on, there):
    desk.on, desk.there = on, there
    await desk.write("ağaç")
    assert desk.phone.field == "ağaç" and desk.phone.pastes == 2 and desk.pasting == 2
    assert desk.phone.asked == desk.phone.calls == []


async def test_the_first_letter_does_not_wait_for_the_keyboard(desk):
    await desk.write("ş")
    assert desk.phone.field == "ş" and desk.phone.pastes == 1 and desk.phone.calls == []
    await until(lambda: desk.typer._open)
    await desk.write("ığ")
    assert desk.phone.field == "şığ" and desk.phone.calls == ["ığ"] and desk.pasting == 1


async def test_neighbours_go_in_one_call_and_long_ones_in_several(desk):
    await desk.open()
    await desk.write("aşığb" + "ü" * 250)
    assert desk.phone.calls == ["şığ", "ü" * 100, "ü" * 100, "ü" * 50]
    assert desk.phone.field == "aşığb" + "ü" * 250


async def test_a_thousand_letters_arrive_in_order(desk):
    """Sent one by one without waiting, as the desktop does, while the daemon takes longer than the control socket."""
    dice = random.Random(47)
    text = "".join(dice.choice("abcdeçğıöşü") for _ in range(1000))
    desk.phone.slow = 0.0002
    async with asyncio.TaskGroup() as group:
        for letter in text:
            group.create_task(desk.write(letter))
            await asyncio.sleep(0)
    assert desk.phone.field == text
    assert desk.phone.calls and desk.phone.pastes < 100


@pytest.mark.parametrize("code", ["no_field", "wrong_app", "bad_message", "door_error"])
async def test_a_refused_letter_is_pasted_once(desk, code):
    await desk.open()
    desk.phone.refusals = [code]
    await desk.write("ş")
    await desk.write("ğ")
    assert desk.phone.field == "şğ" and desk.phone.pastes == 1 and desk.phone.calls == ["ş", "ğ"]


async def test_the_user_took_the_keyboard_back(desk):
    await desk.open()
    desk.phone.ours = False
    await desk.write("ş")
    assert desk.phone.field == "ş" and desk.phone.asked == [True]
    await desk.write("ğ")
    await until(lambda: desk.typer._open)
    assert desk.phone.field == "şğ" and desk.phone.asked == [True, True]


async def test_an_unanswered_letter_is_not_written_twice(desk):
    await desk.open()
    desk.phone.refusals = ["timeout"]
    await desk.write("ş")
    assert desk.phone.field == "" and desk.phone.pastes == 0
    await until(lambda: not desk.phone.ours)
    await desk.write("ğ")
    assert desk.phone.field == "ğ" and desk.phone.pastes == 1


async def test_a_phone_that_refuses_the_keyboard_is_not_asked_with_every_letter(desk):
    desk.phone.opens = False
    for letter in "şğışğı":
        await desk.write(letter)
        await asyncio.sleep(0.001)
    assert desk.phone.asked == [True] and desk.phone.field == "şğışğı"


async def test_the_keyboard_goes_back_when_nobody_types(desk, monkeypatch):
    monkeypatch.setattr(SpecialTyper, "IDLE_S", 0.02)
    await desk.open()
    assert desk.phone.ours and desk.typer.window_id == "w"
    await until(lambda: not desk.phone.ours)
    assert desk.typer.window_id is None and desk.phone.asked == [True, False]


async def test_the_keyboard_goes_back_with_its_window(desk):
    await desk.open()
    await desk.typer.release()
    await desk.typer.release()
    assert not desk.phone.ours and desk.phone.asked == [True, False]


async def test_released_while_it_is_being_opened(desk):
    await desk.write("ş")
    await desk.typer.release()
    assert not desk.phone.ours and not desk.typer._open


async def test_a_keyboard_left_by_an_earlier_run(desk):
    desk.phone.ours = True
    await desk.typer.left_over()
    assert not desk.phone.ours
    await desk.open()
    await desk.typer.left_over()
    assert desk.phone.ours                 # in use: not a remainder


async def test_every_key_waits_for_the_letters_before_it(desk):
    await desk.open()
    desk.phone.slow = 0.01
    session = MagicMock(control=desk.phone)
    session.state.package = APP
    ctx = MagicMock(typer=desk.typer, clipboard=AsyncMock(copying=MagicMock()))
    ctx.window_manager.get_session.return_value = session
    async with asyncio.TaskGroup() as group:
        for body in ({"kind": "char", "char": "ş"}, {"kind": "char", "char": "a"}, {"kind": "text", "text": "ığb"},
                     {"kind": "keycode", "key": "c"}):
            group.create_task(input_key(KeyRequest(window_id="w", **body), ctx))
            await asyncio.sleep(0)
    assert desk.phone.field == "şaığbc"
