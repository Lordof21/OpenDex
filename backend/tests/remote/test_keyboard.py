"""Typing from the phone: which keys the PC gets for a text (keyboard.py), and how it travels there
(session.py). What a character means in each keyboard layout is in test_win_input.py."""
from __future__ import annotations

import asyncio
import threading
from collections.abc import Iterator
from typing import Any

import pytest
from remote_fakes import LATIN, FakeWin, Pc, PhoneEnd

from opendex_remote import app, protocol
from opendex_remote.cursor import PointerNow
from opendex_remote.desk import Caret, went_into
from opendex_remote.keyboard import KEYS, LOOK_S, PATIENCE_S, Keyboard
from opendex_remote.pointer import InputThread
from opendex_remote.session import SETTLE_S
from opendex_remote.win_input import ALT, CTRL, SHIFT, WINDOWS

BACKSPACE, ENTER, TAB = 0x08, 0x0D, 0x09
TURKISH_Q = {"ı": (0x49, False), "i": (0xDE, False), "ş": (0xBA, False), "I": (0x49, True),
             "İ": (0xDE, True), " ": (0x20, False), ".": (0xBF, False)}


class Hands:
    """A keyboard whose pauses pass at once."""

    def __init__(self) -> None:
        self.win = FakeWin()
        self.thread = InputThread(self.win)
        self.slept = 0.0
        self.keyboard = Keyboard(self.win, self.thread, self.sleep)

    def sleep(self, seconds: float) -> None:
        self.slept += seconds

    def types(self) -> list[tuple[Any, ...]]:
        """What the PC has got once everything is typed."""
        self.keyboard._typing.submit(lambda: None).result(5)
        self.thread._work.put(None)
        self.thread._run()                     # the test is the input thread
        events, self.win.events = self.win.events, []
        return events


@pytest.fixture
def hands() -> Iterator[Hands]:
    hands = Hands()
    yield hands
    hands.keyboard.close()


def written(events: list[tuple[Any, ...]], strokes: dict[str, tuple[int, bool]]) -> str:
    """The text that a program would hold after these events."""
    chars = {stroke: char for char, stroke in strokes.items()}
    text, shift = "", False
    for kind, *rest in events:
        if kind == "char":
            text += rest[0]
            continue
        vk, down = rest
        if vk == SHIFT:
            shift = down
        elif down:
            text = text[:-1] if vk == BACKSPACE else text + chars[vk, shift]
    return text


# --- texts ---

def test_a_letter_is_a_key_and_a_capital_is_held_with_shift(hands: Hands) -> None:
    hands.keyboard.text(0, "aB")
    assert hands.types() == [
        ("key", 0x41, True), ("key", 0x41, False),
        ("key", SHIFT, True), ("key", 0x42, True), ("key", 0x42, False), ("key", SHIFT, False),
    ]


@pytest.mark.parametrize("strokes", [{}, TURKISH_Q], ids=["english", "turkish"])
def test_the_text_is_the_same_in_every_layout(
    hands: Hands, strokes: dict[str, tuple[int, bool]],
) -> None:
    latin = dict(hands.win.strokes)
    if strokes:
        del latin["i"], latin["I"]
    hands.win.strokes = {**latin, **strokes}
    line = "Işık İstanbul'da, ağaç gölgesi 😀 naïve @"
    for char in line:
        hands.keyboard.text(0, char)
    assert written(hands.types(), hands.win.strokes) == line


def test_a_correction_deletes_and_writes_again(hands: Hands) -> None:
    hands.keyboard.text(0, "tesekkur")
    hands.keyboard.text(6, "şekkür")
    assert written(hands.types(), hands.win.strokes) == "teşekkür"


def test_the_ends_of_pasted_lines_are_enter(hands: Hands) -> None:
    hands.keyboard.text(0, "\r\n\n\t")
    assert [vk for _, vk, down in hands.types() if down] == [ENTER, ENTER, TAB]


def test_an_input_method_gets_no_keys(hands: Hands) -> None:
    hands.win.method = True
    hands.keyboard.text(1, "ab")
    assert hands.types() == [
        ("key", BACKSPACE, True), ("key", BACKSPACE, False), ("char", "a"), ("char", "b"),
    ]


# --- keys and shortcuts ---

def test_every_name_of_the_protocol_has_a_key() -> None:
    assert set(KEYS) == set(protocol.KEY_NAMES)


