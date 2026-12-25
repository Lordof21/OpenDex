"""The list of the PC's windows (windows.py, window_list.py) and the window that takes the phone's
shape (mobile_view.py)."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from remote_fakes import Desktop, FakePlaces, Pc, PhoneEnd, use_backend

from opendex_remote import window_list
from opendex_remote.backend_client import Backend
from opendex_remote.mobile_view import DOWN, Around, MobileView, target
from opendex_remote.protocol import Problem
from opendex_remote.windows import Window, context_of, is_protected

PHONE = "a1"
CHAT = "com.example.chat"


def window(handle: int, title: str = "Notes", file: str = "notepad.exe", **more: Any) -> Window:
    fields = {"pid": handle + 1_000, "app": "Notepad", "is_minimized": False, "is_black": False,
              "is_resizable": True} | more
    return Window(handle=handle, title=title, file=file, **fields)


NOTES = window(0x1A)
FILM = window(0x2B, "Film - Netflix", "msedge.exe", app="Microsoft Edge", is_resizable=False)


# --- what a window is ----------------------------------------------------------------------------

@pytest.mark.parametrize(("file", "title", "context"), [
    ("powerpnt.exe", "Talk", "slides"), ("soffice.bin", "Talk - LibreOffice Impress", "slides"),
    ("soffice.bin", "Text - LibreOffice Writer", "other"), ("firefox.exe", "Page", "browser"),
    ("notepad.exe", "Chrome", "other"), ("opendex.exe", "Chat", "other"),
])
def test_the_program_says_which_buttons_help(file: str, title: str, context: str) -> None:
    assert context_of(window(1, title, file)) == context


@pytest.mark.parametrize(("one", "expected"), [
    (FILM, True), (window(1, "Netflix shares.txt"), False), (window(1, is_black=True), True),
])
def test_a_film_may_be_black(one: Window, expected: bool) -> None:
    assert is_protected(one) is expected


# --- the list ------------------------------------------------------------------------------------

async def pictures(phone: PhoneEnd, count: int) -> dict[str, bytes]:
    found = {}
    while len(found) < count:
        image = await phone.hears("image")
        found[image["slot"]] = image["data"]
    return found


async def test_the_list_comes_first_and_the_pictures_after_it(pc: Pc, phone: PhoneEnd) -> None:
    pc.shell.windows, pc.shell.black = [NOTES, FILM], {FILM.handle}
    phone.tell("win.list", thumbs=True, w=300)
    answer = await phone.hears("windows")
    assert answer["items"] == [
        {"id": "screen", "title": "", "app": "", "context": "other", "min": False,
         "protected": False, "resizable": False},
        {"id": "w1a", "title": "Notes", "app": "Notepad", "context": "other", "min": False,
         "protected": False, "resizable": True},
        {"id": "w2b", "title": "Film - Netflix", "app": "Microsoft Edge", "context": "browser",
         "min": False, "protected": True, "resizable": False},
    ]
    assert await pictures(phone, 4) == {
        "win:screen": b"still", "win:w1a": b"still", "icon:w1a": b"icon",
        "icon:w2b": b"icon"}
    assert ("still", None, 300) in pc.shell.asked


async def test_without_pictures_there_are_icons_and_each_only_once(
    pc: Pc, phone: PhoneEnd,
) -> None:
    pc.shell.windows = [NOTES]
    phone.tell("win.list", thumbs=False, w=300)
    assert await pictures(phone, 1) == {"icon:w1a": b"icon"}
    phone.tell("win.list", thumbs=False, w=300)
    await phone.hears("windows")
    assert "image" not in await phone.rest()
    assert not any(asked[0] == "still" for asked in pc.shell.asked)


async def test_an_open_list_follows_the_pc(
    pc: Pc, phone: PhoneEnd, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(window_list, "LOOK_S", 0.01)
    pc.shell.windows = [NOTES, FILM]
    phone.tell("surface", name="pc")
    phone.tell("win.list", thumbs=False, w=300)
    await phone.hears("windows")
    pc.shell.windows = [FILM, NOTES]                    # only another one in front
    looks = len(pc.shell.asked)
    await pc.until(lambda: len(pc.shell.asked) > looks + 2)
    pc.shell.windows = [NOTES]
    assert [item["id"] for item in (await phone.hears("windows"))["items"]] == ["screen", "w1a"]

    phone.tell("surface", name="pad")
    phone.tell("ping", n=1)
    await phone.hears("pong")
    pc.shell.asked.clear()
    phone.tell("ping", n=2)
    await phone.hears("pong")
    assert len(pc.shell.asked) <= 1, "nobody looks at the list any more"


async def test_a_window_is_closed_unless_it_is_another_one_by_now(pc: Pc, phone: PhoneEnd) -> None:
    pc.shell.windows = [NOTES]
    phone.tell("win.list", thumbs=False, w=300)
    await phone.hears("windows")
    phone.tell("win.close", rid=1, id="w1a")
    assert (await phone.hears("result"))["ok"] is True
    assert pc.shell.asked[-1] == ("close", 0x1A)
    pc.shell.windows = [NOTES._replace(pid=5)]          # Windows has given the number away again
    phone.tell("win.close", rid=2, id="w2b")
    assert (await phone.hears("result"))["code"] == "window_gone"
    pc.shell.windows = [NOTES._replace(pid=6)]
    phone.tell("win.close", rid=3, id="w1a")
    assert (await phone.hears("result"))["code"] == "window_gone"


async def test_an_app_in_an_opendex_window_can_go_to_the_phone(pc: Pc, desktop: Desktop) -> None:
    desktop.routes = {
        "/devices/state": {"active_android_id": PHONE},
        "/apps": [{"package": CHAT, "display_name": "Chat"}],
        "/windows": [{"window_id": "win-7", "package": CHAT, "handoff_to_phone": False,
                      "minimized": False, "focused": True, "z_index": 1}],
        "/media/status": {"active": False}, "/device/volumes": {"ok": False, "streams": []},
        "/audio/apps": {"mode": "off", "apps": []},
    }
    desktop.answer = httpx.Response(200, json={"ok": True})
    use_backend(pc.remote, Backend(httpx.MockTransport(desktop), desktop.events))
    paired = await pc.pair("1" * 16)
    paired.android_id = PHONE
    phone = pc.phone(paired)
    await phone.connect()
    await pc.until(lambda: pc.remote.devret.works_with(PHONE))
    pc.shell.windows = [window(1, "Chat", "opendex.exe"), window(2, "Files", "opendex.exe")]
    phone.tell("win.list", thumbs=False, w=300)
    items = (await phone.hears("windows"))["items"]
    assert [item["context"] for item in items] == ["other", "opendex", "other"]
    phone.tell("devret.move", rid=1, id="w1", to="phone")
    assert (await phone.hears("result"))["ok"] is True
    assert ("/api/v1/windows/handoff", {"window_id": "win-7"}) in desktop.asked


# --- the shape of the phone ----------------------------------------------------------------------

AROUND = Around((0, 0, 1920, 1032), 1.0)


@pytest.mark.parametrize(("area", "around", "size"), [
    ((1080, 2300), AROUND, (500, 1032)),                # as high as the monitor allows
    ((1080, 1600), AROUND, (500, 741)),
    ((2300, 1080), AROUND, (1065, 500)),
    ((1080, 1080), AROUND, (500, 500)),
    ((1080, 1600), Around((0, 0, 3840, 2112), 2.0), (1000, 1481)),
    ((2300, 1080), Around((0, 0, 800, 560), 1.0), (800, 500)),
])
def test_the_shape(area: tuple[int, int], around: Around, size: tuple[int, int]) -> None:
    left, top, right, bottom = target(area, (100, 0, 900, 700), around)
    assert (right - left, bottom - top) == size
    assert left == min(100, around.work[2] - size[0]) and top == 0


def test_a_window_does_not_leave_its_monitor() -> None:
    left, top, right, bottom = target((1080, 1600), (1800, 900, 2100, 1000), AROUND)
    assert (left, top, right, bottom) == (1420, 291, 1920, 1032)


@pytest.fixture
def places() -> FakePlaces:
    places = FakePlaces()
    places.at = {NOTES.handle: (100, 100, 900, 700), FILM.handle: (0, 0, 1000, 800)}
    return places


@pytest.fixture
def mobile(places: FakePlaces, tmp_path: Path) -> MobileView:
    return MobileView(places, tmp_path / "remote" / "view.json")


async def test_there_and_back(mobile: MobileView, places: FakePlaces, tmp_path: Path) -> None:
    file = tmp_path / "remote" / "view.json"
    assert await mobile.enter(NOTES, (1080, 1600)) == (100, 100, 600, 841)
    assert places.moves[0] == ("bring", NOTES.handle)
    assert file.is_file()
    assert await mobile.resize((1600, 1080)) == (100, 100, 841, 600)
    await mobile.leave()
    assert places.at[NOTES.handle] == (100, 100, 900, 700)
    assert not file.exists()
    await mobile.leave()
    assert places.moves.count(("back", NOTES.handle)) == 1


async def test_what_the_program_agrees_to_is_the_answer(
    mobile: MobileView, places: FakePlaces,
) -> None:
    places.least = (640, 480)
    assert await mobile.enter(NOTES, (1080, 1600)) == (100, 100, 740, 841)
    await mobile.leave()
    assert places.at[NOTES.handle] == (100, 100, 900, 700)


async def test_a_window_that_was_moved_at_the_pc_stays_there(
    mobile: MobileView, places: FakePlaces, tmp_path: Path,
) -> None:
    await mobile.enter(NOTES, (1080, 1600))
    places.at[NOTES.handle] = (300, 300, 800, 1_000)
    await mobile.leave()
    assert places.at[NOTES.handle] == (300, 300, 800, 1_000)
    assert not (tmp_path / "remote" / "view.json").exists()


async def test_a_window_that_was_minimized_stays_so(
    mobile: MobileView, places: FakePlaces,
) -> None:
    await mobile.enter(NOTES, (1080, 1600))
    places.at[NOTES.handle] = DOWN
    await mobile.leave()
    assert places.moves[-1] == ("back", NOTES.handle) and places.at[NOTES.handle] == DOWN


async def test_another_window_puts_the_first_one_back(
    mobile: MobileView, places: FakePlaces,
) -> None:
    await mobile.enter(NOTES, (1080, 1600))
    await mobile.enter(FILM, (1080, 1600))
    assert places.at[NOTES.handle] == (100, 100, 900, 700)


async def test_a_window_that_is_gone(mobile: MobileView, places: FakePlaces) -> None:
    await mobile.enter(NOTES, (1080, 1600))
    del places.at[NOTES.handle]
    with pytest.raises(Problem, match="window_gone"):
        await mobile.resize((1600, 1080))
    await mobile.leave()


async def test_the_next_process_puts_it_back(
    mobile: MobileView, places: FakePlaces, tmp_path: Path,
) -> None:
    file = tmp_path / "remote" / "view.json"
    await mobile.enter(NOTES, (1080, 1600))
    await MobileView(places, file).recover()
    assert places.at[NOTES.handle] == (100, 100, 900, 700)
    assert not file.exists()


@pytest.mark.parametrize("stored", ["{", "[]", json.dumps({"handle": 1})])
async def test_a_broken_record_is_thrown_away(
    mobile: MobileView, places: FakePlaces, tmp_path: Path, stored: str,
) -> None:
    file = tmp_path / "remote" / "view.json"
    file.parent.mkdir()
    file.write_text(stored)
    await mobile.recover()
    assert not file.exists() and places.moves == []
