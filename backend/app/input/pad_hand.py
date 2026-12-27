"""Two fingers of a touchpad become two fingers on the phone.

A touchpad used to arrive in an app as a mouse wheel: Android answers a wheel with steps of its own, without the glide of a list
that was thrown, and a wheel cannot zoom at all. Here the app gets what it was made for. A scroll is a finger that is drawn along
and let go, so the app itself glides, bounces and turns its pages; a pinch is two fingers around the pointer.

`PadAim` knows which window the mouse pointer is over, and where (the interface tells it); `PadHand` holds the fingers.
"""
from __future__ import annotations

import asyncio
import contextlib
import math
import time
from collections.abc import Callable
from typing import Any, NamedTuple

from .touch_control import TouchAction, TouchTracker, inject_touch

CSS_PIXELS_PER_MM = 15.0        # of the scroll on the pad: the same as everywhere else on this PC
SLOP_DP = 9.0                   # Android waits for 8 before a finger counts as drawing
SPAN_SLOP_DP = 17.0             # and for 16 before two of them count as a pinch
MIN_SPAN_DP = 175.0             # closer than 27 mm (170 dp) Android does not let a pinch begin, and ends one that runs
MARGIN = 0.04                   # of the screen: a finger never gets closer to the edge, where the system listens
ROOM = 0.3                      # of the screen: how far a finger can be drawn before the next one takes over, at least
MOST_HANDOVERS = 6
HOLD_S = 0.06                   # a finger that rested this long lets go without a throw
GLIDE_S, GLIDE_FROM = 0.325, 8.3    # how the PC's own windows glide on (opendex_remote/pointer.py): seconds, and from how many mm/s
THROW_S, STEP_S = 0.048, 0.008  # the last finger is drawn this long, in steps
FOLLOW_S = 0.025                # how closely a finger follows the pad: the messages come in clusters, the finger must not
REST_S = 0.2                    # a finger that stopped a glide waits this long for the scroll it may belong to
FINGERS = (90, 91)              # pointer numbers that neither the mouse nor a key layout uses


async def _precisely(seconds: float) -> None:
    """asyncio's own clock on Windows ticks every 16 ms, which is as long as a whole picture."""
    await asyncio.to_thread(time.sleep, seconds)


def throw_speed(way: float) -> float:
    """How fast a finger has to leave for a list to glide this far, both in dp. The inverse of Android's OverScroller, whose way grows
    with more than the speed's square root allows for: twice as fast goes more than three times as far."""
    friction = 0.015 * 9.80665 * 39.37 * 160 * 0.84
    decay = math.log(0.78) / math.log(0.9)
    return friction / 0.35 * (way / friction) ** ((decay - 1) / decay)


class Aim(NamedTuple):
    window_id: str
    x: float                    # in the pixels of the window's stream
    y: float
    scale: float                # stream pixels in one CSS pixel


class PadAim:
    """The window under the mouse pointer. One pointer, so there is one aim; the newest one counts."""

    def __init__(self) -> None:
        self.now: Aim | None = None
        self._owner: object = None
        self.watchers: set[Callable[[], None]] = set()

    def set(self, aim: Aim, owner: object) -> None:
        was, self.now, self._owner = self.now, aim, owner
        if was is None:
            self._tell()

    def clear(self, owner: object) -> None:
        """Only by the one who set it: the pointer may be over another window by now."""
        if self.now is not None and self._owner is owner:
            self.now = self._owner = None
            self._tell()

    def _tell(self) -> None:
        for watcher in tuple(self.watchers):
            watcher()


class _Glass(NamedTuple):
    """The window's screen as a gesture found it."""

    control: Any
    w: int
    h: int
    dp: float                   # pixels in one dp

    def inside(self, x: float, y: float) -> tuple[float, float]:
        edge_x, edge_y = self.w * MARGIN, self.h * MARGIN
        return min(max(x, edge_x), self.w - edge_x), min(max(y, edge_y), self.h - edge_y)


