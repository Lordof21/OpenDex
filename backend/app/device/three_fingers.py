"""HyperOS' shortcuts for three fingers, switched off while the phone app's touchpad is in front.

Three fingers down is a screenshot there, three that rest a partial one — and on the pad they are the desktop and the switcher.
Whoever feels them first wins, and that is the system: the gesture never reaches the PC. The app may not write these settings;
the shell may, and HyperOS follows at once (measured 2026-12-25: `dumpsys window policy` names the new function right away).

They are the user's, for every app of the phone, so they must come back whatever happens: a cable that is pulled, a PC that falls
asleep, a backend that dies. So nobody here promises to write them back. The change is made by a shell on the phone that then waits
on its input (:data:`HOLD_CMD`). A line of text says that the pad is no longer in front, and the shell puts everything back. An
input that just ends is a connection that broke: the pad is still under the fingers and nobody could switch the shortcuts off
again, so the shell keeps them off until the user leaves the app, and puts them back then. The user's values also lie on the phone (`opendex_three_fingers_original`); should that shell be killed, the next
connection finds them (:data:`RESTORE_CMD`).
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import Any
from collections.abc import Awaitable, Callable

from app.device import android_shell
from app.events import Coalescer, cancel_and_wait

log = logging.getLogger(__name__)

KEYS = ("three_gesture_down", "three_gesture_long_press", "three_gesture_horizontal", "three_gesture_up")
ORIGINAL_KEY = "opendex_three_fingers_original"
OFF = "none"
GIVE_BACK_S = 3.0
AGAIN_S = 2.0
BACK_WORD = b"back\n"

_KEYS = " ".join(KEYS)
# "<who holds it>,<value>,<value>,…": of a second shell that still ends while a new one already holds, only the new one counts.
# A value that the user has chosen meanwhile stays.
_PUT_BACK = (
    f'b=${{b#*,}}; for k in {_KEYS}; do v=${{b%%,*}}; b=${{b#*,}}; '
    f'[ "$v" = null ] || [ "$v" = {OFF} ] || [ "$(settings get system $k)" != {OFF} ] || settings put system $k "$v"; done; '
    f'settings delete secure {ORIGINAL_KEY} >/dev/null'
)
# Nothing is resumed on a phone that is locked or asleep. About 30 ms, and asked only while the connection is down.
_APP_IN_FRONT = "dumpsys activity activities | grep ResumedActivity | grep -qE ' com[.]opendex[.]phone([.]dev)?/'"
RESTORE_CMD = f'b=$(settings get secure {ORIGINAL_KEY}); if [ "$b" != null ]; then {_PUT_BACK}; fi'
HOLD_CMD = (
    f"trap '' HUP; b=$(settings get secure {ORIGINAL_KEY}); "
    f'if [ "$b" = null ]; then o=; for k in {_KEYS}; do o="$o$(settings get system $k),"; done; else o=${{b#*,}}; fi; '
    f'settings put secure {ORIGINAL_KEY} "$$,$o"; '
    f'for k in {_KEYS}; do v=$(settings get system $k); [ "$v" = null ] || [ "$v" = {OFF} ] || settings put system $k {OFF}; done; '
    f'read -r w; while [ -z "$w" ] && b=$(settings get secure {ORIGINAL_KEY}) && [ "${{b%%,*}}" = "$$" ] && {_APP_IN_FRONT}; do sleep 1; done; '
    f'b=$(settings get secure {ORIGINAL_KEY}); if [ "${{b%%,*}}" = "$$" ]; then {_PUT_BACK}; fi'
)


class ThreeFingerLease:
    """Whoever shows the pad claims the fingers (`claim`); held while the claimed phone is the one that adb is connected to."""

    def __init__(
        self,
        adb: Any,
        serial_getter: Callable[[], str | None],
        android_id_getter: Callable[[], str | None],
        allowed: Callable[[], bool],
        *,
        is_xiaomi: Callable[[Any, str], Awaitable[bool]] = android_shell.is_miui_or_hyperos,
    ) -> None:
        self._adb = adb
        self._serial = serial_getter
        self._android_id = android_id_getter
        self._allowed = allowed
        self._is_xiaomi = is_xiaomi
        self._claims: dict[object, frozenset[str]] = {}
        self._lock = asyncio.Lock()
        self._shell: asyncio.subprocess.Process | None = None
        self._on: str | None = None                      # the serial it runs on
        self._watch: asyncio.Task[None] | None = None
        self._recovered_for: str | None = None
        self.request_sync = Coalescer(lambda: self.sync(), "three-finger-sync")

    @property
    def held(self) -> bool:
        return self._shell is not None and self._shell.returncode is None

    def claim(self, owner: object, android_ids: frozenset[str]) -> None:
        """The phones whose pad is in front, by one line to the phone app. None: it does not want any."""
        if android_ids:
            self._claims[owner] = android_ids
        else:
            self._claims.pop(owner, None)
        self.request_sync()

    async def sync(self) -> None:
        serial = self._serial()
        async with self._lock:
            wanted = bool(serial) and self._allowed() and any(self._android_id() in ids for ids in self._claims.values())
            if self._shell is not None and (not wanted or serial != self._on or not self.held):
                await self._give_back()
            if not serial or not await self._is_xiaomi(self._adb, serial):
                return
            if self._recovered_for != serial:
                self._recovered_for = serial
                if not wanted:
                    await self._recover(serial)
            if wanted and self._shell is None:
                await self._hold(serial)

    async def release(self) -> None:
        """The phone is let go, or OpenDeX closes."""
        async with self._lock:
            await self._give_back()
        self._recovered_for = None

    async def _hold(self, serial: str) -> None:
        try:
            self._shell = await self._adb.hold_shell(HOLD_CMD, serial=serial)
        except Exception as exc:  # noqa: BLE001 — a comfort: the pad works without it
            log.warning("[ThreeFingers] could not be switched off: %s", exc)
            return
        self._on = serial
        self._watch = asyncio.create_task(self._watch_over(self._shell), name="three-finger-watch")
        log.info("[ThreeFingers] the phone's shortcuts are off while its pad is in front")

    async def _watch_over(self, shell: asyncio.subprocess.Process) -> None:
        """It ended by itself: the line broke. When there is another one it is taken up again."""
        await shell.wait()
        await asyncio.sleep(AGAIN_S)
        self.request_sync()

    async def _give_back(self) -> None:
        shell, self._shell, self._on = self._shell, None, None
        watch, self._watch = self._watch, None
        await cancel_and_wait(watch)
        if shell is None:
            return
        with contextlib.suppress(OSError):
            if shell.stdin is not None:
                shell.stdin.write(BACK_WORD)
                shell.stdin.close()                      # what the shell on the phone waits for
        try:
            await asyncio.wait_for(shell.wait(), GIVE_BACK_S)
        except TimeoutError:
            with contextlib.suppress(ProcessLookupError):
                shell.kill()                             # the connection ends with it, and so the input over there
        log.info("[ThreeFingers] the phone's shortcuts are the user's again")

    async def _recover(self, serial: str) -> None:
        try:
            await self._adb.shell(RESTORE_CMD, serial=serial, timeout_s=3.0)
        except Exception as exc:  # noqa: BLE001 — the values still lie on the phone
            log.debug("[ThreeFingers] nothing recovered: %s", exc)
