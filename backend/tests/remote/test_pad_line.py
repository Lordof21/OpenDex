"""Two fingers over an OpenDeX window go to its app and not to the mouse wheel (pad_line.py)."""
from __future__ import annotations

from typing import Any

import pytest
from remote_fakes import Pc, PhoneEnd

from opendex_remote.pointer import SCROLL, ZOOM


@pytest.fixture
def told(pc: Pc, monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    heard: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(pc.remote.pad, "takes", lambda: pc.desk.over)
    monkeypatch.setattr(pc.remote.pad, "tell", lambda name, **more: heard.append((name, more)))
    return heard


async def settled(pc: Pc, phone: PhoneEnd) -> None:
    phone.tell("ping", n=1)
    await phone.hears("pong")
    await pc.remote.input.do(lambda: None)


def wheels(pc: Pc) -> list[Any]:
    return [event for event in pc.win.events if event[0] == "wheel"]


async def test_a_scroll_over_a_window(pc: Pc, phone: PhoneEnd, told: list[Any]) -> None:
    pc.desk.over = True
    phone.motion(SCROLL, 5, 0, 0, 2_000)
    phone.motion(SCROLL, 5, 1, 0, 4_000)
    await settled(pc, phone)
    pc.desk.over = False                       # it stays the window's until the fingers lift
    phone.tell("end", mode=SCROLL, g=5, s=2, x=0, y=5_000)
    await settled(pc, phone)
    assert told[:3] == [("scroll", {"g": 5, "x": 0, "y": way}) for way in (2, 4, 5)]
    assert told[3][0] == "end" and told[3][1]["vx"] == 0
    assert wheels(pc) == []
    phone.motion(SCROLL, 6, 0, 0, 0)           # a finger is laid down: what glides there stops
    phone.motion(SCROLL, 7, 0, 0, 2_000)
    await settled(pc, phone)
    assert told[4:] == [("stop", {})] and wheels(pc)


async def test_how_fast_the_fingers_left_is_the_phone_s_word(pc: Pc, phone: PhoneEnd, told: list[Any]) -> None:
    pc.desk.over = True
    for seq in range(6):                       # 2 mm every 10 ms, and all of it comes at once
        phone.motion(SCROLL, 5, seq, 0, 2_000 * (seq + 1), time=10 * seq)
    phone.tell("end", mode=SCROLL, g=5, s=6, x=0, y=12_000)
    await settled(pc, phone)
    assert told[-1][0] == "end" and 120 < told[-1][1]["vy"] <= 200


async def test_a_zoom_over_a_window_holds_no_key(pc: Pc, phone: PhoneEnd, told: list[Any]) -> None:
    pc.desk.over = True
    phone.motion(ZOOM, 5, 0, 500_000, 0)
    await settled(pc, phone)
    assert told == [("zoom", {"g": 5, "log": 0.5})] and pc.win.events == []


async def test_beside_a_window_all_is_as_before(pc: Pc, phone: PhoneEnd, told: list[Any]) -> None:
    pc.desk.over = False
    phone.motion(SCROLL, 5, 0, 0, 2_000)
    await settled(pc, phone)
    pc.desk.over = True
    phone.motion(SCROLL, 5, 1, 0, 4_000)
    await settled(pc, phone)
    assert told == [] and wheels(pc)


async def test_a_phone_that_leaves_lets_go(pc: Pc, phone: PhoneEnd, told: list[Any]) -> None:
    pc.desk.over = True
    phone.motion(SCROLL, 5, 0, 0, 2_000)
    phone.tell("bye")
    await pc.until(lambda: ("end", {}) in told)


async def test_four_fingers_change_the_window(pc: Pc, phone: PhoneEnd, told: list[Any]) -> None:
    pc.desk.over = True
    phone.tell("swipe", fingers=4, dir="down")
    phone.tell("swipe", fingers=4, dir="up")
    await settled(pc, phone)
    assert told == [("act", {"act": "smaller"}), ("act", {"act": "larger"})] and pc.win.events == []


async def test_the_fingers_are_the_pads_while_it_is_in_front(pc: Pc, phone: PhoneEnd, told: list[Any]) -> None:
    name = pc.remote.store.all()[0].android_id = "a1"
    phone.tell("prefs", feel=False, own=True)
    phone.tell("prefs", feel=False, own=True)
    await settled(pc, phone)
    assert told == [("own", {"phones": [name]})]
    phone.tell("prefs", feel=False)
    phone.tell("prefs", feel=False, own=True)
    phone.tell("bye")
    await pc.until(lambda: len(told) == 4)
    assert [more["phones"] for _, more in told] == [[name], [], [name], []]


async def test_what_does_not_glide_is_not_stopped(pc: Pc, phone: PhoneEnd, told: list[Any]) -> None:
    pc.desk.over = True
    phone.motion(SCROLL, 5, 0, 0, 1_000, time=0)
    phone.motion(SCROLL, 5, 1, 0, 1_100, time=70)          # so slowly that the app lets it lie
    phone.tell("end", mode=SCROLL, g=5, s=2, x=0, y=1_100)
    phone.motion(SCROLL, 6, 0, 0, 0, time=300)
    await settled(pc, phone)
    assert [name for name, _ in told] == ["scroll", "scroll", "scroll", "end"]
