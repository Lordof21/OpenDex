"""win_input.py: what reaches `SendInput`, on a fake Windows; and, by hand on a real one, whether
every click arrives."""
from __future__ import annotations

import ctypes
import sys
import time
from typing import Any

import pytest

from opendex_remote import win_input
from opendex_remote.win_input import (
    CTRL, FINGER_CANCELS, FINGER_LANDS, FINGER_LIFTS, FINGER_MOVES, Contact, WinInput,
)

METRICS = {76: -1920, 77: 0, 78: 3840, 79: 1080}   # a second monitor on the left
SWAPPED = 23

# What VkKeyScanExW answers: the language is the low byte, as in Windows.
ENGLISH, TURKISH, GERMAN, JAPANESE = 0x0409_0409, 0x041F_041F, 0x0407_0407, 0x0411_0411
LETTERS = {"a": 0x041, "A": 0x141, "1": 0x031}
LAYOUTS = {
    ENGLISH: {"i": 0x049, "I": 0x149, "@": 0x132, "!": 0x131, "/": 0x0BF},
    TURKISH: {"ı": 0x049, "I": 0x149, "i": 0x0DE, "İ": 0x1DE, "ş": 0x0BA, "!": 0x131,
              "/": 0x137, "@": 0x651, "^": 0x133},
    GERMAN: {"@": 0x651, "^": 0x0DC, "/": 0x137},
    JAPANESE: {},
}
DEAD = "^"


class User32:
    """Only the functions whose answers matter; every other one says yes."""

    def __init__(self) -> None:
        self.metrics = dict(METRICS)
        self.takes = True
        self.layout = ENGLISH
        self.caps = False
        self.method_is_open = False
        self.sent: list[Any] = []
        self.frames: list[list[tuple[int, ...]]] = []
        self.answers: list[int] = []           # of the next touches: 0 is yes, else an error

    def __getattr__(self, name: str) -> Any:
        def function(*_arguments: Any) -> int:
            return 1

        setattr(self, name, function)
        return function

    def GetSystemMetrics(self, index: int) -> int:
        return self.metrics.get(index, 0)

    def MapVirtualKeyExW(self, vk: int, _kind: int, layout: int) -> int:
        assert layout == self.layout
        return {CTRL: 0x1D, 0x26: 0x48, 0x41: 0x1E}.get(vk, 0)

    def InjectTouchInput(self, count: int, contacts: Any) -> int:
        self.frames.append([
            (c.pointer.number, c.pointer.flags, c.pointer.place.x, c.pointer.place.y)
            for c in contacts[:count]])
        assert all(c.pointer.kind == 2 for c in contacts[:count])
        error = self.answers.pop(0) if self.answers else 0
        ctypes.set_last_error(error)           # type: ignore[attr-defined,unused-ignore]
        return int(error == 0)

    def GetKeyboardLayout(self, _thread: int) -> int:
        return self.layout

    def GetKeyState(self, _vk: int) -> int:
        return int(self.caps)

    def VkKeyScanExW(self, char: str, layout: int) -> int:
        """The key, and above it what is held: 1 Shift, 2 Ctrl, 4 Alt. -1 without one."""
        return {**LETTERS, **LAYOUTS[layout]}.get(char, -1)

    def ToUnicodeEx(
        self, vk: int, _scan: int, state: Any, said: Any, _size: int, flags: int, layout: int,
    ) -> int:
        assert flags == 4, "the question must not change what is typed next"
        shift, caps = state[0x10] >> 7, state[0x14]
        for char, found in {**LETTERS, **LAYOUTS[layout]}.items():
            held = shift ^ caps if char.isalpha() else shift
            if found == vk | held << 8:
                said.value = char
                return -1 if char in DEAD else 1
        return 0

    def SendMessageTimeoutW(self, *arguments: Any) -> int:
        arguments[-1]._obj.value = self.method_is_open
        return 1

    def SendInput(self, count: int, array: Any, _size: int) -> int:
        if not self.takes:
            return 0
        self.sent.extend(type(event).from_buffer_copy(event) for event in array)
        return count


class Function:
    """Takes `restype` and `argtypes`, which a bound method does not."""

    def __init__(self, function: Any) -> None:
        self.function = function

    def __call__(self, *arguments: Any) -> Any:
        return self.function(*arguments)


