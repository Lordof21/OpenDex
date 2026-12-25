"""pointer.py against a mouse that is not there. A gesture is written the way the phone sends it:
the total way in thousandths of a millimetre."""
from __future__ import annotations

import math
import random
import threading
from collections.abc import Iterable

import pytest
from remote_fakes import FakeWin

from opendex_remote.pointer import (
    AWAY_S, CLICK_APART_S, GLIDE_STEP_S, PIXELS_PER_MM, POINTER, RAW, SCROLL, WHEEL_PER_MM, ZOOM,
    InputThread, Pointer,
)
from opendex_remote.protocol import Motion
from opendex_remote.win_input import CTRL, Monitor


class Hand:
    """A phone's gestures, a PC and a clock that only the test moves."""

    def __init__(self, *monitors: Monitor) -> None:
        self.win = FakeWin(monitors) if monitors else FakeWin()
        self.thread = InputThread(self.win)   # never started: the test is the thread
        self.now = 100.0
        self.looks = False
        self.returns = 0
        self.pointer = self.connect()

    def connect(self) -> Pointer:
        return Pointer(self.win, self.thread, lambda: self.looks, self.come_back,
                       clock=lambda: self.now, sleep=self.wait)

    def come_back(self) -> None:
        self.returns += 1

    def wait(self, seconds: float) -> None:
        self.now += seconds

    def move(self, gesture: int, seq: int, x: int, y: int, mode: int = POINTER) -> None:
        time = round(self.now * 1_000) % 2**32
        self.pointer.motion(Motion(mode, False, gesture, seq, time, x, y))

    def swipe(self, gesture: int, ways: Iterable[tuple[int, int]], mode: int = POINTER) -> None:
        for seq, (x, y) in enumerate(ways):
            self.wait(0.008)
            self.move(gesture, seq, x, y, mode)

    def glides(self) -> float:
        """Lets the glide run out; the wheel units it brought, up and down."""
        before = len(self.win.events)
        for _ in range(2_000):
            if self.thread.beside is None:
                break
            self.wait(GLIDE_STEP_S)
            self.thread._go_on()
        return sum(event[1] for event in self.win.events[before:])

    def turned(self) -> tuple[float, float]:
        wheels = [event for event in self.win.events if event[0] == "wheel"]
        return sum(w[1] for w in wheels), sum(w[2] for w in wheels)


@pytest.fixture
def hand() -> Hand:
    return Hand()


# --- the pointer ---

def test_millimetres_become_pixels(hand: Hand) -> None:
    hand.move(1, 0, 10_000, -5_000)
    assert hand.win.at == (960 + 10 * PIXELS_PER_MM, 540 - 5 * PIXELS_PER_MM)


def test_who_was_away_is_shown_the_pointer(hand: Hand) -> None:
    hand.swipe(1, [(100, 0), (200, 0)])
    hand.swipe(2, [(100, 0)])
    assert hand.returns == 1, "the first movement of a connection is one, too"
    hand.wait(AWAY_S + 1)
    hand.swipe(3, [(0, 100)], mode=SCROLL)
    assert hand.returns == 1
    hand.swipe(4, [(100, 0), (200, 0)])
    assert hand.returns == 2


def test_a_game_that_has_caught_the_pointer_gets_ways(hand: Hand) -> None:
    hand.looks = True
    hand.swipe(1, [(1_000, 0), (2_000, 500)])
    assert hand.win.events == [("by", 12, 0), ("by", 12, 6)]
    hand.looks = False
    hand.move(1, 2, 3_000, 500)
    assert hand.win.events[-1] == ("by", 12, 0), "a gesture stays what it was when it began"
    hand.move(2, 0, 1_000, 0)
    assert hand.win.events[-1][0] == "move"


def test_a_slow_finger_is_not_rounded_away(hand: Hand) -> None:
    hand.swipe(1, ((step * 7, 0) for step in range(1, 1_001)))
    assert hand.win.at == (960 + 7 * PIXELS_PER_MM, 540)
    assert len(hand.win.events) == 7 * PIXELS_PER_MM, "no event for a pixel that did not change"


@pytest.mark.parametrize("seed", range(20))
def test_lost_and_shuffled_packets_do_not_move_the_end(seed: int) -> None:
    dice = random.Random(seed)
    x = y = 0
    ways = [(x := x + dice.randint(-900, 900), y := y + dice.randint(-600, 600))
            for _ in range(200)]
    whole, lossy = Hand(), Hand()
    whole.swipe(1, ways)
    arriving = [(seq, way) for seq, way in enumerate(ways) if dice.random() > 0.3]
    for at in range(0, len(arriving) - 1, 5):
        arriving[at], arriving[at + 1] = arriving[at + 1], arriving[at]
    lossy.move(0, 0, 0, 0)   # the first gesture of a connection may only have lost its beginning
    for seq, way in arriving:
        lossy.move(1, seq, *way)
    for hand in (whole, lossy):
        hand.pointer.end(POINTER, 1, len(ways), *ways[-1])
    assert whole.win.at == lossy.win.at


