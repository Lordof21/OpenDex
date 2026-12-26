"""What a phone types on this PC, with keys of this PC's own keyboard wherever there is one: games
and some older programs see nothing else, and no program sees a shortcut without them."""
from __future__ import annotations

import time
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor

from . import habits as habits_of
from .habits import Habits
from .pointer import InputThread
from .win_input import ALT, CTRL, SHIFT, WINDOWS, WinInput

LETTER_APART_S, KEY_APART_S = 0.004, 0.016
PATIENCE_S, LOOK_S = 0.3, 0.01

# The names of docs/PHONE_APP_PROTOCOL.md, "Key names".
KEYS = {
    "enter": 0x0D, "backspace": 0x08, "delete": 0x2E, "tab": 0x09, "escape": 0x1B, "space": 0x20,
    "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27, "home": 0x24, "end": 0x23,
    "pageup": 0x21, "pagedown": 0x22, "insert": 0x2D, "printscreen": 0x2C, "win": WINDOWS,
    "media_play": 0xB3, **{f"f{number}": 0x6F + number for number in range(1, 13)},
}
MODIFIERS = {"ctrl": CTRL, "alt": ALT, "shift": SHIFT, "win": WINDOWS}
# Characters that are keys. Pasted lines end with one.
_AS_KEYS = {"\b": KEYS["backspace"], "\t": KEYS["tab"], "\n": KEYS["enter"], "\r": KEYS["enter"]}


class Keyboard:
    """One phone's typing, as long as its connection. The pauses are taken on a thread of its own,
    because the pointer must not wait for them; the keys go through the input thread."""

    def __init__(
        self, win: WinInput, thread: InputThread, sleep: Callable[[float], None] = time.sleep,
        habits: Habits = habits_of.WINDOWS,
    ) -> None:
        self._win = win
        self._habits = habits
        self._switch = MODIFIERS[habits.switch]
        self._thread = thread
        self._sleep = sleep
        self._typing = ThreadPoolExecutor(1, "typing")
        self._round = 0                        # what was left behind in an older one is not typed
        self._switches = False                 # Alt is down, and the system shows its windows

    def text(self, delete: int, insert: str) -> None:
        chars = "\b" * delete + insert.replace("\r\n", "\n")
        self._typing.submit(self._type, self._round, chars)

    def key(self, name: str, mods: Iterable[str]) -> None:
        """One key, or a shortcut. Those that lead to the lock screen are left out: Windows does not
        take them from a program, and half of one could stay pressed."""
        held = set(mods)
        if not self._habits.takes(name, held):
            return
        vk = KEYS.get(name) or ord(name.upper())
        self._typing.submit(self._press, self._round, vk, [
            MODIFIERS[mod] for mod in MODIFIERS if mod in held
        ])

    def drop(self) -> None:
        """What has not been typed yet stays untyped. No key of it is held: each goes down and up in
        one call."""
        self._round += 1

    def close(self) -> None:
        self.drop()
        self._typing.shutdown(wait=False, cancel_futures=True)

    # --- the typing thread ---

    def _type(self, began: int, chars: str) -> None:
        self._wait_for_hands(began)
        composes = self._win.composes()
        for char in chars:
            if began != self._round:
                return
            self._thread.post(self._letter, char, composes)
            self._sleep(LETTER_APART_S)

    def _press(self, began: int, vk: int, mods: list[int]) -> None:
        self._wait_for_hands(began)
        if began == self._round:
            self._thread.post(self._win.keys, _stroke(vk, mods))
            self._sleep(KEY_APART_S)

    def _wait_for_hands(self, began: int) -> None:
        """Somebody who holds Ctrl at the PC would turn the phone's letters into shortcuts."""
        for _ in range(round(PATIENCE_S / LOOK_S)):
            if began != self._round or not self._win.modifiers_held():
                return
            self._sleep(LOOK_S)

    # --- the input thread ---

    def switcher(self, phase: str, step: int) -> None:
        """The system's own switch between windows: open as long as Alt (on a Mac, Command) is held,
        chosen when it goes."""
        if phase in ("start", "step"):
            tab = _stroke(KEYS["tab"], (SHIFT,) if step < 0 else ())
            self._win.keys(tab if self._switches else [(self._switch, True), *tab])
            self._switches = True
        elif self._switches and phase == "cancel":
            self._win.keys(_stroke(KEYS["escape"], ()))
            self.release()
        else:
            self.release()

    def release(self) -> None:
        if self._switches:
            self._switches = False
            self._win.keys(((self._switch, False),))

    def _letter(self, char: str, composes: bool) -> None:
        if char in _AS_KEYS:
            self._win.keys(_stroke(_AS_KEYS[char], ()))
            return
        # An input method would take the keys and offer other characters for them.
        found = None if composes else self._win.stroke(char)
        if found is None:
            self._win.unicode(char)
        else:
            vk, shift = found
            self._win.keys(_stroke(vk, (SHIFT,) if shift else ()))


def _stroke(vk: int, mods: Iterable[int]) -> list[tuple[int, bool]]:
    down = [*mods, vk]
    return [(one, True) for one in down] + [(one, False) for one in reversed(down)]
