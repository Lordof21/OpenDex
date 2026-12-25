"""What a phone's gestures do to the mouse, and the one thread that does it.

A motion packet carries the whole way of its gesture, so a lost one is made up for by the next.
The pointer is placed absolutely: Windows would bend a relative way with its own speed curve once
more, on top of the phone's.
"""
from __future__ import annotations

import asyncio
import logging
import math
import threading
import time
from collections import deque
from collections.abc import Callable
from functools import partial
from queue import Empty, SimpleQueue
from typing import Any

from .protocol import Motion
from .win_input import CTRL, Monitor, WinInput

log = logging.getLogger(__name__)

POINTER, SCROLL, ZOOM, RAW = range(4)

PIXELS_PER_MM = 12.0            # at 100 % scale
WHEEL_PER_MM = 18.0
WHEEL_PER_LOG = 120 / math.log(1.1)
STRAY_PIXELS = 3
AWAY_S = 10.0                   # after that the user may not know any more where the pointer is
CLICK_APART_S = 0.020           # the taskbar of Windows 11 misses anything shorter
RECENT_MS = 80
GLIDE_S, GLIDE_FROM, GLIDE_TO, GLIDE_STEP_S = 0.325, 150.0, 20.0, 1 / 120

Beside = Callable[[], bool]


class InputThread:
    """The thread `input`: the only one that moves the mouse or presses a key. Work runs in the
    order in which it was posted; between two pieces of work a scroll may glide on, or a finger that
    rests is told again."""

    def __init__(self, win: WinInput) -> None:
        self._win = win
        self._work: SimpleQueue[Callable[[], object] | None] = SimpleQueue()
        self._thread = threading.Thread(target=self._run, name="input", daemon=True)
        # One hand at a time, whoever's it is. Returns False when it is over.
        self.beside: Beside | None = None

    def start(self) -> None:
        self._thread.start()

    def post(self, work: Callable[..., object], *arguments: Any) -> None:
        self._work.put(partial(work, *arguments))

    async def do(self, work: Callable[..., object], *arguments: Any) -> None:
        """Returns when it has run."""
        loop = asyncio.get_running_loop()
        done = asyncio.Event()
        self.post(work, *arguments)
        self.post(loop.call_soon_threadsafe, done.set)
        await done.wait()

    def stop(self) -> None:
        """What was posted before still runs."""
        self._work.put(None)
        self._thread.join(0.2)

    def _run(self) -> None:
        self._win.raise_priority()
        while True:
            try:
                work = self._work.get(block=self.beside is None)
            except Empty:
                time.sleep(GLIDE_STEP_S)   # a high-resolution timer on Windows
                work = self._go_on
            if work is None:
                return
            try:
                work()
            except Exception:   # one broken piece of work must not take the mouse away
                log.exception("input work failed")

    def _go_on(self) -> None:
        if self.beside is not None and not self.beside():
            self.beside = None


