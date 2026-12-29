"""The one live picture of this PC: a window or a whole screen that a phone looks at.

There is never more than one, and never more than one encoder. Whatever changes the picture's shape
(the phone was turned, the window got another size, a menu opened) ends the chain and starts the
next one; the phone keeps the last frame until the first new one is there.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Awaitable, Callable, Coroutine
from typing import TYPE_CHECKING, Any, NamedTuple

from . import protocol
from .capture import Chain, Opened, Source, Wish
from .cursor import follow_pointer
from .protocol import Problem, Rect
from .system import ARRANGE, TOUCH, Ground
from .windows import is_protected

if TYPE_CHECKING:
    from .desk import Desk
    from .line_tcp import Channel
    from .mobile_view import MobileView
    from .pointer import InputThread
    from .win_input import WinInput
    from .windows import Glance, Window, Windows

log = logging.getLogger(__name__)

ATTACH_S = 5.0                         # for the phone's channel to come, or to come again
GLANCE_S = 0.1
SETTLED = 2                            # glances that find the same size: nobody drags the edge
TOO_SOON_S = 2.0                       # a picture that ends earlier would only end again
SLIDES_S = 0.5                         # between two looks for a slide show
KEEP_SHAPE_S = 60.0                    # a phone whose line broke comes back to the same window
MOST_RECTS = 120
BIGGEST = 16_384                       # pixels: more than any screen has

MOBILE_RATE, WIFI_RATE, USB_RATE = 6_000_000, 10_000_000, 16_000_000
LEAST_RATE = 1_500_000
SLOW_S, CALM_S = 0.15, 5.0


class Ask(NamedTuple):
    """What a phone wants to see."""

    kind: str                          # `window`, `screen` or `lens`
    window: Window | None
    context: str
    area: tuple[int, int]              # of the phone, in pixels
    mobile: bool
    codecs: list[str]


class Pace:
    """How much the encoder may make. A slow line lowers it by a quarter at a time, and every five
    good seconds give half of what is missing back."""

    def __init__(self, most: int) -> None:
        self.rate = most
        self._most = most
        self._changed = 0.0

    def sent(self, took: float, now: float) -> int | None:
        """After each frame: the new rate, if there is one."""
        if took > SLOW_S and now - self._changed > SLOW_S:
            rate = max(LEAST_RATE, self.rate * 3 // 4)
        elif self.rate < self._most and now - self._changed > CALM_S:
            rate = (self.rate + self._most) // 2 if self._most - self.rate > 250_000 else self._most
        else:
            return None
        self._changed = now
        if rate == self.rate:
            return None
        self.rate = rate
        return rate


class View:
    """One picture, from `view.open` to its end."""

    def __init__(self, live: Live, number: int, phone: str, ask: Ask, control: Channel) -> None:
        self.number = number
        self.phone = phone
        self.ask = ask
        self.input = "mouse"
        self.opened: asyncio.Future[None] = asyncio.get_running_loop().create_future()
        self.opened.add_done_callback(lambda end: end.cancelled() or end.exception())
        self._live = live
        self._control = control
        self._video: Channel | None = None
        self._arrived = asyncio.Event()
        self._told: Channel | None = None      # the one that knows the present configuration
        self._chain: Chain | None = None
        self._again = False                    # the chain was ended to start another one
        self._over: str | None = None          # or for good, and why
        self._slides: Window | None = None     # the slide show, which is a window beside the one that was asked for
        self._looked = 0.0                     # for a slide show, the last time
        self._fits = False                     # the window has the shape that the phone wants
        self._popup = False                    # a menu lies over the window
        self._shape: Rect | None = None        # of the window in the present picture
        self._is_place = False                 # the picture does not follow the window
        self.is_behind = False                 # and another window lies there now; the phone knows it
        self._was_clean = True                 # the last look found nothing but the window in that place
        self._left_out = False                 # frames were not sent: only a key frame can follow
        self._frame = 0
        self._rects: dict[int, Rect] = {}      # of the last frames
        self.task = asyncio.create_task(self._run())

    @property
    def window(self) -> Window | None:
        """What is shown, and where a key goes: a slide show for as long as it runs."""
        return self._slides or self.ask.window

    @property
    def is_mobile(self) -> bool:
        window = self.window
        return (self.ask.mobile and window is not None and window.is_resizable
                and ARRANGE in self._live.ground.can)

    def rect(self, frame: int | None = None) -> Rect | None:
        """What a frame has shown, in the PC's pixels: the newest one, or the one that a finger has
        touched. None for one that is long gone."""
        return self._rects.get(self._frame if frame is None else frame)

    def under_finger(self, frame: int) -> Rect | None:
        """What a finger has touched, or None when it cannot have meant this window: as a mouse, or
        while the picture changes. A finger on a very old frame means what has not moved since."""
        if self.input != "touch" or self._chain is None or self._again or self.is_behind:
            return None
        return self.rect(frame) or self.rect()

    # --- what the phone wants ---

    def use(self, input_: str) -> None:
        """A finger is a mouse where the system takes no touches from a program."""
        self.input = input_ if TOUCH in self._live.ground.can else "mouse"

    def attach(self, channel: Channel) -> None:
        self._video = channel
        self._arrived.set()
        if self._told is not None:             # the first one gets the frame that waits for it
            self.key()

    def detach(self, channel: Channel) -> None:
        if self._video is channel:
            self._video = None
            self._arrived.clear()

    def key(self) -> None:
        if self._chain is not None:
            self._chain.ask_key()

    async def change(self, ask: Ask) -> None:
        self.ask = ask
        self._fits = False
        await self._start_over()

    # --- the picture ---

    async def _run(self) -> None:
        code = "view_failed"
        beside = [
            asyncio.create_task(self._look_after()),
            asyncio.create_task(follow_pointer(self._live.desk, self._control, self.rect)),
        ]
        try:
            await self._show()
        except Problem as problem:
            code = problem.code
        except Exception:                      # a broken picture must not end the connection
            log.exception("the picture broke")
        finally:
            for task in beside:
                task.cancel()
            await asyncio.gather(*beside, return_exceptions=True)
        self.finish(code)
        self._live.ended(self)

    def finish(self, code: str) -> None:
        """The phone hears of every end that it has not asked for, once."""
        if self.opened.done():
            self._control.tell("view.closed", view=self.number, code=code)
        else:
            self.opened.set_exception(Problem(code))

    async def _show(self) -> None:
        clock = asyncio.get_running_loop().time
        while True:
            while not self._live.win.allowed():
                await asyncio.sleep(GLANCE_S)  # the lock screen, or a question for whoever is there
            self._again = False
            source, wish = await self._place(), self._wish()
            since: float | None = None         # there was a picture
            chain = await self._live.chain()
            try:
                opened = await chain.open(source, wish, self._live.family)
                since = clock()
                self._live.family = opened.family
                self._is_place = opened.is_place
                self._chain = chain
                self._was_clean, self._left_out = True, False
                self._say_opened(opened)
                if not self._again:
                    await self._send(chain, opened, Pace(wish.rate))
            except Problem as problem:
                if self._over is not None:
                    raise Problem(self._over) from None
                if not self._again:
                    await self._may_go_on(problem, 0.0 if since is None else clock() - since)
            finally:
                self._chain = None
                await chain.close()

    async def _may_go_on(self, problem: Problem, lived: float) -> None:
        """Another resolution, or the lock screen: Windows has taken the screen for a moment. `lived` counts from the first
        frame: the time that nothing came in is no sign that the next try would do better, and the phone waits for a word."""
        if problem.code != "view_failed":
            raise problem
        await asyncio.sleep(2 * GLANCE_S)      # the lock is noticed a moment later
        if lived < TOO_SOON_S and self._live.win.allowed():
            raise problem

    def _say_opened(self, opened: Opened) -> None:
        if self.opened.done():
            return
        window = self.window
        self.use("touch" if self.is_mobile else "mouse")
        self._control.tell(
            "view.opened", view=self.number, w=opened.width, h=opened.height,
            context=self.ask.context, input=self.input,
            resizable=window is not None and window.is_resizable,
            secure=window is not None and is_protected(window))
        self.opened.set_result(None)

    async def _send(self, chain: Chain, opened: Opened, pace: Pace) -> None:
        clock = asyncio.get_running_loop().time
        config = protocol.video_config(
            self.number, opened.codec, opened.width, opened.height, opened.header)
        self._told = None
        async for frame in chain.frames():
            video = await self._channel()
            if not await self._shows_window():
                self._left_out = True          # the phone keeps the last one that did
                chain.taken()
                continue
            if (video is not self._told or self._left_out) and not frame.is_key:
                chain.ask_key()                # the decoder of a new channel has nothing to go on
                chain.taken()
                continue
            self._left_out = False
            self._frame = (self._frame + 1) % 2**32
            self._rects[self._frame] = frame.rect
            if len(self._rects) > MOST_RECTS:
                del self._rects[next(iter(self._rects))]
            data = protocol.video_frame(
                self.number, self._frame, frame.time_us, frame.is_key, frame.rect, frame.data)
            began = clock()
            try:
                await video.push(data if video is self._told else config + data)
                self._told = video
            except OSError:
                self.detach(video)
            now = clock()
            rate = pace.sent(now - began, now)
            if rate is not None:
                chain.set_rate(rate)
            chain.taken()

    async def _shows_window(self) -> bool:
        """A place on the screen may hold what lies behind a window that is being dragged, or another program's window over
        it. This look comes after the frame, so the one before has to agree: it may have changed in between."""
        window = self.window
        if window is None or not self._is_place:
            return True
        is_clean = self._is_clean(await self._live.windows.glance(window))
        before, self._was_clean = self._was_clean, is_clean
        return is_clean and before

    def _is_clean(self, glance: Glance) -> bool:
        return not self._is_place or glance.rect == self._shape and not glance.is_behind

    def _tell_behind(self, is_behind: bool) -> None:
        if is_behind != self.is_behind:
            self.is_behind = is_behind
            self._control.tell("view.behind", view=self.number, on=is_behind)

    async def _channel(self) -> Channel:
        try:
            async with asyncio.timeout(ATTACH_S):
                while self._video is None:
                    await self._arrived.wait()
        except TimeoutError:
            raise Problem("lost") from None
        return self._video

    async def _start_over(self) -> None:
        """Ends the chain; `_show` starts the next one."""
        self._again = True
        if self._chain is not None:
            await self._chain.close()

    # --- where it comes from ---

    async def _place(self) -> Source:
        live = self._live
        if not self._fits:
            await self._turns_to_slides()      # one that runs already is not covered first
        window = self.window
        if not self._fits:
            await live.input.do(live.win.lend_foreground)      # so that Windows lets us bring it
            if window is not None and self.is_mobile:
                await live.mobile.enter(window, self.ask.area)
            else:
                await live.mobile.leave()
                if window is not None:
                    await live.mobile.bring(window)
            self._fits = True
        if window is None:
            monitor = live.monitor(live.win.cursor() or (0, 0))
            return Source(0, monitor, monitor, live.ground.stream(monitor))
        seen = self._shape = (await live.windows.glance(window)).rect
        monitor = live.monitor(((seen[0] + seen[2]) // 2, (seen[1] + seen[3]) // 2))
        if not self._popup:
            return Source(window.handle, monitor, seen)
        # A menu is a window of its own, which only the screen shows together with this one.
        return Source(0, monitor, (max(seen[0], monitor[0]), max(seen[1], monitor[1]),
                                   min(seen[2], monitor[2]), min(seen[3], monitor[3])))

    def _wish(self) -> Wish:
        ask = self.ask
        if self.is_mobile:
            return Wish(ask.area, ("h264",), MOBILE_RATE)
        # The longer side both ways: the phone can be turned or zoomed without another picture.
        longer = BIGGEST if ask.kind == "lens" else max(ask.area)
        better = ("hevc",) if ask.window is None and "hevc" in ask.codecs else ()
        rate = USB_RATE if self._control.line == "usb" else WIFI_RATE
        return Wish((longer, longer), (*better, "h264"), rate)

    async def _look_after(self) -> None:
        """What happens to the window at the PC while it is shown."""
        before, same = None, 0
        was_behind, was_clean = False, True
        while self.window is not None and self._over is None:
            await asyncio.sleep(GLANCE_S)
            chain = self._chain
            if chain is None or self._shape is None:
                continue
            if await self._follow_slides():
                before, same = None, 0
                continue
            window = self.window
            try:
                glance = await self._live.windows.glance(window)
                if glance.is_minimized:
                    raise Problem("window_minimized")
            except Problem as problem:
                self._over = problem.code
                await self._start_over()
                return
            if self._chain is not chain:
                continue                       # begun anew meanwhile: this look was not at what is shown now
            behind = self._is_place and glance.is_behind
            if behind == was_behind:           # twice: a window that only passes is no news
                self._tell_behind(behind)
            was_behind = behind
            is_clean = self._is_clean(glance)
            if is_clean and was_clean and self._left_out:
                self._was_clean = True         # nothing may move any more, and the phone still has an old picture
                self.key()
            was_clean = is_clean
            same = same + 1 if glance.rect == before else 0
            before = glance.rect
            fits = (glance.rect == self._shape if self._is_place
                    else _size(glance.rect) == _size(self._shape))
            if (not fits and same >= SETTLED) or glance.has_popup != self._popup:
                self._popup = glance.has_popup
                await self._start_over()


    async def _follow_slides(self) -> bool:
        """The picture goes to a slide show and back again."""
        now = asyncio.get_running_loop().time()
        if now - self._looked < SLIDES_S:
            return False
        self._looked = now
        if not await self._turns_to_slides():
            return False
        self._fits = self._popup = False
        self._tell_behind(False)
        await self._start_over()
        return True

    async def _turns_to_slides(self) -> bool:
        """Whether one has begun or is over."""
        asked = self.ask.window
        if self.ask.context != "slides" or asked is None:
            return False
        slides = await self._live.windows.slide_show(asked)
        if (slides and slides.id) == (self._slides and self._slides.id):
            return False
        self._slides = slides
        return True


def _size(rect: Rect) -> tuple[int, int]:
    return rect[2] - rect[0], rect[3] - rect[1]


class Live:
    """Belongs to the event loop. Every change waits for the one before it, so two phones, or one
    that taps twice, never have two encoders."""

    def __init__(
        self, win: WinInput, input_: InputThread, desk: Desk, windows: Windows,
        mobile: MobileView,
        start: Callable[[], Awaitable[Chain]] = Chain.start, ground: Ground | None = None,
    ) -> None:
        self.ground = ground = ground or Ground()
        self.win = win
        self.input = input_
        self.desk = desk
        self.windows = windows
        self.mobile = mobile
        self.family = ""                       # of the encoder that has worked last time
        self._start = start
        self._view: View | None = None
        self._last = 0
        self._changing = asyncio.Lock()
        self._spare: asyncio.Task[Chain] | None = None
        self._keeping: asyncio.Task[None] | None = None
        self._tasks: set[asyncio.Task[None]] = set()

    def view(self, phone: str, number: int) -> View | None:
        view = self._view
        return view if view and view.phone == phone and view.number == number else None

    def is_behind(self, phone: str) -> bool:
        """What this phone looks at lies under another window: a click would go to that one."""
        view = self._view
        return view is not None and view.phone == phone and view.is_behind

    async def front(self, phone: str) -> Window | None:
        """The window that this phone looks at, now in front of all others: a key goes to it."""
        view = self._view
        window = view.window if view and view.phone == phone else None
        if window is not None:
            await self.input.do(self.win.lend_foreground)
            await self.mobile.bring(window)
        return window

    async def open(self, phone: str, ask: Ask, control: Channel) -> int:
        """Returns the number of the picture once it is there. The one before it ends first."""
        async with self._changing:
            await self._end("view_replaced")
            if self._keeping is not None:
                self._keeping.cancel()
                self._keeping = None
            self._last += 1
            view = self._view = View(self, self._last, phone, ask, control)
        await view.opened
        return view.number

    async def serve(self, phone: str, number: int, channel: Channel) -> None:
        """The channel that a phone opens for its picture, until either of them hangs up."""
        view = self.view(phone, number)
        if view is None:
            return
        view.attach(channel)
        try:
            while await channel.read() is not None:
                pass
        finally:
            view.detach(channel)

    async def resize(self, phone: str, number: int, area: tuple[int, int]) -> None:
        """The phone was turned. A window that keeps its own shape needs no other picture."""
        async with self._changing:
            view = self.view(phone, number)
            if view is None or view.ask.area == area:
                return
            ask = view.ask._replace(area=area)
            if view.is_mobile:
                await view.change(ask)
            else:
                view.ask = ask

    async def set(self, phone: str, number: int, mobile: bool, input_: str) -> None:
        async with self._changing:
            view = self.view(phone, number)
            if view is None:
                return
            view.use(input_)
            if view.ask.mobile != mobile:
                await view.change(view.ask._replace(mobile=mobile))

    async def close(self, phone: str, number: int) -> None:
        async with self._changing:
            if self.view(phone, number) is not None:
                await self._end(None)
                await self.mobile.leave()

    async def forbid(self, phone: str) -> None:
        """Somebody at the PC has taken the phone's permission away."""
        async with self._changing:
            if self._view is not None and self._view.phone == phone:
                await self._end("permission_off")
                await self.mobile.leave()

    async def lose(self, phone: str) -> None:
        """The phone's line broke. The encoder stops at once; the window keeps its shape for a
        while, because a phone that comes back wants the same one."""
        async with self._changing:
            if self._view is not None and self._view.phone == phone:
                await self._end(None)
                self.cool()
                self._keeping = self._begin(self._leave_after(KEEP_SHAPE_S))

    async def _leave_after(self, pause: float) -> None:
        await asyncio.sleep(pause)
        async with self._changing:
            if self._view is None:
                await self.mobile.leave()

    def ended(self, view: View) -> None:
        """By itself: its window is gone, or no encoder works."""
        if self._view is view:
            self._view = None
            self._begin(self._leave_after(0))

    def _begin(self, work: Coroutine[Any, Any, None]) -> asyncio.Task[None]:
        task = asyncio.create_task(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def _end(self, code: str | None) -> None:
        view, self._view = self._view, None
        if view is None:
            return
        view.task.cancel()
        await asyncio.wait((view.task,))
        if code is not None or not view.opened.done():
            view.finish(code or "view_failed")

    async def stop(self) -> None:
        async with self._changing:
            await self._end(None)
            if self._keeping is not None:
                self._keeping.cancel()
            self.cool()
        if self._tasks:
            await asyncio.wait(self._tasks)

    # --- the processes that capture ---

    def warm(self) -> None:
        """Starts the next one ahead of time. It only loads its libraries and then waits."""
        if self._spare is None:
            self._spare = asyncio.create_task(self._ready())

    def cool(self) -> None:
        """Nobody looks at the PC's windows any more."""
        if self._spare is not None and self._view is None:
            self._begin(_drop(self._spare))
            self._spare = None

    async def chain(self) -> Chain:
        self.warm()
        spare, self._spare = self._spare, None
        assert spare is not None
        try:
            return await spare
        finally:
            self.warm()

    async def _ready(self) -> Chain:
        return await self._start()

    def monitor(self, at: tuple[int, int]) -> Rect:
        """The one with this point, else the first one."""
        monitors = self.win.monitors()
        if not monitors:
            raise Problem("view_failed")
        here = next((
            one for one in monitors
            if one.left <= at[0] < one.right and one.top <= at[1] < one.bottom
        ), monitors[0])
        return here.left, here.top, here.right, here.bottom


async def _drop(spare: asyncio.Task[Chain]) -> None:
    with contextlib.suppress(OSError, Problem, asyncio.CancelledError):    # it has not even started
        await (await spare).close()
