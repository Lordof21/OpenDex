"""Hybrid keyboard injection.

Two paths, chosen per character by :func:`classify_char`:

  * ASCII / plain keycode-representable input  → INJECT_KEYCODE (clipboard never
    touched);
  * characters with no simple keycode (ç ğ ı ö ş ü …) → SET_CLIPBOARD of that ONE
    character with paste=true. **NO clipboard backup** — Android 10+ only lets the
    focused app or the IME *read* the clipboard; a shell-context reader silently
    gets an empty string, so a "backup" would overwrite the user's clipboard with
    nothing (worse than doing nothing). Writing still works; only reading is
    restricted. :class:`SpecialTyper` needs no clipboard, but it needs OpenDeX's
    phone app.

Shortcut layering: window-manager shortcuts (Alt+Tab, Ctrl+W) NEVER
reach this module — the frontend's windowStore consumes them. Only in-app
shortcuts (Ctrl+C/V/A/Z…) arrive here.
"""
from __future__ import annotations

import asyncio
import logging
import struct
from collections.abc import Awaitable, Callable
from enum import IntEnum
from itertools import groupby
from typing import TYPE_CHECKING, Literal, Protocol

from app.events import spawn_background

if TYPE_CHECKING:
    from app.device.device_daemon_client import DeviceDaemonClient

log = logging.getLogger(__name__)

_TYPE_INJECT_KEYCODE = 0
_TYPE_INJECT_TEXT = 1
_TYPE_SET_CLIPBOARD = 9

_CLIPBOARD_SEQUENCE_NONE = 0  # no ack requested

KEYCODE_PASTE = 279  # pastes the phone's clipboard into the focused field


class KeyAction(IntEnum):
    DOWN = 0
    UP = 1


class MetaState(IntEnum):
    NONE = 0
    SHIFT_ON = 0x1
    ALT_ON = 0x02
    CTRL_ON = 0x1000


# Android AKEYCODE values for directly injectable input.
_ANDROID_KEYCODES: dict[str, int] = {
    **{chr(ord("a") + i): 29 + i for i in range(26)},   # KEYCODE_A..Z
    **{chr(ord("0") + i): 7 + i for i in range(10)},    # KEYCODE_0..9
    " ": 62, "\n": 66, "\t": 61,
    ",": 55, ".": 56, "-": 69, "=": 70, "/": 76, ";": 74, "'": 75,
    "[": 71, "]": 72, "\\": 73, "`": 68,
}

_NAMED_KEYCODES: dict[str, int] = {
    "enter": 66, "backspace": 67, "delete": 112, "escape": 111, "back": 4, "app_switch": 187, "android_home": 3,
    "arrowup": 19, "arrowdown": 20, "arrowleft": 21, "arrowright": 22,
    "home": 122, "end": 123, "pageup": 92, "pagedown": 93, "tab": 61,
}

_MODIFIER_META: dict[str, MetaState] = {
    "ctrl": MetaState.CTRL_ON,
    "shift": MetaState.SHIFT_ON,
    "alt": MetaState.ALT_ON,
}


# The modifier KEYS themselves: an EditText extends a selection only when it saw Shift go down, not from the meta bits alone.
_MODIFIER_KEYCODES: dict[str, int] = {"ctrl": 113, "shift": 59, "alt": 57}


class ControlWriter(Protocol):
    async def send(self, payload: bytes) -> None: ...


def classify_char(char: str) -> Literal["ascii", "special"]:
    """Decides the injection path. Characters that can be expressed as a basic unshifted keycode go ascii."""
    if len(char) != 1:
        raise ValueError("classify_char expects a single character")
    lowered = char.lower()
    if lowered in _ANDROID_KEYCODES:
        return "ascii"
    return "special"


def keycode_for(char_or_name: str) -> int | None:
    lowered = char_or_name.lower()
    if lowered in _NAMED_KEYCODES:
        return _NAMED_KEYCODES[lowered]
    return _ANDROID_KEYCODES.get(lowered)


