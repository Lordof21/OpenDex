"""What can be felt of the desktop, by whom, and how often (feel.py)."""
from __future__ import annotations

import pytest
from remote_fakes import FakeSense, Pc, PhoneEnd

from opendex_remote import feel
from opendex_remote.feel import (
    DROP, EDGE, NO, OTHER, SNAP, YES, Feel, can_drop_now, grip, is_at_end, is_resize,
)

HALF = (0, 0, 960, 1040)


@pytest.mark.parametrize("before, after, is_one", [
    (HALF, (0, 0, 700, 1040), True), ((960, 0, 1920, 1040), (700, 0, 1920, 1040), True),
    ((300, 200, 1100, 800), HALF, False), (HALF, (960, 0, 1920, 1040), False),
    (HALF, HALF, False), (None, HALF, False),
])
def test_a_pulled_side_is_not_a_snap(
    before: tuple[int, int, int, int] | None, after: tuple[int, int, int, int], is_one: bool,
) -> None:
    assert is_resize(before, after) is is_one


@pytest.mark.parametrize("module, number, says", [
    ("C:\\Windows\\System32\\ole32.dll", 1, NO), ("C:\\Windows\\System32\\OLE32.DLL", 2, YES),
    ("ole32.dll", 3, YES), ("ole32.dll", 4, YES), ("ole32.dll", 9, OTHER),
    ("USER32.DLL", 32_648, NO), ("USER32.DLL", 32_512, OTHER), ("chrome.dll", 2, OTHER),
    ("", 0, OTHER),
])
def test_what_a_pointer_says(module: str, number: int, says: str) -> None:
    assert grip(module, number) == says


@pytest.mark.parametrize("before, now, is_one", [
    (OTHER, YES, True), (NO, YES, True), (NO, OTHER, True),
    (YES, YES, False), (YES, OTHER, False), (OTHER, OTHER, False), (OTHER, NO, False),
    (YES, NO, False),
])
def test_where_it_can_be_dropped(before: str, now: str, is_one: bool) -> None:
    assert can_drop_now(before, now) is is_one


def test_the_ends_of_a_slider() -> None:
    assert is_at_end(0, 0, 100) and is_at_end(100, 0, 100) and is_at_end(101, 0, 100)
    assert not is_at_end(99.9, 0, 100)
    assert not is_at_end(0, 0, 0), "a slider that cannot move has no end"


class Hand:
    """Two phones and a clock that stands still."""

    def __init__(self) -> None:
        self.sense, self.now = FakeSense(), 10.0
        self.feel = Feel(self.sense, lambda: self.now)
        self.felt: list[tuple[str, str]] = []

    def want(self, phone: str, wants: bool = True) -> None:
        self.feel.want(phone, (lambda kind: self.felt.append((phone, kind))) if wants else None)

    def happens(self, kind: str) -> None:
        assert self.sense.tell is not None
        self.sense.tell(kind)


@pytest.fixture
def hand() -> Hand:
    return Hand()


def test_windows_is_listened_to_only_while_somebody_wants_it(hand: Hand) -> None:
    hand.want("a", False)
    assert hand.sense.asked == []
    hand.want("a")
    hand.want("a")
    hand.want("b")
    hand.want("a", False)
    assert hand.sense.asked == ["start"]
    hand.want("b", False)
    assert hand.sense.asked == ["start", "stop"]


def test_the_same_thing_is_not_felt_twice_at_once(hand: Hand) -> None:
    hand.want("a")
    hand.happens(DROP)
    hand.happens(DROP)
    hand.happens(EDGE)
    hand.now += feel.APART_S
    hand.happens(DROP)
    assert hand.felt == [("a", DROP), ("a", EDGE), ("a", DROP)]


def test_a_drag_is_felt_by_the_phone_that_drags(hand: Hand) -> None:
    hand.want("a")
    hand.want("b")
    hand.happens(SNAP)
    hand.feel.hold("a", True)
    hand.feel.hold("a", True)
    hand.feel.hold("b", False)
    hand.happens(DROP)
    hand.feel.hold("a", False)
    assert hand.felt == [("a", SNAP), ("b", SNAP), ("a", DROP)]
    assert hand.sense.asked == ["start", "down", "up"]


def test_a_phone_that_leaves_in_a_drag_lets_go(hand: Hand) -> None:
    hand.want("a")
    hand.feel.hold("a", True)
    hand.want("a", False)
    assert hand.sense.asked == ["start", "down", "up", "stop"]


def test_a_phone_that_does_not_want_it_changes_nothing(hand: Hand) -> None:
    hand.feel.hold("a", True)
    hand.feel.hold("a", False)
    assert hand.sense.asked == []


async def test_from_the_setting_to_the_finger(pc: Pc, phone: PhoneEnd) -> None:
    phone.tell("prefs", feel=True)
    phone.tell("press", b="left", down=True, g=1, s=0, x=0, y=0)
    await pc.until(lambda: len(pc.win.events) == 1)
    assert pc.sense.asked == [], "only on the pad"
    phone.tell("surface", name="pad")
    await pc.until(lambda: pc.sense.asked == ["start"])
    phone.tell("press", b="left", down=False, g=1, s=1, x=0, y=0)
    phone.tell("press", b="left", down=True, g=2, s=0, x=0, y=0)
    await pc.until(lambda: pc.sense.asked == ["start", "down"])
    pc.sense.tell(DROP)
    assert await phone.hears("feel") == {"t": "feel", "kind": "drop"}
    phone.tell("surface", name="pc")
    await pc.until(lambda: pc.sense.asked == ["start", "down", "up", "stop"])


async def test_a_new_connection_keeps_what_it_wants(pc: Pc, phone: PhoneEnd) -> None:
    phone.tell("surface", name="pad")
    phone.tell("prefs", feel=True)
    await pc.until(lambda: pc.sense.asked == ["start"])
    again = PhoneEnd(phone.port, phone.phone, phone.key)
    await again.connect()
    again.tell("surface", name="pad")
    again.tell("prefs", feel=True)
    await phone.is_dropped()
    await pc.until(lambda: pc.sense.asked == ["start", "stop", "start"])
    phone.writer.close()
    again.tell("ping", n=1)
    await again.hears("pong")
    assert pc.sense.tell is not None
