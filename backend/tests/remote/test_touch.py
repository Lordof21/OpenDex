"""touch.py: what Windows gets to see of a phone's fingers, and when it gets nothing."""
from __future__ import annotations

from collections.abc import AsyncIterator

import pytest
from remote_fakes import FakeWin, Pc, PhoneEnd

from opendex_remote.pointer import InputThread
from opendex_remote.protocol import Finger
from opendex_remote.touch import HOLD_S, Touchscreen, on_screen
from opendex_remote.windows import Window

LANDS, MOVES, LIFTS, CANCELS = range(4)
PICTURE = (100, 100, 600, 841)
HALF = 32_768
NOTES = Window(0x1A, 1, "Notes", "Notepad", "notepad.exe", False, False, True)


class Glass:
    """A phone's picture, and a clock that only the test moves."""

    def __init__(self) -> None:
        self.win = FakeWin()
        self.thread = InputThread(self.win)    # never started: the test is the thread
        self.now = 100.0
        self.screen = Touchscreen(self.win, self.thread, clock=lambda: self.now)

    def frame(self, *fingers: tuple[int, int, int, int]) -> list[tuple[int, ...]] | None:
        """What Windows was told, or None."""
        before = len(self.win.touches)
        self.screen.frame([Finger(*finger) for finger in fingers], PICTURE)
        return self.win.touches[-1] if len(self.win.touches) > before else None

    def rest(self, seconds: float) -> int:
        """How many frames that brought."""
        before = len(self.win.touches)
        end = self.now + seconds
        while self.now < end and self.thread.beside is not None:
            self.now += 0.01
            self.thread._go_on()
        self.now = end
        return len(self.win.touches) - before


@pytest.fixture
def glass() -> Glass:
    return Glass()


@pytest.mark.parametrize(("share", "pixel"), [
    ((HALF, HALF), (350, 470)), ((0, 0), (101, 101)), ((65_535, 65_535), (598, 839)),
    ((6_554, 6_554), (150, 174)),
])
def test_a_finger_lands_on_the_pixel_that_it_has_seen(
    share: tuple[int, int], pixel: tuple[int, int],
) -> None:
    assert on_screen(share, PICTURE) == pixel


def test_from_landing_to_lifting(glass: Glass) -> None:
    assert glass.frame((0, LANDS, HALF, HALF)) == [(0, LANDS, 350, 470)]
    assert glass.frame((0, MOVES, HALF, 0)) == [(0, MOVES, 350, 101)]
    assert glass.frame((0, LIFTS, 0, 0)) == [(0, LIFTS, 350, 101)], "where Windows saw it last"
    assert glass.thread.beside is not None and glass.rest(1) == 0


def test_every_finger_is_in_every_frame(glass: Glass) -> None:
    glass.frame((0, LANDS, 0, 0))
    assert glass.frame((0, MOVES, 0, 0), (1, LANDS, HALF, HALF)) == [
        (0, MOVES, 101, 101), (1, LANDS, 350, 470)]
    assert glass.frame((0, LIFTS, 0, 0), (1, MOVES, HALF, HALF)) == [
        (0, LIFTS, 101, 101), (1, MOVES, 350, 470)]
    assert glass.frame((2, LANDS, HALF, 0)) == [(2, LANDS, 350, 101), (1, LIFTS, 350, 470)], (
        "one that the phone does not name any more is gone")


def test_a_finger_that_rests_is_told_again(glass: Glass) -> None:
    glass.frame((0, LANDS, HALF, HALF))
    assert 0.5 / 0.1 <= glass.rest(0.5) <= 0.5 / HOLD_S, "Windows lets go after 100 ms"
    assert glass.win.touches[-1] == [(0, MOVES, 350, 470)]
    glass.frame((0, LIFTS, HALF, HALF))
    assert glass.rest(0.5) == 0


def test_a_finger_that_landed_unseen_does_nothing(glass: Glass) -> None:
    assert glass.frame((0, MOVES, HALF, HALF)) is None
    assert glass.frame((0, LIFTS, HALF, HALF)) is None
    assert glass.frame((0, LANDS, HALF, HALF)) is not None