def serialize_keycode(
    keycode: int, action: KeyAction, meta_state: int = MetaState.NONE, repeat: int = 0
) -> bytes:
    return struct.pack(
        "!BBiii", _TYPE_INJECT_KEYCODE, action, keycode, repeat, meta_state
    )


def serialize_set_clipboard(text: str, *, paste: bool) -> bytes:
    raw = text.encode("utf-8")
    return (
        struct.pack(
            "!BQB", _TYPE_SET_CLIPBOARD, _CLIPBOARD_SEQUENCE_NONE, 1 if paste else 0
        )
        + struct.pack("!I", len(raw))
        + raw
    )


async def inject_keycode(
    control: ControlWriter,
    keycode: int,
    action: KeyAction,
    meta_state: int = MetaState.NONE,
) -> None:
    await control.send(serialize_keycode(keycode, action, meta_state))


async def inject_key_press(
    control: ControlWriter, keycode: int, meta_state: int = MetaState.NONE
) -> None:
    await inject_keycode(control, keycode, KeyAction.DOWN, meta_state)
    await asyncio.sleep(0.005)
    await inject_keycode(control, keycode, KeyAction.UP, meta_state)


async def inject_special_char(control: ControlWriter, char: str) -> None:
    """Clipboard path — writes ONE character and triggers paste.
    Supports all Unicode characters including Extended-A Turkish characters (ğ, ş, ı, Ğ, Ş, İ)."""
    if classify_char(char) != "special":
        raise ValueError("this character has a keycode; use inject_key_press instead")
    # Never the character itself: this path carries typed text (passwords with ş/ğ/ı included) into a persistent log.
    log.debug("📋 [Keyboard:CLIPBOARD] Injecting one Unicode character via clipboard paste")
    await control.send(serialize_set_clipboard(char, paste=True))


async def inject_text(control: ControlWriter, text: str) -> None:
    """Real-time typing: characters are injected as they arrive — never batched
."""
    for char in text:
        if classify_char(char) == "ascii":
            keycode = keycode_for(char)
            assert keycode is not None
            meta = MetaState.SHIFT_ON if char.isalpha() and char.isupper() else MetaState.NONE
            await inject_key_press(control, keycode, meta)
        else:
            await inject_special_char(control, char)


async def inject_shortcut(
    control: ControlWriter, modifiers: list[str], key: str
) -> None:
    """In-app shortcuts and caret movement (Ctrl+C/A/Z, Ctrl+←/→ by word, Shift to select): sent the way a physical
    Bluetooth keyboard sends them — the modifiers go down, the key is pressed, the modifiers come up."""
    keycode = keycode_for(key)
    if keycode is None:
        raise ValueError("no Android keycode for this key")
    meta = MetaState.NONE
    held: list[str] = []
    try:
        for mod in (m.lower() for m in modifiers):
            if mod not in _MODIFIER_META or mod in held:
                continue
            meta |= _MODIFIER_META[mod]
            held.append(mod)
            await inject_keycode(control, _MODIFIER_KEYCODES[mod], KeyAction.DOWN, meta)
        await inject_key_press(control, keycode, meta)
    finally:
        # Also after a failure: a modifier left down would turn every later letter into a shortcut.
        for mod in reversed(held):
            meta &= ~_MODIFIER_META[mod]
            await inject_keycode(control, _MODIFIER_KEYCODES[mod], KeyAction.UP, meta)


