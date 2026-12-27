"""A game controller that the phone sees as a real one, made of the state the UI sends (a controller on the PC, or the one drawn on the screen).

scrcpy's server creates it through the kernel's /dev/uhid and, from Android 15 on, ties it to the window's own virtual display. We describe
an Xbox 360 pad: Android ships a key layout for exactly that one, so every game reads the buttons the same way.

Wire format (scrcpy v4.x and v5.x):
    UHID_CREATE  (12): u16 id, u16 vendor, u16 product, u8 + name, u16 + report descriptor
    UHID_INPUT   (13): u16 id, u16 + report
    UHID_DESTROY (14): u16 id
"""
from __future__ import annotations

import struct
from dataclasses import dataclass
from typing import Any

_TYPE_UHID_CREATE = 12
_TYPE_UHID_INPUT = 13
_TYPE_UHID_DESTROY = 14

PAD_ID = 3                         # 1 and 2 are scrcpy's keyboard and mouse
_XBOX_360 = (0x045E, 0x028E)
_NAME = b"Microsoft X-Box 360 Pad"
FIRST_ANDROID = 15                 # an older one gives the pad to the phone's own screen, not to the window

READY = "ready"
DENIED = "denied"
OLD_ANDROID = "old_android"

# Report: X Y Rx Ry (u16, centre 0x8000), Z Rz (u16, 0..32767: the triggers), 16 buttons, a hat (0 at rest, 1 up, then clockwise).
_DESCRIPTOR = bytes.fromhex(
    "05010905 a101 a100"
    "0501 0930 0931 0933 0934 1500 27ffff0000 7510 9504 8102"
    "0501 0932 0935 1500 26ff7f 7510 9502 8102"
    "0509 1901 2910 1500 2501 9510 7501 8102"
    "0501 0939 1501 2508 7504 9501 8142"
    "c0 c0".replace(" ", "")
)

# The W3C "standard gamepad" (navigator.getGamepads) button numbers → the bits of the pad above. 6 and 7 are the triggers (they are
# axes), 12..15 the direction pad (the hat).
_BUTTON_BITS = {0: 0x0001, 1: 0x0002, 2: 0x0008, 3: 0x0010, 4: 0x0040, 5: 0x0080, 8: 0x0400, 9: 0x0800, 10: 0x2000, 11: 0x4000, 16: 0x1000}
_UP, _DOWN, _LEFT, _RIGHT = (1 << n for n in (12, 13, 14, 15))
_HAT = {
    (0, -1): 1, (1, -1): 2, (1, 0): 3, (1, 1): 4, (0, 1): 5, (-1, 1): 6, (-1, 0): 7, (-1, -1): 8, (0, 0): 0,
}


@dataclass(frozen=True)
class PadState:
    """``buttons``: bit n = standard button n. Sticks −1..1 (right and down are positive), triggers 0..1."""

    buttons: int = 0
    x: float = 0.0
    y: float = 0.0
    rx: float = 0.0
    ry: float = 0.0
    lt: float = 0.0
    rt: float = 0.0

    @classmethod
    def parse(cls, msg: dict[str, Any]) -> PadState:
        return cls(int(msg.get("b", 0)), *(float(msg.get(k, 0.0)) for k in ("x", "y", "rx", "ry", "lt", "rt")))


def _axis(value: float) -> int:
    return min(0xFFFF, max(0, round(0x8000 + min(1.0, max(-1.0, value)) * 0x7FFF)))


def _trigger(value: float) -> int:
    return round(min(1.0, max(0.0, value)) * 0x7FFF)


def report(state: PadState) -> bytes:
    bits = sum(bit for number, bit in _BUTTON_BITS.items() if state.buttons >> number & 1)
    across = bool(state.buttons & _RIGHT) - bool(state.buttons & _LEFT)
    down = bool(state.buttons & _DOWN) - bool(state.buttons & _UP)
    return struct.pack(
        "<HHHHHHHB", _axis(state.x), _axis(state.y), _axis(state.rx), _axis(state.ry), _trigger(state.lt), _trigger(state.rt),
        bits, _HAT[across, down],
    )


def serialize_create() -> bytes:
    return (struct.pack("!BHHHB", _TYPE_UHID_CREATE, PAD_ID, *_XBOX_360, len(_NAME)) + _NAME
            + struct.pack("!H", len(_DESCRIPTOR)) + _DESCRIPTOR)


def serialize_input(data: bytes) -> bytes:
    return struct.pack("!BHH", _TYPE_UHID_INPUT, PAD_ID, len(data)) + data


def serialize_destroy() -> bytes:
    return struct.pack("!BH", _TYPE_UHID_DESTROY, PAD_ID)


async def verdict(server: Any) -> str:
    """Whether the phone lets the server make a pad. Asked first, always: a server that may not open /dev/uhid ends, and the window with it."""
    if (server.android_release or 0) < FIRST_ANDROID:
        return OLD_ANDROID
    return READY if await server.may_open_uhid() else DENIED


class Gamepad:
    """The pad of one input connection. It is made by the first state that arrives and stays until ``remove``: a window that only loses the
    focus gets a state with nothing pressed, so that no game says "controller disconnected"."""

    def __init__(self) -> None:
        self._control: Any = None                 # the control socket that holds the pad (a rebuilt one has none yet)
        self._answer: tuple[Any, str] | None = None
        self._last: bytes | None = None

    async def update(self, session: Any, state: PadState) -> str | None:
        """Sends ``state``. Returns the phone's answer when it is new, to be told to the client."""
        server, control = session.server, session.control
        news = None
        if self._answer is None or self._answer[0] is not server:
            news = await verdict(server)
            self._answer = (server, news)
        if self._answer[1] != READY:
            return news
        if self._control is not control:
            await control.send(serialize_create())
            self._control, self._last = control, None
        data = report(state)
        if data != self._last:
            await control.send(serialize_input(data))
            self._last = data
        return news

    async def rest(self) -> None:
        if self._control is not None and self._last != (data := report(PadState())):
            await self._control.send(serialize_input(data))
            self._last = data

    async def remove(self) -> None:
        control, self._control, self._last = self._control, None, None
        if control is not None:
            await control.send(serialize_destroy())