def test_news_of_a_finished_gesture_is_dropped(hand: Hand) -> None:
    hand.move(5, 0, 1_000, 0)
    hand.move(6, 0, 1_000, 0)
    at = hand.win.at
    hand.move(5, 1, 90_000, 0)
    hand.move(6, 0, 90_000, 0)
    assert hand.win.at == at


def test_gesture_numbers_wrap_around(hand: Hand) -> None:
    hand.move(65_535, 0, 1_000, 0)
    hand.move(0, 0, 1_000, 0)
    hand.move(65_535, 1, 50_000, 0)
    assert hand.win.at == (960 + 2 * PIXELS_PER_MM, 540)


def test_a_gesture_that_outlives_the_connection_does_not_jump(hand: Hand) -> None:
    hand.move(3, 0, 1_000, 0)
    hand.pointer = hand.connect()
    at = hand.win.at
    hand.move(3, 40, 60_000, 0)
    assert hand.win.at == at
    hand.move(3, 41, 61_000, 0)
    assert hand.win.at == (at[0] + PIXELS_PER_MM, at[1])


# --- monitors and the user's own mouse ---

LEFT = Monitor(-2560, 0, 0, 1440, 1.5)
MAIN = Monitor(0, 0, 1920, 1080, 1.0)


def test_the_scale_is_the_monitors(hand: Hand) -> None:
    hand = Hand(LEFT, MAIN)
    hand.move(1, 0, 10_000, 0)
    assert hand.win.at[0] == 960 + 10 * PIXELS_PER_MM
    hand.win.at = (-1000, 500)
    hand.move(2, 0, 10_000, 0)
    assert hand.win.at[0] == -1000 + 15 * PIXELS_PER_MM


def test_the_pointer_stays_on_a_monitor(hand: Hand) -> None:
    hand = Hand(LEFT, MAIN)
    hand.win.at = (100, 1000)
    hand.move(1, 0, 0, 50_000)
    assert hand.win.at == (100, 1079)
    hand.move(1, 1, -40_000, 50_000)
    assert hand.win.at == (-380, 1079), "beside the main monitor lies the taller one"
    hand.move(1, 2, -40_000, 100_000)
    assert hand.win.at == (-380, 1439)


def test_a_slow_finger_crosses_to_the_next_monitor(hand: Hand) -> None:
    hand = Hand(LEFT, MAIN)
    hand.win.at = (3, 500)
    hand.swipe(1, ((step * -20, 0) for step in range(1, 51)))
    assert hand.win.at == (-13, 500), "3 pixels at 100 %, 40 units left of 1,000 at 150 %"


def test_the_way_past_an_edge_does_not_pile_up(hand: Hand) -> None:
    hand.move(1, 0, 500_000, 0)
    hand.move(1, 1, 499_000, 0)
    assert hand.win.at == (1919 - PIXELS_PER_MM, 540)


def test_the_users_own_mouse_wins(hand: Hand) -> None:
    hand.move(1, 0, 1_000, 0)
    hand.move(1, 1, 2_000, 0)
    hand.win.at = (100, 100)
    hand.move(1, 2, 3_000, 0)
    hand.win.at = (100, 100)
    hand.move(1, 3, 4_000, 0)
    assert hand.win.at == (100 + PIXELS_PER_MM, 100)


def test_a_mouse_position_that_lags_behind_is_not_the_user(hand: Hand) -> None:
    hand.move(1, 0, 1_000, 0)
    reached = [hand.win.at]
    for seq in range(1, 30):
        hand.move(1, seq, 1_000 + seq * 2_000, 0)
        reached.append(hand.win.at)
        hand.win.at = reached[-2]
    assert reached[-1] == (960 + 59 * PIXELS_PER_MM, 540)


def test_behind_the_lock_nothing_moves(hand: Hand) -> None:
    hand.win.is_open = False
    hand.move(1, 0, 10_000, 0)
    assert hand.win.events == []


# --- buttons ---

def test_a_press_first_brings_the_pointer_to_the_finger(hand: Hand) -> None:
    hand.move(1, 0, 1_000, 0)
    hand.pointer.press("left", True, 1, 3, 5_000, 0)   # the packets 1 and 2 got lost
    place = (960 + 5 * PIXELS_PER_MM, 540)
    assert hand.win.events[-2:] == [("move", *place), ("left", True, place)]


def test_a_tap_clicks_where_the_pointer_is(hand: Hand) -> None:
    hand.pointer.press("left", True, 1, 0, 0, 0)
    hand.pointer.press("left", False, 1, 1, 0, 0)
    assert hand.win.events == [("left", True, None), ("left", False, None)]
    assert hand.now == pytest.approx(100 + CLICK_APART_S)


def test_a_button_goes_down_once_and_up_once(hand: Hand) -> None:
    for down in (False, True, True, False, False):
        hand.pointer.press("right", down, 1, 0, 0, 0)
    assert [event[1] for event in hand.win.events] == [True, False]


