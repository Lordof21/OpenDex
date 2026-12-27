"""Two fingers of a touchpad as two fingers on the phone (app/input/pad_hand.py)."""
import asyncio
import math
import struct
from types import SimpleNamespace

import pytest

from app.input.pad_hand import CSS_PIXELS_PER_MM, FINGERS, GLIDE_S, MIN_SPAN_DP, SLOP_DP, Aim, PadAim, PadHand, throw_speed
from app.input.touch_control import resolve_pointer_id

DOWN, UP, MOVE = 0, 1, 2
W, H, DPI = 1000, 700, 200
DP = DPI / 160
AIM = Aim("w", 500, 350, 1.0)


class Glass:
    """What Android sees: one line per message, and that it always makes sense."""

    def __init__(self):
        self.said, self.at, self.now, self.times = [], {}, 0.0, []

    async def send(self, payload):
        _, action, pointer, x, y, *_ = struct.unpack("!BBQiiHHHii", payload)
        assert 0 <= x <= W and 0 <= y <= H
        assert (pointer in self.at) == (action != DOWN), "a finger lands once, and only one that is down moves or lifts"
        self.at[pointer] = (x, y)
        if action == UP:
            del self.at[pointer]
        self.times.append(self.now)
        self.said.append((action, FINGERS.index({resolve_pointer_id(f): f for f in FINGERS}[pointer]), x, y))

    def ways(self):
        """How far the content was drawn, over all fingers: moves only, a finger that lands draws nothing."""
        x = y = 0
        last = {}
        for action, finger, at_x, at_y in self.said:
            if action == MOVE:
                x, y = x + at_x - last[finger][0], y + at_y - last[finger][1]
            last[finger] = (at_x, at_y)
        return x, y


@pytest.fixture
def glass():
    return Glass()


@pytest.fixture
def session(glass):
    return SimpleNamespace(control=glass, display_w=W, display_h=H, target_display_w=W, dpi=DPI)


@pytest.fixture
def hand(session, glass):
    glass.now = 0.0

    async def at_once(seconds):
        glass.now += seconds
    return PadHand(lambda window: session if window == "w" else None, sleep=at_once, clock=lambda: glass.now)


async def test_a_scroll_is_a_finger_that_is_drawn_and_let_go(hand, glass):
    for way in (1, 2, 3):
        await hand.scroll(7, 0, -way, AIM)
    await hand.end()
    assert glass.said[0] == (DOWN, 0, 500, 350)
    assert [action for action, *_ in glass.said][-1] == UP and not glass.at
    # What Android swallows before it believes the finger comes on top: the content has moved by the whole way.
    assert glass.ways()[1] == pytest.approx(-(3 * CSS_PIXELS_PER_MM + SLOP_DP * DP), abs=2)
    assert glass.ways()[0] == 0


def left_at(glass):
    """Pixels a second over the last two moves, as Android sees them."""
    moves = [(at, y) for at, (action, _, _, y) in zip(glass.times, glass.said, strict=True) if action == MOVE]
    (t0, y0), (t1, y1) = moves[-3], moves[-1]
    return (y1 - y0) / (t1 - t0)


@pytest.mark.parametrize("speed", [60, 200, 400, -400])
async def test_a_flick_glides_as_far_as_in_a_window_of_the_pc(hand, glass, speed):
    await hand.scroll(7, 0, math.copysign(5, speed), AIM)
    await hand.end((0.0, speed))
    assert not glass.at and glass.said[-1][:2] == (UP, 1), "by a finger that has no other past"
    wanted = math.copysign(throw_speed(abs(speed) * CSS_PIXELS_PER_MM * GLIDE_S / DP) * DP, speed)
    assert left_at(glass) == pytest.approx(wanted, rel=0.12)


def test_android_glides_further_the_faster_it_is():
    assert throw_speed(500) == pytest.approx(1_730, rel=0.03) and throw_speed(2_000) == pytest.approx(3_840, rel=0.03)


async def test_fingers_that_rested_throw_nothing(hand, glass):
    await hand.scroll(7, 0, 5, AIM)
    before = glass.now
    await hand.end((0.0, 3.0))
    assert glass.now - before >= 0.05 and glass.said[-1][0] == UP and glass.said[-2][2:] == glass.said[-3][2:]


async def test_at_the_edge_of_a_small_window_the_last_finger_still_moves(hand, glass):
    await hand.scroll(7, 0, -5, AIM._replace(y=10))
    await hand.end((0.0, -400.0))
    assert left_at(glass) < -1_000


async def test_a_long_way_is_handed_from_finger_to_finger(hand, glass):
    for way in range(1, 101):
        await hand.scroll(7, 0, way, AIM)
        assert glass.at, "never without a finger: the app would take that for a throw"
    await hand.end()
    assert glass.ways()[1] == pytest.approx(100 * CSS_PIXELS_PER_MM + SLOP_DP * DP, abs=20)
    assert {finger for _, finger, *_ in glass.said} == {0, 1}


