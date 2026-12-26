"""The keys of a Mac's keyboard, by the numbers that keyboard.py uses: those of Windows."""
from __future__ import annotations

from ..win_input import ALT, CTRL, SHIFT, WINDOWS

_LETTERS = dict(zip(
    "asdfhgzxcvbqweryt1234659780ouipljknm",
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 25, 26, 28,
     29, 31, 32, 34, 35, 37, 38, 40, 45, 46),
    strict=True,
))
_FUNCTION = (122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111)

PLUS, MINUS = 24, 27

CODES = {
    0x0D: 36, 0x08: 51, 0x2E: 117, 0x09: 48, 0x1B: 53, 0x20: 49,
    0x26: 126, 0x28: 125, 0x25: 123, 0x27: 124, 0x24: 115, 0x23: 119, 0x21: 116, 0x22: 121,
    0x2D: 114, 0x2C: 105,                          # insert is Help; print screen is F13
    SHIFT: 56, CTRL: 59, ALT: 58, WINDOWS: 55,
    **{0x70 + number: code for number, code in enumerate(_FUNCTION)},
    **{ord(char.upper()): code for char, code in _LETTERS.items()},
}
MEDIA_PLAY = 0xB3                                  # no key of the keyboard: a message of its own

# kCGEventFlagMask…
FLAGS = {SHIFT: 0x2_0000, CTRL: 0x4_0000, ALT: 0x8_0000, WINDOWS: 0x10_0000}
_PAD, _FN = 0x20_0000, 0x80_0000


def extra_flags(vk: int) -> int:
    """What the system's own shortcuts look for: arrows and function keys are "fn" keys there."""
    if 0x25 <= vk <= 0x28:
        return _PAD | _FN
    return _FN if 0x70 <= vk <= 0x7B or 0x21 <= vk <= 0x24 or vk == 0x2E else 0