def test_everything_is_released_once(hand: Hand) -> None:
    hand.pointer.press("left", True, 1, 0, 0, 0)
    hand.move(2, 0, 50_000, 0, ZOOM)
    hand.pointer.release_all()
    released = hand.win.events[-2:]
    assert released == [("left", False, None), ("key", CTRL, False)]
    count = len(hand.win.events)
    hand.pointer.release_all()
    assert len(hand.win.events) == count


def test_game_mode_moves_by_whole_steps(hand: Hand) -> None:
    hand.swipe(1, ((step * 100, step * -50) for step in range(1, 101)), RAW)
    assert sum(event[1] for event in hand.win.events) == pytest.approx(10 * PIXELS_PER_MM, abs=1)
    assert sum(event[2] for event in hand.win.events) == pytest.approx(-5 * PIXELS_PER_MM, abs=1)
    assert {event[0] for event in hand.win.events} == {"by"}


# --- the wheel ---

def test_the_wheel_follows_the_content(hand: Hand) -> None:
    hand.move(1, 0, 2_000, 10_000, SCROLL)
    assert hand.turned() == (10 * WHEEL_PER_MM, -2 * WHEEL_PER_MM)


def test_a_fast_scroll_glides_and_ends(hand: Hand) -> None:
    hand.swipe(1, ((0, step * 1_000) for step in range(1, 21)), SCROLL)
    hand.pointer.end(SCROLL, 1, 20, 0, 20_000)
    units_per_s = WHEEL_PER_MM / 0.008
    # The way of a speed that decays from there to 20 units a second.
    assert hand.glides() == pytest.approx(0.325 * (units_per_s - 20), rel=0.02)
    assert hand.thread.beside is None


def test_a_slow_scroll_or_a_rest_before_lifting_does_not_glide(hand: Hand) -> None:
    hand.swipe(1, ((0, step * 50) for step in range(1, 21)), SCROLL)
    hand.pointer.end(SCROLL, 1, 20, 0, 1_000)
    assert hand.thread.beside is None
    hand.swipe(2, ((0, step * 300) for step in range(1, 21)), SCROLL)
    hand.wait(0.4)
    hand.pointer.end(SCROLL, 2, 20, 0, 6_000)
    assert hand.thread.beside is None


@pytest.mark.parametrize("stop", ["gesture", "press", "release"])
def test_whatever_comes_next_stops_the_glide(hand: Hand, stop: str) -> None:
    hand.swipe(1, ((0, step * 1_000) for step in range(1, 21)), SCROLL)
    hand.pointer.end(SCROLL, 1, 20, 0, 20_000)
    assert hand.thread.beside is not None
    if stop == "gesture":
        hand.move(2, 0, 0, 0)
    elif stop == "press":
        hand.pointer.press("left", True, 1, 21, 0, 20_000)
    else:
        hand.pointer.release_all()
    assert hand.thread.beside is None


def test_the_phones_clock_may_wrap_around_while_scrolling(hand: Hand) -> None:
    hand.now = 2**32 / 1_000 - 0.05
    hand.swipe(1, ((0, step * 1_000) for step in range(1, 21)), SCROLL)
    hand.pointer.end(SCROLL, 1, 20, 0, 20_000)
    assert hand.glides() > 500


def test_zoom_turns_the_wheel_with_ctrl_held(hand: Hand) -> None:
    ways = [(round(math.log(1.1) * 1_000_000 * step / 10), 0) for step in range(1, 21)]
    hand.swipe(1, ways, ZOOM)
    hand.pointer.end(ZOOM, 1, 20, *ways[-1])
    assert hand.win.events[0] == ("key", CTRL, True)
    assert hand.win.events[-1] == ("key", CTRL, False)
    assert hand.turned()[0] == pytest.approx(240, abs=0.01)
    assert hand.thread.beside is None


def test_a_zoom_that_never_ended_lets_ctrl_go(hand: Hand) -> None:
    hand.move(1, 0, 50_000, 0, ZOOM)
    hand.move(2, 0, 1_000, 0)
    kinds = [event[0] for event in hand.win.events]
    assert kinds == ["key", "wheel", "key", "move"]


# --- the thread ---

def test_work_runs_in_order_and_a_broken_piece_stops_nothing(
    caplog: pytest.LogCaptureFixture,
) -> None:
    thread = InputThread(FakeWin())
    done: list[int] = []
    steps = iter((True, True, False))
    glided = threading.Event()

    def glide() -> bool:
        done.append(0)
        if go_on := next(steps):
            return go_on
        glided.set()
        return False

    def set_glide() -> None:
        thread.beside = glide

    thread.start()
    thread.post(done.append, 1)
    thread.post(int, "not a number")
    thread.post(done.append, 2)
    thread.post(set_glide)
    assert glided.wait(5)
    thread.post(done.append, 3)
    thread.stop()
    assert done == [1, 2, 0, 0, 0, 3]
    assert "input work failed" in caplog.text
