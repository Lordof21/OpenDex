"""The live picture's chain: which way is tried first, what is sent, and the talk of the two
processes. The graphics card's part is measured on the PC (opendex_remote.trial.picture)."""
from __future__ import annotations

import asyncio
import json
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from opendex_remote import capture, chain
from opendex_remote.capture import Source, Wish
from opendex_remote.chain import (
    FAILED,
    FRAME,
    FRAME_HEAD,
    HEAD,
    OPENED,
    Card,
    Chain,
    Output,
    Shot,
    Unavailable,
)
from opendex_remote.protocol import Problem
from opendex_remote.trial.picture import Minute, verdict

SCREEN = (0, 0, 1920, 1080)
TALL = (1920, 0, 3000, 1920)
INTEL = 0x8086


def job(**more: Any) -> dict[str, Any]:
    return {"window": 0, "monitor": list(SCREEN), "rect": list(SCREEN), "w": 1920, "h": 1080,
            "codecs": ["h264"], "rate": 6_000_000, "family": ""} | more


def card(index: int, vendor: int, *rects: tuple[int, int, int, int]) -> Card:
    return Card(index, vendor, [Output(i, 100 * index + i + 1, rect, rect == TALL)
                                for i, rect in enumerate(rects)])


def straight(job: dict[str, Any], cards: list[Card], window_on: int) -> list[chain.Way]:
    """The ways that never leave the card."""
    return [way for way in chain.ways(job, cards, window_on) if way.place is None]


@pytest.mark.parametrize(("vendor", "families"), [
    (chain.NVIDIA, ["nvenc", "mf"]), (chain.AMD, ["amf", "mf"]), (INTEL, ["mf"]),
])
def test_the_cards_own_encoder_comes_first(vendor: int, families: list[str]) -> None:
    found = straight(job(), [card(0, vendor, SCREEN)], 0)
    assert [way.family for way in found] == families
    assert all(way.source.startswith("ddagrab=output_idx=0:draw_mouse=0") for way in found)


def test_the_encoder_that_worked_last_time_goes_first() -> None:
    found = straight(job(family="mf"), [card(0, chain.NVIDIA, SCREEN)], 0)
    assert [way.family for way in found] == ["mf", "nvenc"]


def test_the_better_codec_is_given_up_last() -> None:
    found = straight(job(codecs=["hevc", "h264"]), [card(0, chain.NVIDIA, SCREEN)], 0)
    assert [(way.codec, way.family) for way in found] == [
        ("hevc", "nvenc"), ("hevc", "mf"), ("h264", "nvenc"), ("h264", "mf")]


def test_a_laptops_second_card_is_tried_with_windows_own_capture() -> None:
    found = straight(job(), [card(0, INTEL, SCREEN), card(1, chain.NVIDIA)], 0)
    assert [(way.card, way.family) for way in found] == [(0, "mf"), (1, "nvenc")]
    assert found[1].source.startswith("gfxcapture=hmonitor=1:")


def test_a_window_is_captured_from_the_card_that_shows_it() -> None:
    cards = [card(0, INTEL, SCREEN), card(1, chain.NVIDIA, TALL)]
    found = chain.ways(job(window=77), cards, 101)
    assert (found[0].card, found[0].family) == (1, "nvenc")
    assert found[0].source.startswith("gfxcapture=hwnd=77:capture_cursor=0:capture_border=1")


def test_a_screen_that_stands_on_its_side_is_not_taken_from_the_card() -> None:
    found = chain.ways(job(monitor=list(TALL), rect=[2000, 100, 2500, 700]),
                       [card(0, chain.NVIDIA, SCREEN, TALL)], 0)
    assert found[0].source.startswith("gfxcapture=hmonitor=2:")
    assert found[0].source.endswith("crop_left=80:crop_top=100:crop_right=500:crop_bottom=1220")


def test_a_part_of_the_screen() -> None:
    found = chain.ways(job(rect=[100, 50, 900, 650]), [card(0, INTEL, SCREEN)], 0)
    assert found[0].source.endswith("video_size=800x600:offset_x=100:offset_y=50")


def test_the_pcs_memory_is_the_last_way() -> None:
    found = chain.ways(job(), [card(0, chain.AMD, SCREEN), card(1, chain.NVIDIA)], 0)
    assert [way.place for way in found] == [None, None, None, SCREEN, SCREEN]
    assert [(way.card, way.family) for way in found[3:]] == [(0, "amf"), (0, "nvenc")]