def test_a_shortcut_comes_up_in_the_order_in_which_it_went_down(hands: Hands) -> None:
    hands.keyboard.key("s", ["shift", "ctrl", "ctrl"])
    assert hands.types() == [
        ("key", CTRL, True), ("key", SHIFT, True), ("key", 0x53, True),
        ("key", 0x53, False), ("key", SHIFT, False), ("key", CTRL, False),
    ]


@pytest.mark.parametrize(("name", "mods"), [
    ("delete", ["ctrl", "alt"]), ("delete", ["alt", "shift", "ctrl"]), ("l", ["win"]),
])
def test_two_shortcuts_belong_to_windows(hands: Hands, name: str, mods: list[str]) -> None:
    hands.keyboard.key(name, mods)
    hands.keyboard.key("escape", ["ctrl"])
    assert hands.types()[1] == ("key", KEYS["escape"], True)


def test_the_same_keys_without_the_other_half_are_allowed(hands: Hands) -> None:
    hands.keyboard.key("delete", ["ctrl"])
    hands.keyboard.key("l", ["ctrl", "alt"])
    hands.keyboard.key("win", [])
    down = [vk for _, vk, is_down in hands.types() if is_down]
    assert down == [CTRL, KEYS["delete"], CTRL, ALT, ord("L"), WINDOWS]


def test_the_switch_between_windows_holds_alt_until_the_end(hands: Hands) -> None:
    for phase, step in (("start", 1), ("step", 1), ("step", -1), ("end", 1), ("end", 1)):
        hands.keyboard.switcher(phase, step)
    tab = [("key", TAB, True), ("key", TAB, False)]
    assert hands.types() == [
        ("key", ALT, True), *tab, *tab, ("key", SHIFT, True), *tab, ("key", SHIFT, False),
        ("key", ALT, False),
    ]


@pytest.mark.parametrize("ending", ["cancel", "release"])
def test_a_switch_that_is_called_off_leaves_no_alt(hands: Hands, ending: str) -> None:
    hands.keyboard.switcher("start", 1)
    if ending == "cancel":
        hands.keyboard.switcher("cancel", 1)
    hands.keyboard.release()
    events = hands.types()
    assert events.count(("key", ALT, False)) == 1 and events[-1] == ("key", ALT, False)
    assert (("key", KEYS["escape"], True) in events) == (ending == "cancel")


# --- waiting and giving up ---

def test_a_modifier_held_at_the_pc_is_waited_for(hands: Hands) -> None:
    hands.win.held = 3
    hands.keyboard.text(0, "a")
    assert len(hands.types()) == 2
    assert 3 * LOOK_S <= hands.slept < 4 * LOOK_S


def test_but_not_for_ever(hands: Hands) -> None:
    hands.win.held = 1_000
    hands.keyboard.key("a", ["ctrl"])
    assert len(hands.types()) == 4
    assert PATIENCE_S <= hands.slept < PATIENCE_S + 0.1


def test_what_was_dropped_is_not_typed_later(hands: Hands) -> None:
    letters = 0
    is_told = threading.Event()

    def sleep(_seconds: float) -> None:
        nonlocal letters
        is_told.wait(5)
        letters += 1
        if letters == 3:
            hands.keyboard.drop()

    hands.keyboard._sleep = sleep
    hands.keyboard.text(0, LATIN)
    hands.keyboard.key("enter", [])
    is_told.set()
    assert written(hands.types(), hands.win.strokes) == "abc"
    hands.keyboard._sleep = hands.sleep
    hands.keyboard.text(0, "x")
    assert written(hands.types(), hands.win.strokes) == "x"


# --- over the connection ---

async def test_five_hundred_letters_arrive_as_they_were_written(pc: Pc, phone: PhoneEnd) -> None:
    """As a phone's keyboard does it: letter by letter, and at the end of a word a correction."""
    words = ["teşekkür", "ederim", "yarın", "görüşürüz", "Şimdi", "ışığı", "kapatıyorum"] * 9
    plain = str.maketrans("şğüöçıŞ", "sguociS")
    n = 0
    for word in words:
        for char in word.translate(plain):
            phone.tell("text", n=(n := n + 1), **{"del": 0}, ins=char)
        phone.tell("text", n=(n := n + 1), **{"del": len(word)}, ins=f"{word} ")
    line = "".join(f"{word} " for word in words)
    assert len(line) > 500
    last = ("char", " ")
    async with asyncio.timeout(30):
        while pc.win.events.count(last) < len(words):
            phone.tell("ping", n=1)            # a silent phone counts as gone
            await asyncio.sleep(0.5)
    assert written(pc.win.events, pc.win.strokes) == line