class PadHand:
    """One touchpad's fingers. `session_of`: the window's session, or None. A gesture is known by its number and tells its whole way
    each time, so a message that got lost is made up for by the next one."""

    def __init__(self, session_of: Callable[[str], Any], sleep: Callable[[float], Any] = _precisely,
                 clock: Callable[[], float] = time.perf_counter) -> None:
        self._session_of = session_of
        self._sleep, self._clock = sleep, clock
        self._held = TouchTracker()
        self._gesture: int | None = None
        self._glass: _Glass | None = None
        self._aim: Aim | None = None
        self._want = (0.0, 0.0)                         # the way of the gesture, in pixels
        self._done = (0.0, 0.0)                         # what of it is on the phone already
        self._turn = asyncio.Lock()                     # one at a time moves the fingers: a message, or what runs beside them
        self._beside: asyncio.Task[None] | None = None  # a finger that follows, or one that rests
        self._rests = False
        self._at: dict[int, tuple[float, float]] = {}   # the fingers that are down
        self._base = 0.0                                # of a pinch: the span and the logarithm that it began with
        self._from = 0.0

    # --- gestures ---

    async def scroll(self, gesture: int, x: float, y: float, aim: Aim | None) -> None:
        """`x`, `y`: how far the content is to follow, in millimetres on the pad since the gesture began."""
        async with self._turn:
            if not await self._is_on(gesture, aim, may_go_on=True):
                return
            assert self._aim is not None
            pixels = CSS_PIXELS_PER_MM * self._aim.scale
            self._want = (x * pixels, y * pixels)
            if self._want != self._done and self._beside is None:
                await self._follow(STEP_S)
                self._beside = asyncio.create_task(self._keep_following(), name="pad-hand-follows")

    async def _follow(self, seconds: float) -> None:
        """Brings the finger closer to where the pad is, by as much as belongs to this time."""
        dx, dy = self._want[0] - self._done[0], self._want[1] - self._done[1]
        if not dx and not dy:
            return
        if math.hypot(dx, dy) > 1:
            part = 1 - math.exp(-seconds / FOLLOW_S)
            dx, dy = dx * part, dy * part
            self._done = (self._done[0] + dx, self._done[1] + dy)
        else:
            self._done = self._want
        if not self._at:
            await self._begin_drag(dx, dy)
        await self._drag(dx, dy)

    async def _keep_following(self) -> None:
        with contextlib.suppress(OSError):              # that window's line is gone; the next message finds out
            last = self._clock()
            while self._want != self._done:
                await self._sleep(STEP_S)
                async with self._turn:
                    now = self._clock()
                    await self._follow(now - last)
                    last = now
        self._beside = None

    def _alone(self) -> None:
        """Ends what runs beside the messages. Only by who has the turn: then it is not in the middle of a touch."""
        if self._beside is not None:
            self._beside.cancel()
            self._beside = None

    async def zoom(self, gesture: int, log: float, aim: Aim | None) -> None:
        """`log`: the logarithm of how much larger, since the gesture began."""
        async with self._turn:
            if await self._is_on(gesture, aim) and log != self._done[0]:
                await self._zoom_to(log)

    async def _zoom_to(self, log: float) -> None:
        outwards = log > self._done[0]
        if not self._at:
            await self._grip(outwards, self._done[0])
        smallest, largest = self._spans()
        for _ in range(MOST_HANDOVERS):
            span = self._base * math.exp(log - self._from)
            if smallest <= span <= largest:
                break
            # No room left: up to here, then the fingers let go and take hold anew, as one does on glass.
            reached = largest if span > largest else smallest
            await self._spread(reached)
            self._from += math.log(reached / self._base)
            await self._lift()
            await self._grip(span > largest, self._from)
            span = self._base * math.exp(log - self._from)
        self._done = (log, 0.0)
        await self._spread(min(max(span, smallest), largest))

    async def stop(self, aim: Aim | None) -> None:
        """A finger was laid on the pad while the app may still glide: the glide ends, and nothing is touched by it. A finger that
        only came and went would press what lies under it. It stays for a moment: mostly the next scroll begins with it, and that
        one must not wait."""
        async with self._turn:
            await self._end()
            self._glass, self._aim = self._look(aim), aim
            if self._glass is None:
                return
            await self._begin_drag(0.0, 1.0)
            self._rests = True
            self._beside = asyncio.create_task(self._rest(), name="pad-hand-rests")

    async def _rest(self) -> None:
        await self._sleep(REST_S)
        async with self._turn:
            self._rests, self._beside = False, None
            with contextlib.suppress(OSError):
                await self._still()
                await self._end()

    async def _still(self) -> None:
        """Says that the finger is where it was: Android takes the time since its last way for a rest."""
        for finger, place in tuple(self._at.items()):
            await self._touch(TouchAction.MOVE, finger, *place)

    async def end(self, speed: tuple[float, float] | None = None) -> None:
        """The fingers let go; what was thrown glides on in the app. `speed`: of a scroll, in millimetres a second on the pad."""
        async with self._turn:
            await self._end(speed)

    async def _end(self, speed: tuple[float, float] | None = None) -> None:
        """Also when the window's line is gone half way: a gesture that did not end kept every later one from beginning."""
        self._alone()
        session = self._session_of(self._aim.window_id) if self._aim is not None else None
        try:
            if self._glass is not None and session is not None and session.control is self._glass.control:
                await self._let_go(speed)
        finally:
            self._held.forget()
            self._at.clear()
            self._rests = False
            self._gesture = self._glass = self._aim = None
            self._want = self._done = (0.0, 0.0)

    async def _let_go(self, speed: tuple[float, float] | None) -> None:
        if self._rests:                                 # it has just moved, and would throw
            self._rests = False
            await self._sleep(HOLD_S)
            await self._still()
        if len(self._at) == 1:
            rest = self._want[0] - self._done[0], self._want[1] - self._done[1]
            if speed is not None and math.hypot(*speed) >= GLIDE_FROM:
                await self._throw(*speed, math.hypot(*rest))
            else:
                if any(rest):
                    await self._drag(*rest)
                if speed is not None:
                    await self._sleep(HOLD_S)
                    await self._still()
        await self._lift()

    # --- one finger ---

    async def _begin_drag(self, dx: float, dy: float) -> None:
        glass, aim = self._glass, self._aim
        assert glass is not None and aim is not None
        await self._touch(TouchAction.DOWN, FINGERS[0], *self._start(glass, aim, dx, dy))
        # What Android swallows before it believes the finger is given on top, so the content moves from the first step.
        way = math.hypot(dx, dy)
        x, y = self._at[FINGERS[0]]
        slop = SLOP_DP * glass.dp
        await self._touch(TouchAction.MOVE, FINGERS[0], x + dx / way * slop, y + dy / way * slop)

    @staticmethod
    def _start(glass: _Glass, aim: Aim, dx: float, dy: float) -> tuple[float, float]:
        """At the pointer, or as far from the edge it moves towards as it needs to get somewhere."""
        def with_room(at: float, way: float, size: int) -> float:
            if way > 0:
                return min(at, size * (1 - MARGIN - ROOM))
            return max(at, size * (MARGIN + ROOM)) if way < 0 else at

        is_upright = abs(dy) >= abs(dx)
        x = aim.x if is_upright else with_room(aim.x, dx, glass.w)
        y = with_room(aim.y, dy, glass.h) if is_upright else aim.y
        return glass.inside(x, y)

    async def _drag(self, dx: float, dy: float) -> None:
        glass, aim = self._glass, self._aim
        assert glass is not None and aim is not None
        for _ in range(MOST_HANDOVERS):
            if not self._at:                            # the window went away meanwhile
                return
            finger, (x, y) = next(iter(self._at.items()))
            to = glass.inside(x + dx, y + dy)
            await self._touch(TouchAction.MOVE, finger, *to)
            dx, dy = x + dx - to[0], y + dy - to[1]
            if abs(dx) < 0.5 and abs(dy) < 0.5:
                return
            # At the edge the other finger takes over before this one leaves, so nothing is thrown and nothing stops.
            other = FINGERS[1] if finger == FINGERS[0] else FINGERS[0]
            await self._touch(TouchAction.DOWN, other, *self._start(glass, aim, dx, dy))
            await self._touch(TouchAction.UP, finger, *to)

    async def _throw(self, vx: float, vy: float, rest: float) -> None:
        """Android measures how fast a finger left by when its moves came in, and they come in clusters: the same flick went nowhere
        or through the whole list. And what is a flick on the pad is four times as fast on the screen. So the last bit is drawn by a
        finger that has only this one past, at the speed with which the app glides as far as a window of the PC does. `rest`: pixels the old finger was still behind."""
        glass, aim = self._glass, self._aim
        assert glass is not None and aim is not None
        pixels = math.hypot(vx, vy) * CSS_PIXELS_PER_MM * aim.scale
        old, place = next(iter(self._at.items()))
        last = throw_speed((pixels * GLIDE_S + rest) / glass.dp) * glass.dp
        first = min(pixels, 1.4 * last)
        ux, uy = vx / math.hypot(vx, vy), vy / math.hypot(vx, vy)
        way = (first + last) / 2 * THROW_S
        room = min(size * (1 - 2 * MARGIN) / abs(u) for size, u in ((glass.w, ux), (glass.h, uy)) if abs(u) > 0.01)
        if way > room:
            first, last, way = first * room / way, last * room / way, room
        # Where it can go the whole way: a finger that is held up by the edge does not throw.
        end = glass.inside(aim.x + ux * way, aim.y + uy * way)
        x, y = glass.inside(end[0] - ux * way, end[1] - uy * way)
        finger = FINGERS[1] if old == FINGERS[0] else FINGERS[0]
        await self._touch(TouchAction.DOWN, finger, x, y)
        await self._touch(TouchAction.UP, old, *place)
        began, passed = self._clock(), 0.0
        while passed < THROW_S and finger in self._at:
            await self._sleep(STEP_S)
            passed = self._clock() - began
            gone = first * passed + (last - first) * min(passed, THROW_S) * passed / (2 * THROW_S)
            await self._touch(TouchAction.MOVE, finger, *glass.inside(x + ux * gone, y + uy * gone))

    # --- two fingers ---

    def _spans(self) -> tuple[float, float]:
        assert self._glass is not None
        largest = math.hypot(self._glass.w, self._glass.h) * (1 - 2 * MARGIN)
        return min(MIN_SPAN_DP * self._glass.dp, largest * 0.4), largest

    async def _grip(self, outwards: bool, log: float) -> None:
        """Close together to spread them, far apart to bring them together."""
        assert self._glass is not None
        smallest, largest = self._spans()
        slop = min(SPAN_SLOP_DP * self._glass.dp, largest * 0.1)
        begin = smallest * 1.1 if outwards else largest
        for finger, place in zip(FINGERS, self._pair(begin), strict=True):
            await self._touch(TouchAction.DOWN, finger, *place)
        self._base, self._from = begin + (slop if outwards else -slop), log
        await self._spread(self._base)

    async def _spread(self, span: float) -> None:
        for finger, place in zip(FINGERS, self._pair(span), strict=True):
            if finger in self._at:
                await self._touch(TouchAction.MOVE, finger, *place)

    def _pair(self, span: float) -> tuple[tuple[float, float], tuple[float, float]]:
        """Around the pointer, along the diagonal. At an edge both move inwards: one alone would change what is between them."""
        glass, aim = self._glass, self._aim
        assert glass is not None and aim is not None
        long = math.hypot(glass.w, glass.h)
        half_x, half_y = span / 2 * glass.w / long, span / 2 * glass.h / long
        x = min(max(aim.x, glass.w * MARGIN + half_x), glass.w * (1 - MARGIN) - half_x)
        y = min(max(aim.y, glass.h * MARGIN + half_y), glass.h * (1 - MARGIN) - half_y)
        return (x - half_x, y - half_y), (x + half_x, y + half_y)

    # --- below ---

    async def _is_on(self, gesture: int, aim: Aim | None, may_go_on: bool = False) -> bool:
        """Whether this gesture has a window. That is decided once, when it begins. `may_go_on`: with the
        finger that stopped a glide."""
        if may_go_on and self._rests and aim is not None and self._aim is not None and aim.window_id == self._aim.window_id:
            self._alone()                               # the finger that stopped the glide goes on
            self._rests, self._gesture = False, gesture
        elif gesture != self._gesture:
            await self._end()
            self._gesture, self._glass, self._aim = gesture, self._look(aim), aim
        if self._glass is None or self._aim is None:
            return False
        session = self._session_of(self._aim.window_id)
        if session is None or session.control is not self._glass.control:
            self._alone()
            self._rests = False
            self._glass = None                          # closed or rebuilt: its fingers went with it
            self._held.forget()
            self._at.clear()
            return False
        return True

    def _look(self, aim: Aim | None) -> _Glass | None:
        session = self._session_of(aim.window_id) if aim is not None else None
        if session is None or session.control is None:
            return None
        w, h = session.display_w, session.display_h
        wide, dpi = getattr(session, "target_display_w", 0), getattr(session, "dpi", 0)
        # A window that does not know its density is taken for a phone, 400 dp across.
        dp = dpi / 160 * (w / wide) if dpi and wide else min(w, h) / 400
        return _Glass(session.control, w, h, dp)

    async def _touch(self, action: TouchAction, finger: int, x: float, y: float) -> None:
        glass = self._glass
        assert glass is not None
        at = min(max(round(x), 0), glass.w), min(max(round(y), 0), glass.h)
        await inject_touch(glass.control, *at, action, glass.w, glass.h, pointer_id=finger)
        self._held.note(glass.control, action, *at, pointer_id=finger)
        if action is TouchAction.UP:
            self._at.pop(finger, None)
        else:
            self._at[finger] = (min(max(x, 0.0), float(glass.w)), min(max(y, 0.0), float(glass.h)))

    async def _lift(self) -> None:
        if self._glass is not None:
            await self._held.release(self._glass.control, self._glass.w, self._glass.h)
        self._held.forget()
        self._at.clear()
