"""What a phone is told about the PC (desk.py, the state in session.py), the icon beside the clock,
and OpenDeX's backend as this process sees it."""
from __future__ import annotations

import hashlib
import hmac
import json
import sys
from pathlib import Path
from typing import Any

import httpx
import pytest
from remote_fakes import Pc, PhoneEnd

from opendex_remote import backend_client, local_api, protocol, session
from opendex_remote.backend_client import Backend, start_opendex
from opendex_remote.protocol import Problem
from opendex_remote.tray import Item, Shown, Texts, menu, tip

ONE, TWO = "0" * 15 + "1", "0" * 15 + "2"


@pytest.fixture
async def phone(pc: Pc) -> PhoneEnd:
    end = pc.phone(await pc.pair(ONE))
    await end.connect()
    return end


# --- the state ---

async def test_the_state_follows_the_desktop(pc: Pc, phone: PhoneEnd) -> None:
    pc.desk.higher = True
    assert (await phone.hears("state"))["front"] == "admin"
    pc.desk.higher, pc.desk.over = False, True
    state = await phone.hears("state")
    assert state["front"] == "normal" and state["own_window"]
    pc.desk.natural = False
    assert not (await phone.hears("state"))["scroll_natural"]


async def test_a_question_of_windows_is_not_the_lock_screen(pc: Pc, phone: PhoneEnd) -> None:
    pc.desk.locked_by, pc.desk.higher = "secure", True
    pc.win.is_open = False
    state = await phone.hears("state")
    assert (state["lock"], state["front"]) == ("secure", "normal")
    phone.motion(0, 1, 0, 1_000, 0)
    phone.tell("press", b="left", down=True, g=1, s=1, x=1_000, y=0)
    phone.tell("ping", n=1)
    await phone.hears("pong")
    assert pc.win.events == []


async def test_a_drag_survives_a_window_that_passes_below(pc: Pc, phone: PhoneEnd) -> None:
    phone.tell("press", b="left", down=True, g=1, s=0, x=0, y=0)
    await pc.until(lambda: len(pc.win.events) == 1)
    pc.desk.over = True
    await phone.hears("state")
    phone.tell("ping", n=1)
    await phone.hears("pong")
    assert pc.win.events == [("left", True, None)]


# --- requests ---

async def test_a_request_is_answered_once(
    pc: Pc, phone: PhoneEnd, monkeypatch: pytest.MonkeyPatch,
) -> None:
    started = []
    monkeypatch.setattr(session, "start_opendex", lambda: started.append(1))
    phone.tell("opendex.start", rid=4)
    assert await phone.hears("result") == {"t": "result", "rid": 4, "ok": True}
    phone.tell("update.ask", rid=5)
    closed = {"t": "result", "rid": 5, "ok": False, "code": "opendex_off"}
    assert await phone.hears("result") == closed

    def broken() -> None:
        raise RuntimeError("no such thing")

    monkeypatch.setattr(session, "start_opendex", broken)
    phone.tell("opendex.start", rid=6)
    assert (await phone.hears("result"))["code"] == "timeout"
    known = pc.store.find(ONE)
    assert known is not None
    await pc.remote.set_control(known, False)
    await phone.hears("state")
    phone.tell("opendex.start", rid=7)
    assert (await phone.hears("result"))["code"] == "permission_off"
    assert started == [1]


async def test_an_app_that_is_too_old_may_ask_for_its_update(
    pc: Pc, monkeypatch: pytest.MonkeyPatch,
) -> None:
    asked: list[str] = []

    async def ask(phone: str) -> None:
        asked.append(phone)
        raise Problem("need_adb")

    monkeypatch.setattr(protocol, "PROTO_MIN", 2)
    monkeypatch.setattr(pc.remote.backend, "ask_update", ask)
    old = pc.phone(await pc.pair(ONE))
    refused = await old.connect()
    assert refused is not None and refused["code"] == "proto_app_old"
    old.tell("update.ask", rid=1)
    assert await old.hear() == {"t": "result", "rid": 1, "ok": False, "code": "need_adb"}
    assert await old.is_dropped()
    assert asked == [ONE]


# --- sleep and the icon ---

async def test_the_icon_shows_who_is_connected(pc: Pc) -> None:
    paired = await pc.pair(ONE)
    assert pc.tray.shown == []
    phone = pc.phone(paired)
    await phone.connect()
    assert pc.tray.shown == [Shown(ONE, "phone", True)]
    await pc.remote.choose("forbid", ONE)
    assert pc.tray.shown == [Shown(ONE, "phone", False)]
    await pc.remote.choose("cut", ONE)
    assert (await phone.hears("bye"))["reason"] == "cut"
    phone.writer.close()
    await pc.until(lambda: pc.tray.shown == [])
    await pc.remote.choose("cut", ONE)
    await pc.remote.choose("open", "")


async def test_a_pc_that_falls_asleep_says_so(pc: Pc, phone: PhoneEnd) -> None:
    await pc.remote.fall_asleep()
    assert await phone.hears("bye") == {"t": "bye", "reason": "sleep"}
    pc.remote.wake_up()