@pytest.mark.parametrize(("fingers", "way", "keys"), [
    (3, "up", [WINDOWS, TAB]), (3, "down", [WINDOWS, ord("D")]),
    (4, "up", [WINDOWS, TAB]), (4, "down", [WINDOWS, ord("D")]),
    (4, "left", [CTRL, WINDOWS, KEYS["right"]]), (4, "right", [CTRL, WINDOWS, KEYS["left"]]),
])
async def test_a_swipe_is_a_shortcut_of_windows(
    pc: Pc, phone: PhoneEnd, fingers: int, way: str, keys: list[int],
) -> None:
    phone.tell("swipe", fingers=fingers, dir=way)
    await pc.until(lambda: len(pc.win.events) == 2 * len(keys))
    assert [vk for _, vk, down in pc.win.events if down] == keys


async def test_a_switch_ends_when_the_phone_falls_silent(pc: Pc, phone: PhoneEnd) -> None:
    phone.tell("switcher", phase="start")
    await pc.until(lambda: ("key", ALT, True) in pc.win.events)
    await pc.until(lambda: ("key", ALT, False) in pc.win.events)
    assert protocol.BEAT_LOST_MS < 1_000


async def test_four_fingers_open_the_launcher(
    pc: Pc, phone: PhoneEnd, monkeypatch: pytest.MonkeyPatch,
) -> None:
    started: list[tuple[str, ...]] = []
    monkeypatch.setattr(app, "start_opendex", lambda *arguments: started.append(arguments))
    phone.tell("launcher")
    await pc.until(lambda: bool(started))
    assert started == [("--launcher",)]
    await pc.until(lambda: pc.win.events == [("lend",)])


async def test_nothing_is_typed_behind_the_lock(pc: Pc, phone: PhoneEnd) -> None:
    pc.win.is_open = False
    await phone.hears("state")
    phone.tell("text", n=1, **{"del": 0}, ins="secret")
    phone.tell("key", key="enter", mods=[])
    phone.tell("swipe", fingers=3, dir="up")
    phone.tell("switcher", phase="start")
    phone.tell("ping", n=1)
    await phone.hears("pong")
    assert pc.win.events == []


# --- the text box ---

async def click(phone: PhoneEnd, button: str = "left") -> None:
    phone.tell("press", b=button, down=True, g=1, s=0, x=0, y=0)
    phone.tell("press", b=button, down=False, g=1, s=1, x=0, y=0)


async def test_a_click_into_a_text_box_brings_the_keyboard(pc: Pc, phone: PhoneEnd) -> None:
    pc.desk.has_focus = Caret(True, True)
    await click(phone)
    assert await phone.hears("caret") == {"t": "caret", "editable": True, "password": True}


async def test_the_program_is_asked_about_the_place_of_the_click(pc: Pc, phone: PhoneEnd) -> None:
    pc.desk.pointer_now = PointerNow(300, 40, 0, True)
    await click(phone)
    await phone.hears("caret")
    assert pc.desk.clicked_at == [(300, 40)]


@pytest.mark.parametrize(("at", "box", "is_in"), [
    ((300, 40), (100, 20, 500, 60), True), ((300, 80), (100, 20, 500, 60), True), ((300, 400), (100, 20, 500, 60), False),
    ((900, 40), (100, 20, 500, 60), False), (None, (100, 20, 500, 60), True), ((900, 40), None, True), ((900, 40), (0, 0, 0, 0), True),
])
def test_a_box_that_merely_has_the_focus_was_not_clicked(at: Any, box: Any, is_in: bool) -> None:
    assert went_into(at, box) == is_in


async def test_two_clicks_are_one_question(pc: Pc, phone: PhoneEnd) -> None:
    pc.desk.has_focus = Caret(True, False)
    await click(phone)
    await click(phone)
    await phone.hears("caret")
    await asyncio.sleep(2 * SETTLE_S)
    phone.tell("ping", n=7)
    assert await phone.hear() == {"t": "pong", "n": 7}


async def test_a_program_that_does_not_say_is_no_news(pc: Pc, phone: PhoneEnd) -> None:
    pc.desk.has_focus = None
    await click(phone)
    await asyncio.sleep(2 * SETTLE_S)
    pc.desk.has_focus = Caret(False, False)
    await click(phone, "right")
    await asyncio.sleep(2 * SETTLE_S)
    phone.tell("ping", n=8)
    assert await phone.hear() == {"t": "pong", "n": 8}