class Pointer:
    """One phone's hand on the mouse. Lives as long as its connection; every method runs on the
    input thread."""

    def __init__(
        self, win: WinInput, thread: InputThread, looks_around: Callable[[], bool],
        returned: Callable[[], None],
        clock: Callable[[], float] = time.perf_counter,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._win = win
        self._thread = thread
        self._looks_around = looks_around
        self._returned = returned
        self._clock = clock
        self._sleep = sleep

        self._gesture: int | None = None
        self._seq = 0
        self._way = (0, 0)

        self._held: set[str] = set()
        self._clicked = -math.inf
        self._ctrl = False

        self._pointed = -math.inf
        # The pointer in this gesture; None until it first moves.
        self._target: tuple[float, float] | None = None
        self._monitors: list[Monitor] = []
        self._monitor: Monitor
        self._sent: deque[tuple[int, int]] = deque(maxlen=2)
        self._strays = 0
        self._raw_rest = (0.0, 0.0)
        self._ways_only: bool | None = None    # not asked yet in this gesture

        self._recent: deque[Motion] = deque()
        self._heard = 0.0
        self._speed = (0.0, 0.0)
        self._stepped = 0.0

    # --- from the phone ---

    def motion(self, packet: Motion) -> None:
        mode, _, gesture, seq, _, x, y = packet
        if self._settle(mode, gesture, seq, x, y) and mode == SCROLL:
            self._heard = self._clock()
            self._recent.append(packet)
            while _since(self._recent[0], packet) > RECENT_MS:
                self._recent.popleft()

    def press(self, button: str, down: bool, gesture: int, seq: int, x: int, y: int) -> None:
        self._thread.beside = None
        # A press knows no mode. The way it brings can only be the pointer's.
        self._settle(POINTER, gesture, seq, x, y)
        if down == (button in self._held):
            return
        early = self._clicked + CLICK_APART_S - self._clock()
        if early > 0:
            self._sleep(early)
        self._win.button(button, down, self._sent[-1] if self._target else None)
        self._clicked = self._clock()
        (self._held.add if down else self._held.discard)(button)

    def end(self, mode: int, gesture: int, seq: int, x: int, y: int) -> None:
        if self._settle(mode, gesture, seq, x, y):
            self._release_ctrl()
            if mode == SCROLL:
                self._fling()

    def release_all(self) -> None:
        """Nothing stays pressed when the phone is gone. Twice does no harm."""
        self._thread.beside = None
        for button in tuple(self._held):
            self._win.button(button, False, None)
        self._held.clear()
        self._release_ctrl()
        self._win.release_owed()

    # --- a gesture ---

    def _settle(self, mode: int, gesture: int, seq: int, x: int, y: int) -> bool:
        """Brings the mouse to where the phone says this gesture is. False for old news."""
        if self._gesture is None or 0 < (gesture - self._gesture) % 65_536 < 32_768:
            # A connection may begin in the middle of a gesture; its way so far was the last one's.
            midway = self._gesture is None and seq > 0
            self._begin(gesture, (x, y) if midway else (0, 0))
        elif gesture != self._gesture or seq <= self._seq:
            return False
        self._seq = seq
        dx, dy = x - self._way[0], y - self._way[1]
        self._way = (x, y)
        if dx or dy:
            (self._point, self._scroll, self._zoom, self._push)[mode](dx, dy)
        return True

    def _begin(self, gesture: int, way: tuple[int, int]) -> None:
        self._thread.beside = None
        self._release_ctrl()
        self._gesture = gesture
        self._way = way
        self._target = None
        self._raw_rest = (0.0, 0.0)
        self._ways_only = None
        self._recent.clear()

    def _point(self, dx: int, dy: int) -> None:
        if self._ways_only is None:
            self._ways_only = self._looks_around()
        if self._ways_only:   # a place would make the view jump
            self._push(dx, dy)
            return
        here = self._win.cursor()
        if self._target is None:
            self._monitors = self._win.monitors()
        if here is None or not self._monitors:   # the desktop is not ours at this moment
            return
        if self._target is None:
            self._monitor = self._monitors[0]
            self._anchor(here)
            if self._clock() - self._pointed > AWAY_S:
                self._returned()
        elif self._strayed(here):
            self._anchor(here)
        x, y = self._target or here
        pixels = PIXELS_PER_MM * self._monitor.scale / 1_000
        self._target = self._keep_in(x + dx * pixels, y + dy * pixels)
        place = (math.floor(self._target[0]), math.floor(self._target[1]))
        self._pointed = self._clock()
        if place != self._sent[-1]:
            self._win.move_to(*place)
        self._sent.append(place)

    def _anchor(self, here: tuple[int, int]) -> None:
        self._target = self._keep_in(here[0] + 0.5, here[1] + 0.5)
        self._sent.extend((here, here))
        self._strays = 0

    def _strayed(self, here: tuple[int, int]) -> bool:
        """Whether the user's own mouse has taken the pointer elsewhere. Windows may still be at
        the place before the last one, and one odd look proves nothing."""
        away = all(
            max(abs(here[0] - x), abs(here[1] - y)) > STRAY_PIXELS for x, y in self._sent
        )
        self._strays = self._strays + 1 if away else 0
        return self._strays == 2

    def _keep_in(self, x: float, y: float) -> tuple[float, float]:
        """(x, y) when some monitor is there, else the edge of the monitor the pointer is on: the
        nearest monitor may be another one, and the pointer would jump sideways."""
        for monitor in self._monitors:
            if monitor.left <= x < monitor.right and monitor.top <= y < monitor.bottom:
                self._monitor = monitor
                return x, y
        left, top, right, bottom, _ = self._monitor
        return min(max(x, left), right - 0.5), min(max(y, top), bottom - 0.5)

    def _push(self, dx: int, dy: int) -> None:
        x = self._raw_rest[0] + dx * PIXELS_PER_MM / 1_000
        y = self._raw_rest[1] + dy * PIXELS_PER_MM / 1_000
        self._raw_rest = (x - int(x), y - int(y))
        if int(x) or int(y):
            self._win.move_by(int(x), int(y))

    def _scroll(self, dx: int, dy: int) -> None:
        # The way is the content's: pulled down, one sees what was above it.
        self._win.wheel(dy * WHEEL_PER_MM / 1_000, -dx * WHEEL_PER_MM / 1_000)

    def _zoom(self, dx: int, _dy: int) -> None:
        if not self._ctrl:
            self._ctrl = True
            self._win.keys(((CTRL, True),))
        self._win.wheel(dx * WHEEL_PER_LOG / 1_000_000, 0)

    def _release_ctrl(self) -> None:
        if self._ctrl:
            self._ctrl = False
            self._win.keys(((CTRL, False),))

    # --- the glide after a scroll ---

    def _fling(self) -> None:
        if len(self._recent) < 2:
            return
        first, last = self._recent[0], self._recent[-1]
        # Fingers that rested before they lifted sent nothing meanwhile, and the rest counts.
        seconds = _since(first, last) / 1_000 + self._clock() - self._heard
        units = WHEEL_PER_MM / 1_000 / max(seconds, GLIDE_STEP_S)
        self._speed = ((last.y - first.y) * units, (first.x - last.x) * units)
        if math.hypot(*self._speed) >= GLIDE_FROM:
            self._stepped = self._clock()
            self._thread.beside = self._step

    def _step(self) -> bool:
        now = self._clock()
        kept = math.exp((self._stepped - now) / GLIDE_S)
        self._stepped = now
        vertical, horizontal = self._speed
        way = GLIDE_S * (1 - kept)
        self._win.wheel(vertical * way, horizontal * way)
        self._speed = (vertical * kept, horizontal * kept)
        return math.hypot(*self._speed) >= GLIDE_TO


def _since(first: Motion, last: Motion) -> int:
    """Milliseconds on the phone's clock, which wraps around after 49 days."""
    return (last.time - first.time) % 2**32