def test_of_a_window_the_memory_gets_what_lies_on_the_screen() -> None:
    found = chain.ways(job(window=77, rect=[-100, 50, 900, 1200]),
                       [card(0, chain.NVIDIA, SCREEN)], 1)
    assert found[-1].place == (0, 50, 900, 1080)
    assert found[-1].source.endswith("video_size=900x1030:offset_x=0:offset_y=50")


def test_a_screen_on_its_side_does_not_go_through_the_memory() -> None:
    found = chain.ways(job(monitor=list(TALL), rect=[2000, 100, 2500, 700]),
                       [card(0, chain.NVIDIA, SCREEN, TALL)], 0)
    assert all(way.place is None for way in found)


def test_a_screen_nobody_knows_has_no_way() -> None:
    assert chain.ways(job(), [card(0, INTEL, TALL)], 0) == []


@pytest.mark.parametrize(("rect", "most", "size"), [
    (SCREEN, (2400, 1080), (1920, 1080)),               # never larger than it is
    ((0, 0, 3840, 2160), (1920, 1080), (1920, 1080)),
    ((10, 10, 511, 1041), (1080, 2300), (500, 1030)),    # even
    ((0, 0, 1000, 500), (301, 301), (300, 150)),
])
def test_the_size_of_the_picture(
    rect: tuple[int, int, int, int], most: tuple[int, int], size: tuple[int, int],
) -> None:
    assert chain.fitted(rect, most) == size


def test_the_header_is_the_parameter_sets_alone() -> None:
    sps, pps, picture = b"\x67\x01\x02", b"\x68\x03", b"\x65\x04\x05"
    data = b"\0\0\0\1" + sps + b"\0\0\1" + pps + b"\0\0\0\1" + picture
    assert chain.header_of(data, "h264") == b"\0\0\0\1" + sps + b"\0\0\0\1" + pps
    vps = b"\x40\x01\x0c"
    assert chain.header_of(b"\0\0\1" + vps + b"\0\0\1\x26\x01", "hevc") == b"\0\0\0\1" + vps


# --- what is sent when ---------------------------------------------------------------------------

class FakePicture:
    """Encodes at once, or only after another frame has come (`holds`)."""

    def __init__(self, holds: int = 0) -> None:
        self.asked: list[tuple[Any, bool]] = []
        self.rate = 0
        self.owes = False
        self._holds = holds

    def set_rate(self, bits: int) -> None:
        self.rate = bits

    def encode(self, shot: Shot, key: bool) -> list[tuple[int, bool, Any, bytes]]:
        self.asked.append((shot.frame, key))
        if self._holds:
            self._holds -= 1
            self.owes = True
            return []
        self.owes = False
        return [(shot.taken_us, key, shot.rect, b"data")]


class Told(list[tuple[int, bytes]]):
    def __call__(self, kind: int, body: bytes) -> None:
        self.append((kind, body))


def shot(frame: Any) -> Shot:
    return Shot(frame, SCREEN, 5)


@pytest.fixture
def told() -> Told:
    return Told()


@pytest.fixture
def step(told: Told) -> Callable[..., Chain]:
    """The encoding thread's step, without its thread: only where it would not wait for ever."""
    def make(picture: Any, *frames: Any, taken: int = 0, key: bool = False) -> Chain:
        one = Chain(told)
        for frame in frames:
            one._shot, one._is_new = shot(frame), True
        one._in_flight = chain.IN_FLIGHT - taken
        if key:
            one.hear({"t": "key"})
        return one
    return make


def test_the_newest_frame_goes_when_the_line_has_room(
    told: Told, step: Callable[..., Chain],
) -> None:
    picture = FakePicture()
    one = step(picture, "old", "new", taken=1)
    one._encode(picture)  # type: ignore[arg-type]
    assert picture.asked == [("new", False)]
    kind, body = told[0]
    assert (kind, FRAME_HEAD.unpack_from(body)) == (FRAME, (5, 0, *SCREEN))
    assert body[FRAME_HEAD.size:] == b"data"
    assert one._in_flight == chain.IN_FLIGHT


def test_a_key_frame_of_a_still_screen_is_its_last_frame(step: Callable[..., Chain]) -> None:
    picture = FakePicture()
    one = step(picture, "still", taken=2)
    one._encode(picture)  # type: ignore[arg-type]
    one.hear({"t": "key"})
    one._encode(picture)  # type: ignore[arg-type]
    assert picture.asked == [("still", False), ("still", True)]