def test_the_menu_names_the_phones_only_when_it_has_to(tmp_path: Path) -> None:
    texts = Texts(tmp_path / "missing.json")
    one, two = Shown(ONE, "Mavi", True), Shown(TWO, "Kara", False)
    assert menu([one], texts) == [
        Item("Disconnect", "cut", ONE), Item("Don't allow this phone", "forbid", ONE),
        Item("Open OpenDeX", "open"),
    ]
    assert menu([one, two], texts) == [
        Item("Mavi"), Item("Disconnect", "cut", ONE),
        Item("Don't allow this phone", "forbid", ONE),
        Item("Kara"), Item("Disconnect", "cut", TWO), Item("Open OpenDeX", "open"),
    ]
    assert tip([one, two], texts) == "Phone connected: Mavi, Kara"
    assert len(tip([Shown(ONE, "x" * 200, True)], texts)) == 127


def test_the_words_are_the_interfaces(tmp_path: Path) -> None:
    path = tmp_path / "shell-texts.json"
    texts = Texts(path)
    assert texts["remote_cut"] == "Disconnect"
    path.write_text(json.dumps({"remote_cut": "Bağlantıyı kes", "quit": "Çık"}), "utf-8")
    assert texts["remote_cut"] == "Bağlantıyı kes"
    assert texts["remote_open"] == "Open OpenDeX", "OpenDeX is older than this process"
    path.write_text("[", "utf-8")
    assert texts["remote_cut"] == "Disconnect"


# --- OpenDeX's backend ---

class Desktop:
    """The backend's half of the two requests."""

    def __init__(self, token: str) -> None:
        self.token = token
        self.asked: list[Any] = []
        self.answer = httpx.Response(200, json={})

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/auth/challenge":
            text = "opendex-backend:" + request.url.params["nonce"]
            proof = hmac.new(self.token.encode(), text.encode(), hashlib.sha256).hexdigest()
            return httpx.Response(200, json={"proof": proof})
        if request.headers["authorization"] != f"Bearer {self.token}":
            return httpx.Response(401, json={"detail": "…"})
        self.asked.append((request.url.path, json.loads(request.content)))
        return self.answer


@pytest.fixture
def desktop(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Desktop:
    monkeypatch.setattr(local_api, "TOKEN_FILE", tmp_path / "api-token")
    (tmp_path / "api-token").write_text("one")
    return Desktop("one")


async def test_the_update_is_passed_on(desktop: Desktop) -> None:
    backend = Backend(httpx.MockTransport(desktop))
    await backend.ask_update(ONE)
    assert backend.state == "running"
    assert desktop.asked == [("/api/v1/companion/update-asked", {"phone": ONE})]
    for body, code in (({"code": "need_adb"}, "need_adb"), ({"code": "no_device"}, "timeout")):
        desktop.answer = httpx.Response(409, json={"detail": "…", **body})
        with pytest.raises(Problem, match=code):
            await backend.ask_update(ONE)
    await backend.stop()


async def test_a_stranger_on_the_port_never_sees_the_token(desktop: Desktop) -> None:
    desktop.token = "another"
    backend = Backend(httpx.MockTransport(desktop))
    with pytest.raises(Problem, match="opendex_off"):
        await backend.ask_update(ONE)
    assert backend.state == "off" and desktop.asked == []
    await backend.stop()


async def test_a_new_token_is_read_once(desktop: Desktop, tmp_path: Path) -> None:
    backend = Backend(httpx.MockTransport(desktop))
    await backend.ask_update(ONE)
    desktop.token = "two"
    (tmp_path / "api-token").write_text("two")
    await backend.ask_update(ONE)
    assert len(desktop.asked) == 2
    await backend.stop()


async def test_the_phone_sees_opendex_come_and_go(
    pc: Pc, desktop: Desktop, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(backend_client, "WATCH_S", 0.01)
    open_now = True

    def answer(request: httpx.Request) -> httpx.Response:
        if not open_now:
            raise httpx.ConnectError("closed")
        return desktop(request)

    pc.remote.backend = Backend(httpx.MockTransport(answer))
    phone = pc.phone(await pc.pair(ONE))
    ready = await phone.connect()
    assert ready is not None
    if ready["state"]["opendex"] != "running":
        assert (await phone.hears("state"))["opendex"] == "running"
    open_now = False
    assert (await phone.hears("state"))["opendex"] == "off"
    phone.writer.close()
    await pc.until(lambda: pc.remote.backend._watching is None)


def test_a_copy_without_the_program_says_so(tmp_path: Path) -> None:
    with pytest.raises(Problem, match="opendex_off"):
        start_opendex(tmp_path / "opendex.exe")


# --- on a real Windows, by hand ---

@pytest.mark.windows
@pytest.mark.skipif(sys.platform != "win32", reason="asks Windows")
def test_a_real_desktop_answers() -> None:
    from opendex_remote.desk import Desk

    desk = Desk()
    assert desk._rights in (0x2000, 0x2100, 0x3000)
    assert desk.lock() == "secure", "nobody has locked this session"
    assert desk._program(desk._user32.GetForegroundWindow()).name.endswith(".exe")
    assert isinstance(desk.scrolls_naturally(), bool)
