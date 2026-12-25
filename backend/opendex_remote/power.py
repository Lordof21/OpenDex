"""Locks this PC or puts it to sleep, five seconds after the phone has asked. The countdown runs
here: whoever presses "lock" and puts the phone into a pocket has a locked PC all the same."""
from __future__ import annotations

import asyncio
import ctypes
import logging
from collections.abc import Callable
from typing import Any, Protocol

log = logging.getLogger(__name__)

COUNT_S = 5
TICK_S = 1.0
DONE, CANCELLED = 0, -1                        # in place of the seconds that are left


class Switch(Protocol):
    """What Windows does with the PC."""

    def can_sleep(self) -> bool: ...

    def lock(self) -> bool: ...

    def sleep(self) -> bool:
        """Returns when the PC has woken up."""
        ...


class WindowsSwitch:
    def __init__(self) -> None:
        self._user32: Any = ctypes.WinDLL("user32")
        self._powrprof: Any = ctypes.WinDLL("powrprof")
        self._user32.LockWorkStation.restype = ctypes.c_int
        self._powrprof.IsPwrSuspendAllowed.restype = ctypes.c_ubyte
        self._powrprof.SetSuspendState.argtypes = (ctypes.c_ubyte,) * 3
        self._powrprof.SetSuspendState.restype = ctypes.c_ubyte

    def can_sleep(self) -> bool:
        return bool(self._powrprof.IsPwrSuspendAllowed())

    def lock(self) -> bool:
        return bool(self._user32.LockWorkStation())

    def sleep(self) -> bool:
        hibernate, force, without_wake_events = False, False, False
        return bool(self._powrprof.SetSuspendState(hibernate, force, without_wake_events))


class Power:
    """`tell` gets what is counted down and the seconds that are left."""

    def __init__(self, switch: Switch, tell: Callable[[str, int], None]) -> None:
        self._switch = switch
        self._tell = tell
        self._act: str | None = None           # what is being counted down
        self._task: asyncio.Task[None] | None = None
        self.can_sleep = switch.can_sleep()

    def request(self, act: str) -> None:
        """`lock` or `sleep`. Takes the place of a countdown that is running."""
        self.stop()
        self._act = act
        self._task = asyncio.create_task(self._count(act))

    async def lock_now(self) -> None:
        """Without the countdown: whoever has taken an app along has said that they are leaving."""
        self.stop()
        if not await asyncio.to_thread(self._switch.lock):
            log.warning("Windows refused to lock")

    def cancel(self) -> None:
        act = self._act
        if act is not None:
            self.stop()
            self._tell(act, CANCELLED)

    def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
        self._act = self._task = None

    async def _count(self, act: str) -> None:
        for left in range(COUNT_S, 0, -1):
            self._tell(act, left)
            await asyncio.sleep(TICK_S)
        self._act = None                       # from here on nobody can take it back
        self._tell(act, DONE)
        # The phones hear of the sleep the way they do when someone here chooses it (tray.py).
        work = self._switch.lock if act == "lock" else self._switch.sleep
        if not await asyncio.to_thread(work):
            log.warning("Windows refused to %s", act)
