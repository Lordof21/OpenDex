"""Apps that go between the PC and the phone (devret.py), and "take it along and lock"."""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from io import BytesIO
from typing import Any

import httpx
import pytest
from PIL import Image
from remote_fakes import Desktop, Pc, PhoneEnd, use_backend

from opendex_remote import backend_client, devret
from opendex_remote.backend_client import Backend
from opendex_remote.windows import Window

ONE, ANDROID = "1" * 16, "a1"


def window(number: int, package: str, **changes: Any) -> dict[str, Any]:
    return {
        "window_id": f"win-{number}", "package": package, "handoff_to_phone": False,
        "minimized": False, "focused": False, "z_index": number, **changes,
    }


def png(side: int) -> bytes:
    file = BytesIO()
    Image.new("RGBA", (side, side), "red").save(file, "PNG")
    return file.getvalue()


CHAT, MAPS, MAIL = "com.example.chat", "com.example.maps", "com.example.mail"
MUSIC = "com.example.music"


@pytest.fixture(autouse=True)
def quick(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(devret, "SETTLE_S", 0.01)
    monkeypatch.setattr(backend_client, "WATCH_S", 0.01)


@pytest.fixture
def opendex(pc: Pc, desktop: Desktop) -> Desktop:
    """OpenDeX is open and connected with the phone; the chat is in front."""
    desktop.routes = {
        "/devices/state": {"active_android_id": ANDROID},
        "/apps": [
            {"package": CHAT, "display_name": "Chat"}, {"package": MAPS, "display_name": "Maps"}],
        "/windows": [
            window(1, CHAT, focused=True), window(2, MAPS, minimized=True),
            window(3, MAIL, handoff_to_phone=True)],
        f"/apps/icon-v2/{CHAT}": png(400),
        "/media/status": {"active": False}, "/device/volumes": {"ok": False, "streams": []},
        "/audio/apps": {"mode": "off", "apps": []},
    }
    desktop.answer = httpx.Response(200, json={"ok": True})
    use_backend(pc.remote, Backend(httpx.MockTransport(desktop), desktop.events))
    return desktop


@pytest.fixture
async def phone(pc: Pc, opendex: Desktop) -> AsyncIterator[PhoneEnd]:
    """It looks at the tab. Only from here on does the PC listen to OpenDeX."""
    paired = await pc.pair(ONE)
    paired.android_id = ANDROID
    end = pc.phone(paired)
    await end.connect()
    await pc.until(lambda: pc.remote.devret._phone == ANDROID)
    end.tell("surface", name="devret")
    yield end
    end.writer.close()


async def ask(phone: PhoneEnd, name: str, /, **fields: Any) -> dict[str, Any]:
    phone.tell(name, rid=1, **fields)
    return await phone.hears("result")


async def looks(phone: PhoneEnd) -> dict[str, Any]:
    phone.tell("devret.list")
    return await phone.hears("devret")


def moves(desktop: Desktop) -> list[Any]:
    return [(path.rpartition("/")[2], body["window_id"]) for path, body in desktop.asked]


# --- the list ---

async def test_the_list_names_the_apps_and_where_they_are(phone: PhoneEnd) -> None:
    shown = await looks(phone)
    assert shown["phone"] == "this"
    assert [(one["id"], one["name"], one["where"], one["front"]) for one in shown["items"]] == [
        ("win-1", "Chat", "pc", True), ("win-2", "Maps", "pc", False),
        ("win-3", MAIL, "phone", False),
    ]


async def test_an_icon_comes_once_and_small(phone: PhoneEnd, opendex: Desktop) -> None:
    slot = (await looks(phone))["items"][0]["icon"]
    picture = await phone.hears("image")
    assert picture["slot"] == slot == f"icon:{CHAT}"
    with Image.open(BytesIO(picture["data"])) as icon:
        assert icon.size == (devret.ICON, devret.ICON)
    phone.tell("devret.list")
    assert (await phone.hears("devret"))["items"]
    assert "image" not in await phone.rest()


async def test_an_app_that_only_plays_has_its_icon_too(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    opendex.routes[f"/apps/icon-v2/{MUSIC}"] = png(400)
    await pc.until(lambda: pc.remote.devret.works_with(ANDROID))
    for playing in (True, False):
        pc.remote.sources.show({"volume": None, "video": None, "items": [{
            "id": f"phone:app:{MUSIC}", "side": "phone", "name": "Music", "level": None,
            "copy": False, "playing": playing, "video": None, "order": 1}]})
        await phone.hears("sources")
        if playing:
            assert (await phone.hears("image"))["slot"] == f"icon:{MUSIC}"
    assert "image" not in await phone.rest()


def test_a_long_package_still_has_a_picture() -> None:
    assert len(devret.slot_of("com." + "x" * 200)) <= devret.SLOT
    assert devret.slot_of("com." + "x" * 200) != devret.slot_of("com." + "x" * 201)


async def test_a_new_window_shows_by_itself_and_only_while_it_is_looked_at(
    phone: PhoneEnd, opendex: Desktop,
) -> None:
    await looks(phone)
    opendex.routes["/windows"] = [window(4, MAPS)]
    opendex.says("device_display_added", id="7")
    assert [one["id"] for one in (await phone.hears("devret"))["items"]] == ["win-4"]
    phone.tell("surface", name="pc")
    opendex.routes["/windows"] = []
    opendex.says("device_display_removed", id="7")
    await asyncio.sleep(0.05)
    phone.tell("ping", n=1)
    while (heard := await phone.hear()) and heard["t"] != "pong":
        assert heard["t"] != "devret"


async def test_another_phone_sees_nothing(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    opendex.says("devices_changed", active_android_id="b2")
    await pc.until(lambda: pc.remote.devret._phone == "b2")
    assert await looks(phone) == {"t": "devret", "phone": "other", "items": []}
    assert (await ask(phone, "go"))["code"] == "other_phone"
    opendex.says("device_lost", reason="user_disconnect")
    await pc.until(lambda: pc.remote.devret._phone == "")
    assert (await looks(phone))["phone"] == "none"


async def test_the_phones_own_screen_does_not_go_to_the_phone(
    opendex: Desktop, phone: PhoneEnd,
) -> None:
    opendex.routes["/windows"] = [window(9, "com.opendex.screen_mirror", focused=True), window(1, CHAT)]
    phone.tell("devret.list")
    told = await phone.hears("devret")
    assert [(app["package"], app["front"]) for app in told["items"]] == [(CHAT, True)]


async def test_without_the_permission_no_app_is_named(pc: Pc, phone: PhoneEnd) -> None:
    await pc.remote.set_control(pc.store.all()[0], False)
    await phone.state(control="off")
    phone.tell("devret.list")
    assert (await ask(phone, "go"))["code"] == "permission_off"


# --- moving ---

async def test_an_app_goes_there_and_back(phone: PhoneEnd, opendex: Desktop) -> None:
    assert (await ask(phone, "devret.move", id="win-1", to="phone"))["ok"]
    assert (await ask(phone, "devret.move", id="win-3", to="pc"))["ok"]
    assert moves(opendex) == [("handoff", "win-1"), ("reclaim", "win-3")]


async def test_the_app_in_front_is_taken_and_the_pc_locked(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    assert (await ask(phone, "go"))["ok"]
    assert moves(opendex) == [("handoff", "win-1")]
    assert pc.switch.done == ["lock"]


async def test_whoever_is_already_out_of_reach_has_a_locked_pc(
    pc: Pc, phone: PhoneEnd, opendex: Desktop, monkeypatch: pytest.MonkeyPatch,
) -> None:
    moving, there = asyncio.Event(), asyncio.Event()

    async def slow(*_where: Any) -> None:
        moving.set()
        await there.wait()

    monkeypatch.setattr(pc.remote.devret, "move", slow)
    phone.tell("go", rid=1)
    await moving.wait()
    phone.writer.close()
    await pc.until(lambda: not pc.remote._sessions)
    assert pc.switch.done == []
    there.set()
    await pc.until(lambda: pc.switch.done == ["lock"])


@pytest.mark.parametrize(("answer", "code"), [
    (httpx.Response(200, json={"ok": False}), "handoff_failed"),
    (httpx.Response(409, json={"detail": "plain words"}), "handoff_failed"),
    (httpx.Response(500, text="broken"), "handoff_failed"),
])
async def test_a_pc_whose_app_has_stayed_is_not_locked(
    pc: Pc, phone: PhoneEnd, opendex: Desktop, answer: httpx.Response, code: str,
) -> None:
    opendex.answer = answer
    assert (await ask(phone, "go"))["code"] == code
    assert pc.switch.done == []


async def test_a_locked_app_is_opened_on_the_phone_first(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    opendex.says("app_lock_pending", package=CHAT, window_id="win-1", display_id="7")
    assert (await phone.hears("devret"))["items"][0]["locked"]
    assert (await ask(phone, "go"))["code"] == "app_locked"
    assert (await ask(phone, "devret.move", id="win-1", to="phone"))["code"] == "app_locked"
    assert opendex.asked == [] and pc.switch.done == []
    opendex.says("app_lock_resolved", package=CHAT, window_id="win-1", display_id="7")
    assert not (await phone.hears("devret"))["items"][0]["locked"]
    assert (await ask(phone, "go"))["ok"]


async def test_nothing_moves_while_the_phone_is_being_connected_again(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    opendex.says("device_lost", reason="transport")
    await phone.state(opendex="reconnecting")
    assert (await ask(phone, "go"))["code"] == "phone_reconnecting"
    assert opendex.asked == [] and pc.switch.done == []
    opendex.says("device_reconnected", android_id=ANDROID)
    await phone.state(opendex="running")
    assert (await ask(phone, "go"))["ok"]


async def test_without_a_window_the_pc_stays_open(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    opendex.routes["/windows"] = [
        window(1, CHAT, minimized=True), window(2, MAPS, handoff_to_phone=True)]
    assert (await ask(phone, "go"))["code"] == "no_window"
    assert pc.switch.done == []


async def test_without_opendex_there_is_nothing_to_take(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    assert (await ask(phone, "go"))["code"] == "opendex_off"
    assert pc.switch.done == []


async def test_the_end_of_the_events_is_the_end_of_opendex(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    opendex.token = "two"                      # another program on its port now
    opendex.closes()
    await phone.state(opendex="off")
    assert pc.remote.devret._phone == ""


async def test_a_dark_phone_becomes_a_touchpad_again(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    phone.tell("surface", name="pad")
    await pc.until(lambda: opendex.asked != [])
    assert opendex.asked == [("/api/v1/device/display-power", {"on": True})]


async def test_androids_own_buttons_reach_the_app_that_is_seen(
    pc: Pc, phone: PhoneEnd, opendex: Desktop,
) -> None:
    chat = Window(0x1A, 1, "Chat", "OpenDeX", "opendex.exe", False, False, True)
    pc.shell.windows = [chat]
    pc.places.at = {chat.handle: (0, 0, 800, 600)}
    phone.tell("win.list", thumbs=False, w=300)
    listed = await phone.hears("windows")
    assert listed["items"][1]["context"] == "opendex"
    phone.tell("view.open", rid=1, kind="window", id=chat.id, w=1080, h=1600, density=400,
               mobile=False, codecs=["h264"])
    assert (await phone.hears("result"))["ok"]
    opendex.asked.clear()
    for act in ("back", "home", "recents"):
        phone.tell("strip", act=act)
    await pc.until(lambda: len(opendex.asked) == 3)
    assert {body["key"] for _, body in opendex.asked} == {"back", "android_home", "app_switch"}
    assert ("/api/v1/input/key", {
        "window_id": "win-1", "kind": "keycode", "key": "back"}) in opendex.asked


@pytest.mark.parametrize(("windows", "front"), [
    ([window(1, CHAT), window(5, MAPS)], "win-5"),
    ([window(1, CHAT, focused=True), window(5, MAPS)], "win-1"),
    ([window(1, CHAT), window(5, MAPS, minimized=True)], "win-1"),
])
def test_the_app_in_front(windows: list[dict[str, Any]], front: str) -> None:
    found = devret._front(windows)
    assert found is not None and found["window_id"] == front


# --- what works between OpenDeX and the phone ---

async def test_the_state_says_what_works_and_what_does_not(pc: Pc, phone: PhoneEnd, opendex: Desktop) -> None:
    told = pc.remote.devret

    def now() -> tuple[Any, ...]:
        about = told.about(ANDROID)
        return about["phone"], about["helper"], about["stuck"]

    here = {"active_android_id": ANDROID, "session": "ready", "helper": "ok", "stuck": 0, "devices": []}
    assert now() == ("ready", "ok", 0), "an OpenDeX that says nothing of it has nothing to complain about"
    told.heard("devices_changed", {**here, "helper": "down", "stuck": 2})
    assert now() == ("ready", "down", 2)
    told.heard("link_quality", {"weak": True})
    assert now()[0] == "weak"
    told.heard("device_lost", {"reason": "transport"})
    assert now()[0] == "lost"
    told.heard("device_reconnected", {"android_id": ANDROID})
    told.heard("devices_changed", here)
    assert now() == ("ready", "ok", 0)
    assert told.about("another")["phone"] == "other"
    told.heard("devices_changed", {**here, "active_android_id": None, "session": None, "devices": [{"state": "unauthorized"}]})
    assert now()[0] == "waiting_permission"
    told.heard("devices_changed", {**here, "session": "binding"})
    assert now()[0] == "connecting"
    told.left()
    pc.remote.backend._token = None
    assert told.about(ANDROID) == {}, "OpenDeX is closed: `opendex` says so"


async def test_the_phone_may_have_it_repaired(phone: PhoneEnd, opendex: Desktop) -> None:
    assert (await ask(phone, "opendex.repair"))["ok"]
    assert opendex.asked[-1][0].endswith("/device/repair")