def test_what_the_encoder_keeps_is_pushed_out(
    told: Told, step: Callable[..., Chain], monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(chain, "OWED_S", 0.001)
    picture = FakePicture(holds=1)
    one = step(picture, "last", taken=2)
    one._encode(picture)  # type: ignore[arg-type]
    assert told == []
    one._encode(picture)  # type: ignore[arg-type]
    assert len(told) == 1


def test_a_new_rate_is_set_before_the_next_frame(step: Callable[..., Chain]) -> None:
    picture = FakePicture()
    one = step(picture, "a", taken=2)
    one.hear({"t": "rate", "bits": 4_500_000})
    one._encode(picture)  # type: ignore[arg-type]
    assert picture.rate == 4_500_000


def test_no_way_at_all_is_told(told: Told, monkeypatch: pytest.MonkeyPatch) -> None:
    def nothing(_self: Chain, _job: dict[str, Any]) -> None:
        raise Unavailable("no_encoder", "none of three")
    monkeypatch.setattr(Chain, "_open", nothing)
    Chain(told).run(job())
    assert [(kind, json.loads(body)) for kind, body in told] == [
        (FAILED, {"code": "no_encoder", "why": "none of three"})]


# --- the two processes ---------------------------------------------------------------------------

CHILD = """
import json, struct, sys
head = struct.Struct("<BI")
def tell(kind, body):
    sys.stdout.buffer.write(head.pack(kind, len(body)) + body)
    sys.stdout.buffer.flush()
for line in sys.stdin.buffer:
    message = json.loads(line)
    if message["t"] == "open":
        {answer}
    elif message["t"] == "taken":
        tell(3, json.dumps({{"code": "window_gone", "why": "closed"}}).encode())
"""
GOOD = ('tell(1, json.dumps({"codec": "h264", "family": "mf", "w": message["w"], "h": 2, '
        '"header": "0001", "is_place": False}).encode()); '
        'tell(2, struct.pack("<QB4i", 9, 1, 0, 0, 4, 2) + b"xy")')
SOURCE = Source(0, SCREEN, SCREEN)
WISH = Wish((1920, 1080), ("h264",), 6_000_000)


@pytest.fixture
def child(monkeypatch: pytest.MonkeyPatch) -> Callable[[str], None]:
    real = asyncio.create_subprocess_exec

    def answers(answer: str) -> None:
        async def start(*_: Any, **options: Any) -> Any:
            return await real(sys.executable, "-c", CHILD.format(answer=answer), **options)
        monkeypatch.setattr(asyncio, "create_subprocess_exec", start)
    return answers


async def test_a_picture_from_open_to_its_end(child: Callable[[str], None]) -> None:
    child(GOOD)
    one = await capture.Chain.start()
    opened = await one.open(SOURCE, WISH)
    assert opened == ("h264", 1920, 2, b"\0\1", "mf", False)
    frames = one.frames()
    frame = await anext(frames)
    assert (frame.time_us, frame.is_key, frame.rect, bytes(frame.data)) == (
        9, True, (0, 0, 4, 2), b"xy")
    one.taken()
    with pytest.raises(Problem, match="window_gone"):
        await anext(frames)
    await one.close()
    await one.close()


@pytest.mark.parametrize("answer", ["pass", "sys.exit()"], ids=["silent", "crashed"])
async def test_a_chain_that_gives_nothing(
    child: Callable[[str], None], answer: str, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(capture, "FIRST_FRAME_S", 0.5)
    child(answer)
    one = await capture.Chain.start()
    with pytest.raises(Problem, match="view_failed"):
        await one.open(SOURCE, WISH)
    await one.close()


def test_the_measurement_says_which_limit_did_not_hold() -> None:
    first = Minute(1, 3600, 6.0, 9.0, 12.0, 59.9, 180)
    minutes = [first, first._replace(minute=2, memory_mb=260),
               first._replace(p95=12.4, memory_mb=280)]
    assert [sentence.rsplit(": ", 1)[1] for sentence in verdict(minutes)] == [
        "tutmadı", "tuttu", "tuttu"]


def test_the_message_heads_fit_the_protocol() -> None:
    assert (HEAD.size, FRAME_HEAD.size, OPENED) == (5, 25, 1)


def test_the_packaged_program_starts_itself_and_no_python(monkeypatch: pytest.MonkeyPatch) -> None:
    """Nuitka's `sys.executable` is a python(.exe) beside the program that nobody has put there."""
    assert capture.ourselves() == [sys.executable, "-m", "opendex_remote"]
    monkeypatch.setattr(capture, "is_packaged", lambda: True)
    monkeypatch.setattr(sys, "executable", "/nowhere/python")
    (program,) = capture.ourselves()
    assert Path(program).is_file()