@pytest.fixture
def user32(monkeypatch: pytest.MonkeyPatch) -> User32:
    fake = User32()
    for name in (
        "GetSystemMetrics", "MapVirtualKeyExW", "SendInput", "GetKeyboardLayout", "GetKeyState",
        "VkKeyScanExW", "ToUnicodeEx", "SendMessageTimeoutW", "InjectTouchInput",
    ):
        setattr(fake, name, Function(getattr(fake, name)))
    monkeypatch.setattr(ctypes, "WinDLL", lambda _name, **_: fake, raising=False)
    monkeypatch.setattr(ctypes, "WINFUNCTYPE", ctypes.CFUNCTYPE, raising=False)
    monkeypatch.setattr(win_input, "_ALLOWED_FOR_S", -1)
    errors = [0]
    monkeypatch.setattr(
        ctypes, "set_last_error", lambda code: errors.__setitem__(0, code), raising=False)
    monkeypatch.setattr(ctypes, "get_last_error", lambda: errors[0], raising=False)
    return fake


def mice(user32: User32) -> list[tuple[int, int, int, int]]:
    def signed(data: int) -> int:
        return data - 2**32 if data >= 2**31 else data

    return [(e.mouse.flags, e.mouse.dx, e.mouse.dy, signed(e.mouse.data)) for e in user32.sent]


