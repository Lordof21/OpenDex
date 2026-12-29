"""The live picture from `view.open` to its end (live.py), and the pointer on it (cursor.py). The
chain itself is in test_capture.py."""
from __future__ import annotations

import asyncio
import time
import struct
from collections.abc import AsyncIterator
from typing import Any

import pytest
from remote_fakes import FakeChain, FakeChains, Pc, PhoneEnd

from opendex_remote import capture, live, protocol
from opendex_remote.cursor import OTHER, PointerNow, on_picture
from opendex_remote.live import MOBILE_RATE, USB_RATE, Pace
from opendex_remote.mobile_view import DOWN
from opendex_remote.session import SETTLE_S
from opendex_remote.win_input import CTRL, SHIFT
from opendex_remote.windows import Window

NOTES = Window(0x1A, 1, "Notes", "Notepad", "notepad.exe", False, False, True)
PLAYER = Window(0x2B, 2, "Film", "Player", "vlc.exe", False, False, False)
PLACE, WIDE = (100, 100, 900, 700), (0, 0, 1000, 800)
STANDING, LYING = (1080, 1600), (1600, 1080)


@pytest.fixture(autouse=True)
def quick(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(live, "GLANCE_S", 0.005)
    monkeypatch.setattr(live, "ATTACH_S", 0.3)


class Viewer:
    """A phone that opens pictures."""

    def __init__(self, pc: Pc, phone: PhoneEnd) -> None:
        self.pc, self.phone = pc, phone
        self.chains: FakeChains = pc.desk.chains
        self._rid = 0

    async def open(self, **fields: Any) -> dict[str, Any]:
        self._rid += 1
        self.phone.tell("view.open", **{
            "rid": self._rid, "kind": "window", "id": NOTES.id, "w": STANDING[0], "h": STANDING[1],
            "density": 400, "mobile": True, "codecs": ["h264", "hevc"], **fields})
        return await self.phone.hears("result")

    async def watch(self, number: int) -> PhoneEnd:
        return await self.phone.beside("video", view=number)

    @property
    def chain(self) -> FakeChain:
        return self.chains.opened[-1]

    async def next_chain(self, count: int) -> FakeChain:
        await self.pc.until(lambda: len(self.chains.opened) == count)
        return self.chain


@pytest.fixture
async def viewer(pc: Pc, phone: PhoneEnd) -> AsyncIterator[Viewer]:
    pc.shell.windows = [NOTES, PLAYER]
    pc.places.at = {NOTES.handle: PLACE, PLAYER.handle: WIDE}
    phone.tell("win.list", thumbs=False, w=300)
    await phone.hears("windows")
    yield Viewer(pc, phone)


async def shown(video: PhoneEnd) -> tuple[int, int, bool, tuple[int, ...], bytes]:
    """View, frame, whether it is a key frame, where it was, and the picture."""
    message = await video.hears("video")
    while message["kind"] != protocol.VIDEO_FRAME:
        message = await video.hears("video")
    view, frame, _, flags, *rect = struct.unpack_from(">IIQB4i", message["body"])
    return view, frame, flags == 1, tuple(rect), message["body"][33:]


# --- there and back ------------------------------------------------------------------------------

async def test_a_window_from_the_tap_to_its_first_frames(pc: Pc, viewer: Viewer) -> None:
    result = await viewer.open()
    number = result["data"]["view"]
    assert viewer.chain.source[:3] == (NOTES.handle, (0, 0, 1920, 1080), (100, 100, 600, 841))
    assert viewer.chain.wish == (STANDING, ("h264",), MOBILE_RATE)
    video = await viewer.watch(number)
    config = await video.hears("video")
    assert config["kind"] == protocol.VIDEO_CONFIG
    assert struct.unpack_from(">IBxHH", config["body"]) == (number, 1, 500, 741)
    assert config["body"][10:] == b"header"
    assert await shown(video) == (number, 1, True, (100, 100, 600, 841), b"picture")
    viewer.chain.gives(data=b"next")
    assert (await shown(video))[1:3] == (2, False)
    await pc.until(lambda: viewer.chain.said == ["taken", "taken"])


async def test_the_phone_hears_what_it_sees(viewer: Viewer) -> None:
    viewer.phone.tell("view.open", rid=1, kind="window", id=NOTES.id, w=1080, h=1600, density=400,
                      mobile=True, codecs=["h264"])
    opened = await viewer.phone.hears("view.opened")
    assert opened == {"t": "view.opened", "view": 1, "w": 500, "h": 741, "context": "other",
                      "input": "touch", "resizable": True, "secure": False}


async def test_leaving_stops_the_encoder_and_puts_the_window_back(pc: Pc, viewer: Viewer) -> None:
    number = (await viewer.open())["data"]["view"]
    viewer.phone.tell("view.close", view=number)
    await pc.until(lambda: pc.places.at[NOTES.handle] == PLACE)
    assert viewer.chains.encoders == 0


async def test_a_program_with_a_size_of_its_own_keeps_it(pc: Pc, viewer: Viewer) -> None:
    await viewer.open(id=PLAYER.id)
    assert viewer.chain.source[:3] == (PLAYER.handle, (0, 0, 1920, 1080), WIDE)
    assert viewer.chain.wish == ((1600, 1600), ("h264",), USB_RATE)
    assert pc.places.at[PLAYER.handle] == WIDE and ("bring", PLAYER.handle) in pc.places.moves


async def test_the_whole_screen_may_come_in_the_better_codec(viewer: Viewer) -> None:
    await viewer.open(kind="screen")
    assert viewer.chain.source[:3] == (0, (0, 0, 1920, 1080), (0, 0, 1920, 1080))
    assert viewer.chain.wish is not None and viewer.chain.wish.codecs == ("hevc", "h264")


async def test_another_picture_waits_for_the_end_of_the_first(pc: Pc, viewer: Viewer) -> None:
    await viewer.open()
    viewer.phone.tell("view.open", rid=9, kind="window", id=PLAYER.id, w=1080, h=1600,
                      density=400, mobile=False, codecs=["h264"])
    assert await viewer.phone.hears("view.closed") == {
        "t": "view.closed", "view": 1, "code": "view_replaced"}
    assert (await viewer.phone.hears("result"))["data"] == {"view": 2}
    assert viewer.chains.encoders == 1, "FakeChain.open has seen to it that there were never two"
    assert pc.places.at[NOTES.handle] == PLACE


async def test_what_cannot_be_opened_is_said_once(pc: Pc, viewer: Viewer) -> None:
    viewer.chains.refusal = "no_encoder"
    assert (await viewer.open())["code"] == "no_encoder"
    await pc.until(lambda: pc.places.at[NOTES.handle] == PLACE)
    viewer.chains.refusal = None
    pc.shell.windows = []
    assert (await viewer.open())["code"] == "window_gone"


# --- while it runs -------------------------------------------------------------------------------

async def test_the_phone_is_turned(pc: Pc, viewer: Viewer) -> None:
    number = (await viewer.open())["data"]["view"]
    video = await viewer.watch(number)
    await shown(video)
    viewer.phone.tell("view.resize", view=number, w=LYING[0], h=LYING[1])
    config = await video.hears("video")
    assert config["kind"] == protocol.VIDEO_CONFIG
    assert struct.unpack_from(">IBxHH", config["body"]) == (number, 1, 741, 500)
    assert (await shown(video))[1:4] == (2, True, (100, 100, 841, 600))
    assert len(viewer.chains.opened) == 2 and viewer.chains.encoders == 1


async def test_a_window_with_its_own_size_does_not_care_how_the_phone_is_held(
    pc: Pc, viewer: Viewer,
) -> None:
    number = (await viewer.open(id=PLAYER.id))["data"]["view"]
    viewer.phone.tell("view.resize", view=number, w=LYING[0], h=LYING[1])
    viewer.phone.tell("ping", n=1)
    await viewer.phone.hears("pong")
    assert len(viewer.chains.opened) == 1


async def test_the_phones_shape_can_be_switched_off_and_on(pc: Pc, viewer: Viewer) -> None:
    number = (await viewer.open())["data"]["view"]
    viewer.phone.tell("view.set", view=number, mobile=False, input="mouse")
    chain = await viewer.next_chain(2)
    assert chain.source is not None and chain.source.rect == PLACE
    viewer.phone.tell("view.set", view=number, mobile=True, input="touch")
    chain = await viewer.next_chain(3)
    assert chain.source is not None and chain.source.rect == (100, 100, 600, 841)


async def test_a_menu_is_shown_from_the_screen(pc: Pc, viewer: Viewer) -> None:
    await viewer.open()
    pc.shell.has_popup = True
    chain = await viewer.next_chain(2)
    assert chain.source[:3] == (0, (0, 0, 1920, 1080), (100, 100, 600, 841))
    pc.shell.has_popup = False
    chain = await viewer.next_chain(3)
    assert chain.source is not None and chain.source.window == NOTES.handle


async def test_somebody_at_the_pc_gives_the_window_another_size(pc: Pc, viewer: Viewer) -> None:
    number = (await viewer.open())["data"]["view"]
    pc.places.at[NOTES.handle] = (50, 50, 1250, 850)
    chain = await viewer.next_chain(2)
    assert chain.source is not None and chain.source.rect == (50, 50, 1250, 850)
    viewer.phone.tell("view.close", view=number)
    await pc.until(lambda: viewer.chains.encoders == 0)
    assert pc.places.at[NOTES.handle] == (50, 50, 1250, 850)


async def test_a_picture_of_a_place_goes_after_the_window(pc: Pc, viewer: Viewer) -> None:
    viewer.chains.is_place = True
    await viewer.open()
    await viewer.next_chain(1)                 # the answer comes before the picture stands
    left, top, right, bottom = pc.places.at[NOTES.handle]
    moved = pc.places.at[NOTES.handle] = (left + 30, top + 20, right + 30, bottom + 20)
    chain = await viewer.next_chain(2)
    assert chain.source is not None and chain.source.rect == moved


async def test_a_window_that_moves_is_shown_anew_once(
    pc: Pc, viewer: Viewer, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A look at the window that began before the new picture says nothing about it."""
    quick = pc.shell.glance

    def slow(window: Any) -> Any:
        time.sleep(0.004)
        return quick(window)

    monkeypatch.setattr(pc.shell, "glance", slow)
    viewer.chains.is_place = True
    await viewer.open()
    for count in range(1, 9):
        await pc.until(lambda count=count: len(viewer.chains.opened) >= count)
        await asyncio.sleep(0.12)
        assert len(viewer.chains.opened) == count
        left, top, right, bottom = pc.places.at[NOTES.handle]
        pc.places.at[NOTES.handle] = (left + 5, top + 5, right + 5, bottom + 5)


async def test_a_window_behind_another_one_keeps_its_last_picture(pc: Pc, viewer: Viewer) -> None:
    """A place on the screen would show the other window, and a finger would reach that one."""
    viewer.chains.is_place = True
    video = await viewer.watch((await viewer.open())["data"]["view"])
    assert (await shown(video))[2] is True
    pc.shell.is_behind = True
    assert await viewer.phone.hears("view.behind") == {"t": "view.behind", "view": 1, "on": True}
    said = len(viewer.chain.said)
    viewer.chain.gives(data=b"the other window")
    await pc.until(lambda: len(viewer.chain.said) > said)          # taken from the encoder, and not sent
    pc.shell.is_behind = False
    assert (await viewer.phone.hears("view.behind"))["on"] is False
    _, _, is_key, _, data = await shown(video)
    assert is_key and data == b"picture", "the frames that were left out are missing to every other one"


async def test_what_lies_behind_a_dragged_window_is_not_shown(pc: Pc, viewer: Viewer, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(live, "SETTLED", 10_000)                   # still in the hand
    viewer.chains.is_place = True
    video = await viewer.watch((await viewer.open())["data"]["view"])
    await shown(video)
    home = pc.places.at[NOTES.handle]
    pc.places.at[NOTES.handle] = (home[0] + 40, home[1], home[2] + 40, home[3])
    said = len(viewer.chain.said)
    viewer.chain.gives(data=b"wallpaper")
    await pc.until(lambda: len(viewer.chain.said) > said)
    pc.places.at[NOTES.handle] = home
    _, _, is_key, rect, data = await shown(video)
    assert is_key and rect == home and data == b"picture"


async def test_a_capture_of_the_window_itself_does_not_care_what_is_over_it(pc: Pc, viewer: Viewer) -> None:
    video = await viewer.watch((await viewer.open())["data"]["view"])
    await shown(video)
    pc.shell.is_behind = True
    await asyncio.sleep(0.05)
    viewer.chain.gives(data=b"next")
    assert (await shown(video))[4] == b"next"


async def test_the_first_click_brings_a_window_that_is_behind_to_the_front(pc: Pc, viewer: Viewer) -> None:
    viewer.chains.is_place = True
    await viewer.open()
    pc.shell.is_behind = True
    await viewer.phone.hears("view.behind")
    brought = pc.places.moves.count(("bring", NOTES.handle))
    for down in (True, False):
        viewer.phone.tell("press", b="left", down=down, g=1, s=1, x=0, y=0)
    await pc.until(lambda: pc.places.moves.count(("bring", NOTES.handle)) == brought + 1)
    viewer.phone.tell("ping", n=1)
    await viewer.phone.hears("pong")
    assert not [one for one in pc.win.events if one[0] == "left"], "it would have reached the other window"


@pytest.mark.parametrize(("then", "code"), [(None, "window_gone"), (DOWN, "window_minimized")])
async def test_the_window_goes(pc: Pc, viewer: Viewer, then: Any, code: str) -> None:
    await viewer.open()
    pc.places.at.pop(NOTES.handle)
    if then is not None:
        pc.places.at[NOTES.handle] = then
    assert (await viewer.phone.hears("view.closed"))["code"] == code
    await pc.until(lambda: viewer.chains.encoders == 0)
    await pc.until(lambda: pc.remote.mobile._before is None)


async def test_the_lock_screen_only_interrupts(pc: Pc, viewer: Viewer) -> None:
    number = (await viewer.open())["data"]["view"]
    video = await viewer.watch(number)
    await shown(video)
    pc.win.is_open = False
    viewer.chain.ends("view_failed")
    await pc.until(lambda: viewer.chains.encoders == 0)
    assert len(viewer.chains.opened) == 1
    pc.win.is_open = True
    assert (await shown(video))[2] is True


async def test_a_new_channel_begins_with_a_key_frame(pc: Pc, viewer: Viewer) -> None:
    number = (await viewer.open())["data"]["view"]
    first = await viewer.watch(number)
    await shown(first)
    first.writer.close()
    view = pc.remote.live.view(viewer.phone.phone, number)
    assert view is not None
    await pc.until(lambda: view._video is None)
    second = await viewer.watch(number)
    assert (await second.hears("video"))["kind"] == protocol.VIDEO_CONFIG
    assert (await shown(second))[2] is True


async def test_nobody_fetches_the_picture(viewer: Viewer) -> None:
    await viewer.open()
    assert (await viewer.phone.hears("view.closed"))["code"] == "lost"


async def test_the_decoder_asks_for_a_key_frame(pc: Pc, viewer: Viewer) -> None:
    number = (await viewer.open())["data"]["view"]
    video = await viewer.watch(number)
    await shown(video)
    viewer.phone.tell("view.key", view=number + 1)
    viewer.phone.tell("view.key", view=number)
    assert (await shown(video))[2] is True
    assert viewer.chain.said.count("key") == 1


# --- the phone goes ------------------------------------------------------------------------------

async def test_a_broken_line_stops_the_encoder_and_keeps_the_shape(
    pc: Pc, viewer: Viewer, monkeypatch: pytest.MonkeyPatch,
) -> None:
    await viewer.open()
    viewer.phone.writer.close()
    await pc.until(lambda: viewer.chains.encoders == 0)
    assert pc.places.at[NOTES.handle] == (100, 100, 600, 841)

    again = pc.phone(pc.store.all()[0])
    await again.connect()
    again.tell("win.list", thumbs=False, w=300)
    await again.hears("windows")
    monkeypatch.setattr(live, "KEEP_SHAPE_S", 0.01)
    assert (await Viewer(pc, again).open())["ok"] is True
    again.writer.close()
    await pc.until(lambda: pc.places.at[NOTES.handle] == PLACE)


async def test_without_the_permission_it_ends(pc: Pc, viewer: Viewer) -> None:
    await viewer.open()
    await pc.remote.set_control(pc.store.all()[0], False)
    assert (await viewer.phone.hears("view.closed"))["code"] == "permission_off"
    assert viewer.chains.encoders == 0


async def test_a_process_waits_only_while_somebody_looks_at_windows(
    pc: Pc, viewer: Viewer,
) -> None:
    assert viewer.chains.all == []
    viewer.phone.tell("surface", name="pc")
    await pc.until(lambda: len(viewer.chains.all) == 1)
    viewer.phone.tell("surface", name="pad")
    await pc.until(lambda: pc.remote.live._spare is None)
    viewer.phone.tell("ping", n=1)
    await viewer.phone.hears("pong")
    assert viewer.chains.opened == []


async def test_the_end_of_the_process_leaves_nothing_behind(pc: Pc, viewer: Viewer) -> None:
    await viewer.open()
    async with asyncio.timeout(5):
        await pc.remote.stop()
    assert viewer.chains.encoders == 0 and pc.places.at[NOTES.handle] == PLACE


# --- the strip beside it -------------------------------------------------------------------------

@pytest.mark.parametrize(("act", "keys"), [
    ("next", [0x22]), ("prev", [0x21]), ("tab_next", [CTRL, 0x09]),
    ("tab_prev", [CTRL, SHIFT, 0x09]), ("tab_new", [CTRL, ord("T")]),
    ("tab_close", [CTRL, ord("W")]),
])
async def test_a_button_is_a_key_for_the_window_that_is_seen(
    pc: Pc, viewer: Viewer, act: str, keys: list[int],
) -> None:
    await viewer.open()
    pc.places.moves.clear()
    pc.win.events.clear()
    viewer.phone.tell("strip", act=act)
    await pc.until(lambda: any(event[0] == "key" for event in pc.win.events))
    assert ("bring", NOTES.handle) in pc.places.moves and pc.win.events[0] == ("lend",)
    assert [vk for name, vk, down in pc.win.events[1:] if name == "key" and down] == keys


async def test_without_a_window_to_look_at_a_button_does_nothing(pc: Pc, viewer: Viewer) -> None:
    viewer.phone.tell("strip", act="tab_close")
    await viewer.open(kind="screen")
    pc.win.events.clear()
    viewer.phone.tell("strip", act="tab_close")
    await viewer.open()                        # a program of the PC knows no "back"
    viewer.phone.tell("strip", act="back")
    viewer.phone.tell("ping", n=1)
    await viewer.phone.hears("pong")
    assert not any(event[0] == "key" for event in pc.win.events)


# --- how much is sent ----------------------------------------------------------------------------

def test_the_pace_follows_the_line() -> None:
    pace = Pace(16_000_000)
    assert pace.sent(0.01, 10.0) is None
    assert pace.sent(0.2, 10.1) == 12_000_000
    assert pace.sent(0.2, 10.2) is None, "the frames that were on their way are late as well"
    assert pace.sent(0.2, 10.4) == 9_000_000
    assert pace.sent(0.01, 12.0) is None
    assert pace.sent(0.01, 15.5) == 12_500_000
    now = 15.5
    while pace.rate < 16_000_000:
        now += 5.1
        pace.sent(0.01, now)
    assert now < 60
    for step in range(1, 40):
        pace.sent(1.0, now + step)
    assert pace.rate == live.LEAST_RATE


# --- the pointer ---------------------------------------------------------------------------------

@pytest.mark.parametrize(("x", "y", "place"), [
    (100, 100, (66, 44, 0, True)), (350, 471, (32833, 32855, 0, True)), (99, 100, (0, 0, 0, False)),
    (600, 100, (0, 0, 0, False)),
])
def test_its_place_is_a_share_of_the_picture(x: int, y: int, place: tuple[Any, ...]) -> None:
    now = on_picture(PointerNow(x, y, 0, True), (100, 100, 600, 841))
    assert now == pytest.approx(place, abs=1)


async def test_the_pointer_is_told_when_it_changes(pc: Pc, viewer: Viewer) -> None:
    await viewer.open()
    video = await viewer.watch(1)
    await shown(video)
    pc.desk.pointer_now = PointerNow(350, 470, 2, True)
    seq, x, y, shape, is_shown = (await viewer.phone.hears("cursor"))["body"]
    assert (seq, shape, is_shown) == (1, 2, 1)
    assert abs(x - 32_768) < 200 and abs(y - 32_768) < 200
    pc.desk.pointer_now = PointerNow(350, 470, OTHER, False)
    assert (await viewer.phone.hears("cursor"))["body"][3:] == (OTHER, 0)


async def test_only_a_tap_on_the_picture_can_mean_a_text_box(pc: Pc, viewer: Viewer) -> None:
    number = (await viewer.open(input="touch"))["data"]["view"]
    video = await viewer.watch(number)
    frame = (await shown(video))[1]
    middle = 32_768
    for way in (((0, middle), (2, middle)), ((0, middle), (1, middle + 9_000), (1, middle), (2, middle))):
        for phase, y in way:
            viewer.phone.touch(number, frame, (1, phase, middle, y))
        await asyncio.sleep(2 * SETTLE_S)
    left, top, right, bottom = pc.places.at[NOTES.handle]
    assert pc.desk.clicked_at == [((left + right) // 2, (top + bottom) // 2)]


# --- a slide show --------------------------------------------------------------------------------

EDITOR = Window(0x3C, 3, "Talk.pptx - Protected View - PowerPoint", "PowerPoint", "powerpnt.exe", False, False, True)
SLIDES = Window(0x4D, 4, "PowerPoint Slide Show - Talk.pptx", "PowerPoint", "powerpnt.exe", False, False, False)
WHOLE = (0, 0, 1920, 1080)


@pytest.fixture
async def talk(pc: Pc, viewer: Viewer, monkeypatch: pytest.MonkeyPatch) -> Viewer:
    monkeypatch.setattr(live, "SLIDES_S", 0.005)
    pc.shell.windows = [EDITOR]
    pc.places.at = {EDITOR.handle: PLACE, SLIDES.handle: WHOLE}
    viewer.phone.tell("win.list", thumbs=False, w=300)
    await viewer.phone.hears("windows")
    return viewer


@pytest.mark.parametrize("mobile", [False, True])
async def test_the_picture_and_the_buttons_go_to_the_slide_show_and_back(pc: Pc, talk: Viewer, mobile: bool) -> None:
    await talk.open(id=EDITOR.id, mobile=mobile)
    assert talk.chain.source is not None and talk.chain.source.window == EDITOR.handle
    pc.shell.slides = SLIDES
    shows = await talk.next_chain(2)
    assert shows.source is not None and shows.source[0] == SLIDES.handle and shows.source[2] == WHOLE
    pc.places.moves.clear()
    pc.win.events.clear()
    talk.phone.tell("strip", act="next")
    await pc.until(lambda: any(event[0] == "key" for event in pc.win.events))
    assert ("bring", SLIDES.handle) in pc.places.moves
    assert ("bring", EDITOR.handle) not in pc.places.moves, "the audience would see the window where the slides are made"
    pc.shell.slides = None
    again = await talk.next_chain(3)
    assert again.source is not None and again.source.window == EDITOR.handle


async def test_a_slide_show_that_runs_already_is_not_covered(pc: Pc, talk: Viewer) -> None:
    pc.shell.slides = SLIDES
    await talk.open(id=EDITOR.id)
    assert talk.chain.source is not None and talk.chain.source.window == SLIDES.handle
    assert ("bring", EDITOR.handle) not in pc.places.moves


async def test_a_picture_that_never_comes_is_said_and_not_tried_for_ever(
    pc: Pc, viewer: Viewer, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """However long the first try took: the phone would only say that the PC did not answer."""
    monkeypatch.setattr(live, "TOO_SOON_S", 0.02)

    async def silent(chain: FakeChain, source: Any, wish: Any, family: str = "") -> Any:
        chain.source = source
        await asyncio.sleep(0.05)
        raise protocol.Problem("view_failed")

    monkeypatch.setattr(FakeChain, "open", silent)
    assert (await viewer.open())["code"] == "view_failed"
    await asyncio.sleep(0.1)
    assert len(viewer.chains.opened) == 1


def test_the_phone_is_answered_before_it_gives_up() -> None:
    reply_s = 5.0                              # Wire.REPLY_MS
    assert capture.FIRST_FRAME_S + 1.0 < reply_s