def test_calling_off_counts_for_all_of_them(glass: Glass) -> None:
    glass.frame((0, LANDS, 0, 0), (1, LANDS, HALF, HALF))
    assert glass.frame((0, CANCELS, 0, 0), (1, CANCELS, 0, 0)) == [
        (0, CANCELS, 101, 101), (1, CANCELS, 350, 470)]
    glass.screen.cancel()
    assert len(glass.win.touches) == 2, "twice does no harm"
    assert glass.frame((0, MOVES, 0, 0)) is None


def test_what_windows_refuses_three_times_is_given_up(glass: Glass) -> None:
    glass.frame((0, LANDS, HALF, HALF))
    glass.win.takes_fingers = False
    for _ in range(3):
        glass.frame((0, MOVES, HALF, 0))
    assert glass.win.touches[-1] == [(0, CANCELS, 350, 470)]
    glass.win.takes_fingers = True
    assert glass.frame((0, MOVES, HALF, 0)) is None, "until it lands anew"


def test_the_last_finger_never_stays_down(glass: Glass) -> None:
    glass.frame((0, LANDS, HALF, HALF))
    glass.win.takes_fingers = False
    glass.frame((0, LIFTS, HALF, HALF))
    assert glass.win.touches[-1] == [(0, CANCELS, 350, 470)]
    assert glass.rest(0.5) == 0


# --- through the connection ----------------------------------------------------------------------

@pytest.fixture
async def viewer(pc: Pc, phone: PhoneEnd) -> AsyncIterator[PhoneEnd]:
    """A phone with a window in its own shape, and the first frame on its glass."""
    pc.shell.windows = [NOTES]
    pc.places.at = {NOTES.handle: (100, 100, 900, 700)}
    phone.tell("win.list", thumbs=False, w=300)
    await phone.hears("windows")
    phone.tell("view.open", rid=1, kind="window", id=NOTES.id, w=1080, h=1600, density=400,
               mobile=True, codecs=["h264"])
    await phone.hears("result")
    video = await phone.beside("video", view=1)
    await video.hears("video")
    await video.hears("video")
    yield phone


async def test_a_tap_on_the_picture_reaches_the_window(pc: Pc, viewer: PhoneEnd) -> None:
    viewer.touch(1, 1, (0, LANDS, HALF, HALF))
    viewer.touch(1, 1, (0, LIFTS, HALF, HALF))
    await pc.until(lambda: len(pc.win.touches) >= 2)
    assert pc.win.touches[0] == [(0, LANDS, 350, 470)]
    assert pc.win.touches[-1] == [(0, LIFTS, 350, 470)]


async def test_an_old_frame_is_as_good_as_the_newest(pc: Pc, viewer: PhoneEnd) -> None:
    viewer.touch(1, 4_000_000_000, (0, LANDS, HALF, HALF))
    await pc.until(lambda: pc.win.touches != [])
    assert pc.win.touches[0] == [(0, LANDS, 350, 470)]


async def test_a_mouse_another_picture_or_the_lock_take_no_fingers(
    pc: Pc, viewer: PhoneEnd,
) -> None:
    viewer.touch(2, 1, (0, LANDS, HALF, HALF))
    viewer.tell("view.set", view=1, mobile=True, input="mouse")
    viewer.tell("ping", n=1)
    await viewer.hears("pong")
    viewer.touch(1, 1, (0, LANDS, HALF, HALF))
    viewer.tell("view.set", view=1, mobile=True, input="touch")
    pc.win.is_open = False
    await viewer.hears("state")
    viewer.touch(1, 1, (0, LANDS, HALF, HALF))
    viewer.tell("ping", n=2)
    await viewer.hears("pong")
    assert pc.win.touches == []


async def test_a_phone_that_falls_silent_lets_go(pc: Pc, viewer: PhoneEnd) -> None:
    viewer.touch(1, 1, (0, LANDS, HALF, HALF))
    await pc.until(lambda: any(frame[0][1] == CANCELS for frame in pc.win.touches))