def test_a_place_is_a_share_of_the_whole_desktop(user32: User32) -> None:
    win = WinInput()
    for x, y in ((-1920, 0), (0, 540), (1919, 1079)):
        assert win.move_to(x, y)
    places = [(x, y) for _, x, y, _ in mice(user32)]
    # Windows turns them back the way it documents: position * size / 65,536
    assert [(x * 3840 // 65_536 - 1920, y * 1080 // 65_536) for x, y in places] == [
        (-1920, 0), (0, 540), (1919, 1079),
    ]
    assert {event.mouse.extra for event in user32.sent} == {win_input.MARK}


DOWN, MOVED, UP, GONE = 0x1_0006, 0x2_0006, 0x4_0000, 0x4_8000


def test_fingers_land_move_and_lift_in_one_frame_each(user32: User32) -> None:
    win = WinInput()
    assert win.touch([Contact(0, FINGER_LANDS, 10, 20)])
    assert win.touch([Contact(0, FINGER_MOVES, 11, 20), Contact(1, FINGER_LANDS, 5, 5)])
    assert win.touch([Contact(0, FINGER_LIFTS, 11, 20), Contact(1, FINGER_CANCELS, 5, 5)])
    assert user32.frames == [
        [(0, DOWN, 10, 20)], [(0, MOVED, 11, 20), (1, DOWN, 5, 5)],
        [(0, UP, 11, 20), (1, GONE, 5, 5)],
    ]


def test_a_frame_that_came_too_soon_is_sent_once_more(user32: User32) -> None:
    win, one = WinInput(), [Contact(0, FINGER_LANDS, 1, 1)]
    user32.answers = [21]
    assert win.touch(one) and len(user32.frames) == 2
    user32.answers = [21, 21]
    assert not win.touch(one) and len(user32.frames) == 4
    user32.answers = [5]                       # a window of higher rights
    assert not win.touch(one) and len(user32.frames) == 5
    assert win.refused == 2


def test_behind_the_lock_nothing_is_touched(user32: User32) -> None:
    user32.OpenInputDesktop = Function(lambda *_: 0)
    assert not WinInput().touch([Contact(0, FINGER_LANDS, 1, 1)])
    assert user32.frames == []


def test_a_click_moves_first_and_apart(user32: User32) -> None:
    WinInput().button("left", True, (0, 0))
    assert [flags for flags, *_ in mice(user32)] == [0xC001, 0x0002]


def test_a_swapped_button_comes_up_as_it_went_down(user32: User32) -> None:
    win = WinInput()
    user32.metrics[SWAPPED] = 1
    win.button("left", True, None)
    user32.metrics[SWAPPED] = 0
    win.button("left", False, None)
    win.button("middle", True, None)
    assert [flags for flags, *_ in mice(user32)] == [0x0008, 0x0010, 0x0020]


def test_the_wheel_keeps_what_is_less_than_a_unit(user32: User32) -> None:
    win = WinInput()
    for _ in range(10):
        win.wheel(-0.75, 0.25)
    turned = mice(user32)
    assert sum(data for flags, _, _, data in turned if flags == 0x0800) == -7
    assert sum(data for flags, _, _, data in turned if flags == 0x1000) == 2


def test_keys_travel_as_scan_codes(user32: User32) -> None:
    up_arrow, print_screen, letter = 0x26, 0x2C, 0x41
    WinInput().keys(((CTRL, True), (up_arrow, True), (letter, False), (print_screen, True)))
    keys = [(e.key.vk, e.key.scan, e.key.flags) for e in user32.sent]
    assert keys == [
        (CTRL, 0x1D, 0x8), (up_arrow, 0x48, 0x9), (letter, 0x1E, 0xA), (print_screen, 0, 0),
    ]


@pytest.mark.parametrize(("layout", "keys", "without"), [
    (ENGLISH, "aAiI1@!/", "ıİş😀"),
    (TURKISH, "aAıIiİş1!/", "@^😀"),       # AltGr+Q, and a key that waits for the next letter
    (GERMAN, "aA1/", "@^ı"),
])
def test_a_character_has_its_own_key_or_none(
    user32: User32, layout: int, keys: str, without: str,
) -> None:
    user32.layout = layout
    win = WinInput()
    expected = {**LETTERS, **LAYOUTS[layout]}
    for char in keys:
        assert win.stroke(char) == (expected[char] & 0xFF, bool(expected[char] >> 8)), char
    assert [win.stroke(char) for char in without] == [None] * len(without)


def test_caps_lock_does_not_turn_a_letter_around(user32: User32) -> None:
    user32.caps = True
    win = WinInput()
    assert win.stroke("a") is None and win.stroke("A") is None
    assert win.stroke("1") == (0x31, False)


def test_an_input_method_counts_only_while_it_is_open(user32: User32) -> None:
    win = WinInput()
    user32.method_is_open = True
    assert not win.composes(), "an English window has none"
    user32.layout = JAPANESE
    assert win.composes()
    user32.method_is_open = False
    assert not win.composes()


def test_a_character_without_a_key_travels_in_its_halves(user32: User32) -> None:
    WinInput().unicode("ş")
    WinInput().unicode("😀")
    sent = [(e.key.vk, e.key.scan, e.key.flags) for e in user32.sent]
    assert sent == [
        (0, unit, flags) for unit in (0x015F, 0xD83D, 0xDE00) for flags in (0x4, 0x6)
    ]


def test_a_release_that_was_turned_away_is_sent_later(user32: User32) -> None:
    win = WinInput()
    win.button("left", True, None)
    user32.takes = False
    assert not win.button("left", False, (5, 5))
    assert not win.move_to(1, 1)
    assert win.refused == 2
    user32.takes = True
    win.release_owed()
    win.release_owed()
    assert [flags for flags, *_ in mice(user32)] == [0x0002, 0x0004], "once, and without the move"


@pytest.mark.windows
@pytest.mark.skipif(sys.platform != "win32", reason="a real mouse")
def test_every_click_arrives_in_a_real_window() -> None:
    import tkinter

    from opendex_remote.__main__ import prepare_process
    from opendex_remote.pointer import InputThread, Pointer

    prepare_process()
    window = tkinter.Tk()
    window.attributes("-topmost", True)
    window.geometry("300x300+200+200")
    clicks: list[tuple[int, int]] = []
    window.bind("<ButtonRelease-1>", lambda event: clicks.append((event.x_root, event.y_root)))
    window.update()
    win = WinInput()
    target = (window.winfo_rootx() + 150, window.winfo_rooty() + 150)
    win.move_to(*target)
    thread = InputThread(win)
    thread.start()
    pointer = Pointer(win, thread, lambda: False, lambda: None)
    for click in range(200):
        thread.post(pointer.press, "left", True, click, 0, 0, 0)
        thread.post(pointer.press, "left", False, click, 1, 0, 0)
    end = time.monotonic() + 15
    while len(clicks) < 200 and time.monotonic() < end:
        window.update()
    window.destroy()
    thread.stop()
    assert clicks == [target] * 200


def test_a_release_that_is_refused_again_and_again_waits_once(user32: User32) -> None:
    keyboard = WinInput()
    keyboard.allowed = lambda: False  # type: ignore[method-assign]
    for _ in range(5):
        keyboard.keys(((0x41, False),))
    assert len(keyboard._owed) == 1