class SpecialTyper:
    """Letters that have no keycode, written straight into the text field by the keyboard of OpenDeX's phone app.

    That keyboard stands in for the user's own one, so it is in use only while such letters come: the first one still goes
    through the clipboard while the keyboard is being opened, and a minute after the last one it is given back.

    Keycodes and letters reach the phone by two different ways. Whoever sends a key therefore holds :attr:`order`."""

    LONGEST = 100               # the app takes 200 UTF-16 units, and a character may be two
    IDLE_S = 60.0
    AGAIN_S = 30.0              # after the phone refused the keyboard
    SETTLE_S = 0.15             # a paste is still on its way when the clipboard message has been sent

    def __init__(
        self, daemon: Callable[[], DeviceDaemonClient | None], wanted: Callable[[], Awaitable[bool]], pasting: Callable[[], None],
    ) -> None:
        self.order = asyncio.Lock()
        self.window_id: str | None = None      # where the letters go, while the keyboard is in use
        self._daemon, self._wanted, self._pasting = daemon, wanted, pasting
        self._needed = self._open = False      # what is asked of the phone; what it has confirmed
        self._switching = asyncio.Lock()
        self._opening: asyncio.Task[None] | None = None
        self._idle: asyncio.TimerHandle | None = None
        self._not_before = self._pasted_at = float("-inf")

    async def write(self, control: ControlWriter, text: str, *, window_id: str, package: str) -> None:
        """Types ``text`` into the app ``package``. The caller holds :attr:`order`."""
        for special, run in groupby(text, lambda char: classify_char(char) == "special"):
            part = "".join(run)
            if special:
                await self._letters(control, part, window_id, package)
            else:
                await inject_text(control, part)

    async def _letters(self, control: ControlWriter, text: str, window_id: str, package: str) -> None:
        daemon = self._daemon()
        if daemon is None or not await self._wanted():
            await self._paste(control, text)
            return
        self._keep(window_id)
        for start in range(0, len(text), self.LONGEST):
            part = text[start:start + self.LONGEST]
            if not self._open:
                self._ask_for_keyboard()
                await self._paste(control, part)
                continue
            await asyncio.sleep(self._pasted_at + self.SETTLE_S - asyncio.get_running_loop().time())
            answer = await daemon.companion_call("type", {"text": part, "package": package})
            if answer.get("ok"):
                continue
            code = answer.get("code")
            log.debug("[Keyboard:DIRECT] %d characters not written: %s", len(part), code)
            if code == "timeout":
                # They may have arrived all the same. Pasting them too would write them twice.
                self._let_go()
                continue
            if code == "not_active":
                self._open = False             # the user took their own keyboard back; asked for again with the next letter
            await self._paste(control, part)

    async def _paste(self, control: ControlWriter, text: str) -> None:
        self._pasting()
        for char in text:
            await inject_special_char(control, char)
        self._pasted_at = asyncio.get_running_loop().time()

    def _keep(self, window_id: str) -> None:
        self.window_id = window_id
        if self._idle is not None:
            self._idle.cancel()
        self._idle = asyncio.get_running_loop().call_later(self.IDLE_S, self._let_go)

    def _ask_for_keyboard(self) -> None:
        self._needed = True
        if asyncio.get_running_loop().time() >= self._not_before and (self._opening is None or self._opening.done()):
            self._opening = spawn_background(self._switch(True), "phone-keyboard-on")

    async def _switch(self, on: bool) -> None:
        async with self._switching:
            daemon = self._daemon()
            # Without a daemon there is nothing to give back: it does that itself when this PC is gone.
            if on is not self._needed or daemon is None:
                return
            answer = await daemon.companion_ime(on)
            if answer.get("ok"):
                self._open = on and self._needed
                return
            log.warning("[Keyboard:DIRECT] the phone's keyboard was not switched %s: %s", "on" if on else "off", answer.get("code"))
            if on:
                self._not_before = asyncio.get_running_loop().time() + self.AGAIN_S

    def _let_go(self) -> asyncio.Task[None] | None:
        if self._idle is not None:
            self._idle.cancel()
        was_needed, self._needed, self._open = self._needed, False, False
        self._idle = self.window_id = None
        return spawn_background(self._switch(False), "phone-keyboard-off") if was_needed else None

    async def release(self) -> None:
        """Gives the user's keyboard back: the window is closed, the phone is let go, or nobody types."""
        task = self._let_go()
        if task is not None:
            await task

    async def left_over(self) -> None:
        """The phone still uses the app's keyboard. Unless letters are being typed now, an earlier run left it there."""
        await self._switch(False)