async def test_the_window_s_scale_counts(hand, glass):
    await hand.scroll(1, 2, 0, AIM._replace(scale=2.0))
    await asyncio.sleep(0)                         # the finger follows beside the messages
    assert glass.ways()[0] == pytest.approx(2 * CSS_PIXELS_PER_MM * 2 + SLOP_DP * DP, abs=1)


def spans(glass):
    """The distance of the two fingers after each message."""
    at = {}
    for action, finger, x, y in glass.said:
        at[finger] = (x, y)
        if action == UP:
            del at[finger]
        if len(at) == 2:
            yield math.dist(*at.values())


@pytest.mark.parametrize("log", [math.log(2), -math.log(2)], ids=["in", "out"])
async def test_a_pinch_is_wide_enough_for_android_and_as_large_as_asked(hand, glass, log):
    for part in range(1, 11):
        await hand.zoom(3, log * part / 10, AIM)
    seen = list(spans(glass))
    assert min(seen) >= min(MIN_SPAN_DP * DP, math.hypot(W, H) * 0.92 * 0.4) - 2
    assert math.log(seen[-1] / seen[2]) == pytest.approx(log, abs=0.02)      # 0: landed, 1 and 2: past what Android swallows
    (x0, y0), (x1, y1) = glass.at.values()
    assert ((x0 + x1) / 2, (y0 + y1) / 2) == pytest.approx((500, 350), abs=1)
    await hand.end()
    assert not glass.at


async def test_a_pinch_beyond_the_screen_takes_hold_again(hand, glass):
    for part in range(1, 41):
        await hand.zoom(3, math.log(20) * part / 40, AIM)
    await hand.end()
    assert sum(action == DOWN for action, *_ in glass.said) >= 4 and not glass.at


async def test_near_an_edge_the_pair_moves_inwards_together(hand, glass):
    await hand.zoom(3, 0.2, AIM._replace(x=2, y=699))
    assert len(glass.at) == 2


async def test_a_burst_of_messages_does_not_make_the_finger_jump(hand, glass):
    await hand.scroll(7, 0, 1, AIM)
    said = len(glass.said)
    await hand.scroll(7, 0, 11, AIM)                # what the network held back comes at once
    await asyncio.sleep(0)
    steps = [b[3] - a[3] for a, b in zip(glass.said[said - 1:], glass.said[said:], strict=False)]
    assert len(steps) > 5 and max(steps) < 0.4 * 10 * CSS_PIXELS_PER_MM
    assert glass.ways()[1] == pytest.approx(11 * CSS_PIXELS_PER_MM + SLOP_DP * DP, abs=2), "and nothing of the way is lost"


async def test_a_glide_is_stopped_without_a_touch(hand, glass):
    await hand.stop(AIM)
    assert glass.now == 0 and [action for action, *_ in glass.said] == [DOWN, MOVE], "the messages do not wait for it"
    await asyncio.sleep(0)
    assert [action for action, *_ in glass.said] == [DOWN, MOVE, MOVE, UP]
    assert glass.times[-1] >= 0.05, "it has rested, so it throws nothing"
    assert abs(glass.ways()[1]) >= 8 * DP, "less than that would be a tap"


async def test_the_finger_that_stopped_a_glide_goes_on_with_the_scroll(hand, glass):
    await hand.stop(AIM)
    before = glass.ways()[1]
    await hand.scroll(8, 0, -3, AIM)
    await hand.end()
    assert glass.now == 0 and [action for action, *_ in glass.said].count(DOWN) == 1
    assert glass.ways()[1] - before == pytest.approx(-3 * CSS_PIXELS_PER_MM, abs=2)


async def test_a_pinch_after_a_stopped_glide_lets_the_finger_rest_first(hand, glass):
    await hand.stop(AIM)
    await hand.zoom(8, 0.2, AIM)
    assert glass.now >= 0.05 and len(glass.at) == 2
    await hand.end()
    assert not glass.at


async def test_a_gesture_belongs_to_the_window_it_began_on(hand, glass, session):
    await hand.scroll(1, 0, 5, None)
    await hand.scroll(1, 0, 6, AIM)
    assert glass.said == []
    await hand.scroll(2, 0, 1, AIM)
    said = len(glass.said)
    session.control = Glass()                      # rebuilt in the middle of it
    await hand.scroll(2, 0, 2, AIM)
    await asyncio.sleep(0)
    await hand.end()
    assert len(glass.said) == said and session.control.said == []


def test_only_the_last_window_can_take_its_aim_back():
    aim, news = PadAim(), []
    aim.watchers.add(lambda: news.append(aim.now is not None))
    aim.set(AIM, "a")
    aim.set(AIM._replace(window_id="small"), "b")
    aim.clear("a")
    assert aim.now.window_id == "small"
    aim.clear("b")
    assert news == [True, False]


async def test_a_window_rebuilt_in_the_middle_of_a_scroll_does_not_hold_the_next_one(hand, glass, session):
    """The old line was asked to let the finger go, refused, and every later gesture began by asking it again."""
    await hand.scroll(1, 0, 10, AIM)

    async def closed(_payload):
        raise ConnectionResetError

    old, session.control = session.control, Glass()
    old.send = closed
    await hand.scroll(2, 0, 10, AIM)
    await hand.end()
    assert session.control.said and not session.control.at
