"""What OpenDeX's backend asks of the remote control process, and what a connected phone feels of
it."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest
from remote_fakes import Pc, PhoneEnd

from opendex_remote import local_api, protocol, store
from opendex_remote.protocol import Problem
from opendex_remote.session import Session

ONE = "0" * 15 + "1"
TOKEN = "an-api-token-of-this-user"


class Backend:
    """The backend's end of the channel `host`."""

    def __init__(self, end: PhoneEnd) -> None:
        self.end = end
        self._rid = 0

    async def ask(self, name: str, /, **fields: Any) -> dict[str, Any]:
        self._rid += 1
        self.end.tell(name, rid=self._rid, **fields)
        result = await self.end.hears("result")
        assert result["rid"] == self._rid
        return result

    async def data(self, name: str, /, **fields: Any) -> Any:
        result = await self.ask(name, **fields)
        assert result["ok"], result
        return result.get("data")

    async def pair(self, phone: str = ONE, android: str = "a1", control: bool = True) -> str:
        begun = await self.data("pair.begin", android_id=android, name="Phone")
        await self.data("pair.finish", android_id=android, phone=phone, endpoint="", model="M",
                        control=control)
        return str(begun["link_key"])


@pytest.fixture
async def backend(pc: Pc, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Backend:
    monkeypatch.setattr(local_api, "TOKEN_FILE", tmp_path / "api-token")
    (tmp_path / "api-token").write_text(TOKEN + "\n")
    end = PhoneEnd(pc.port, protocol.HOST, TOKEN.encode())
    assert await end.connect(ch="host") == {"t": "ready"}
    assert end.trusts
    return Backend(end)


# --- who gets in ---

async def test_a_phones_key_does_not_open_the_backends_channel(pc: Pc, backend: Backend) -> None:
    key = bytes.fromhex(await backend.pair())
    assert await PhoneEnd(pc.port, protocol.HOST, key).connect(ch="host") is None
    refused = {"t": "refused", "code": "unknown_phone"}
    assert await PhoneEnd(pc.port, ONE, key).connect(ch="host") == refused
    assert await PhoneEnd(pc.port, protocol.HOST, TOKEN.encode()).connect() == refused


async def test_without_a_token_there_is_no_such_channel(
    pc: Pc, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(local_api, "TOKEN_FILE", tmp_path / "missing")
    answer = await PhoneEnd(pc.port, protocol.HOST, b"").connect(ch="host")
    assert answer == {"t": "refused", "code": "unknown_phone"}
    (tmp_path / "missing").write_text(" \n")
    answer = await PhoneEnd(pc.port, protocol.HOST, b"").connect(ch="host")
    assert answer == {"t": "refused", "code": "unknown_phone"}, "an empty key is no key"


async def test_the_backend_cannot_move_the_mouse(pc: Pc, backend: Backend) -> None:
    result = await backend.ask("press", b="left", down=True, g=1, s=0, x=0, y=0)
    assert result["code"] == "bad_message"
    backend.end.motion(0, 1, 0, 1_000, 0)
    assert await backend.end.is_dropped()
    assert pc.win.events == []


# --- pairing ---

async def test_pairing_opens_the_line(pc: Pc, backend: Backend) -> None:
    key = await backend.pair(control=False)
    ready = await PhoneEnd(pc.port, ONE, bytes.fromhex(key)).connect()
    assert ready is not None and ready["state"]["control"] == "off"
    status = await backend.data("status")
    assert key not in json.dumps(status)
    (phone,) = status["phones"]
    assert phone == {
        "phone": ONE, "android_id": "a1", "name": "Phone", "model": "M", "control": False,
        "connected": True, "line": "usb", "app": 1, "proto": 1, "moved": False,
        "tunnel": None, "tunnel_here": False,
    }


async def test_a_pairing_is_finished_once_and_in_time(
    backend: Backend, monkeypatch: pytest.MonkeyPatch,
) -> None:
    finish: dict[str, Any] = {
        "android_id": "a1", "phone": ONE, "endpoint": "", "model": "", "control": True,
    }
    assert (await backend.ask("pair.finish", **finish))["code"] == "pair_closed"
    await backend.pair()
    assert (await backend.ask("pair.finish", **finish))["code"] == "pair_closed"
    monkeypatch.setattr(protocol, "PAIRING_S", -1)
    await backend.data("pair.begin", android_id="a1", name="")
    assert (await backend.ask("pair.finish", **finish))["code"] == "pair_closed"
    assert (await backend.ask("pair.finish", phone="7"))["code"] == "bad_message"


async def test_a_reinstalled_app_takes_the_place_of_the_old_one(pc: Pc, backend: Backend) -> None:
    old = PhoneEnd(pc.port, ONE, bytes.fromhex(await backend.pair()))
    await old.connect()
    await backend.pair(phone="0" * 15 + "2")
    assert (await old.hears("bye"))["reason"] == "cut"
    status = await backend.data("status")
    assert [phone["phone"][-1] for phone in status["phones"]] == ["2"]


async def test_a_pairing_that_cannot_be_written_does_not_count(
    backend: Backend, monkeypatch: pytest.MonkeyPatch,
) -> None:
    def full(_path: Path, _text: str) -> None:
        raise OSError(28, "no space")

    monkeypatch.setattr(store, "write_private", full)
    await backend.data("pair.begin", android_id="a1", name="")
    result = await backend.ask("pair.finish", android_id="a1", phone=ONE, endpoint="", model="",
                               control=True)
    assert result["code"] == "write_failed"
    assert (await backend.data("status"))["phones"] == []


# --- a file from the phone ---

async def test_the_backend_asks_the_phone_for_a_file(pc: Pc, backend: Backend) -> None:
    wish: dict[str, Any] = {"android_id": "a1", "accept": "image", "multiple": False}
    assert (await backend.ask("pick", **wish))["code"] == "unknown_phone"
    key = bytes.fromhex(await backend.pair())
    asked = await backend.data("pick", **wish)
    assert asked["told"] is False and asked["pc"] == pc.store.pc
    phone = PhoneEnd(pc.port, ONE, key)
    await phone.connect()
    asked = await backend.data("pick", **wish)
    assert asked["told"] is True
    heard = await phone.hears("pick")
    assert heard == {"t": "pick", "pick": asked["pick"], "accept": "image", "multiple": False}
    phone.tell("pick.done", pick=asked["pick"], files=[])
    result = await backend.end.hears("pick.result")
    assert result == {"t": "pick.result", "pick": asked["pick"], "paths": []}


# --- what a phone may do ---

DOCS = Path(__file__).resolve().parents[3] / "docs"
EXAMPLES = json.loads((DOCS / "phone_app_vectors.json").read_text(encoding="utf-8"))
# One correct example of every message that a connected phone may send.
SAID = {
    example["json"]["t"]: example["json"]
    for example in EXAMPLES["vectors"]
    if example["dir"] == "up" and example["channel"] == "control" and "error" not in example
    and not example.get("greeting") and "json" in example and example["json"]["t"] != "bye"
}
# Written down here a second time, by hand: a new message has to be put into one of the three.
ALWAYS = {"ping", "surface", "file.cancel", "pick.done", "prefs", "view.close", "view.key"}
WITH_PERMISSION = {
    "volume", "seek", "media", "power", "devret.list", "devret.move", "go", "file.offer",
    "opendex.start", "opendex.repair", "update.ask", "view.resize", "view.set",
}
ON_AN_OPEN_PC = {
    "press", "end", "swipe", "switcher", "launcher", "key", "text", "arrows", "win.list",
    "win.close", "view.open", "file.show", "strip",
}


async def everything(pc: Pc, phone: PhoneEnd) -> dict[str, str]:
    """Sends all of it. Returns the names of what was refused, each with the reason."""
    asked, refused, is_through = {}, {}, False
    for number, (name, message) in enumerate(SAID.items()):
        fields = {key: value for key, value in message.items() if key != "t"}
        if "rid" in fields:
            fields["rid"] = number
            asked[number] = name
        phone.tell(name, **fields)
    phone.motion(0, 1, 0, 1_000, 0)
    phone.tell("ping", n=99)
    while not is_through or asked:             # some answers take longer than the last message
        heard = await phone.hear()
        assert heard is not None
        is_through = is_through or heard["t"] == "pong" and heard["n"] == 99
        if heard["t"] == "result":
            name = asked.pop(heard["rid"])
            if not heard["ok"]:
                refused[name] = heard["code"]
        elif heard["t"] == "file.state":
            refused["file.offer"] = heard["code"]
    return refused


@pytest.fixture
async def session(pc: Pc, phone: PhoneEnd, monkeypatch: pytest.MonkeyPatch) -> Session:
    monkeypatch.setattr(pc.remote, "open_opendex", lambda *_: None)
    return pc.remote._sessions["1" * 16]


async def test_every_message_has_its_place(session: Session) -> None:
    known = session._handlers.keys() | session._works.keys()
    assert known - {"bye"} == ALWAYS | WITH_PERMISSION | ON_AN_OPEN_PC
    assert SAID.keys() >= known - {"bye"}


async def test_without_the_permission_nothing_happens(
    pc: Pc, phone: PhoneEnd, session: Session,
) -> None:
    await pc.remote.set_control(session.phone, False)
    refused = await everything(pc, phone)
    answered = {name for name in WITH_PERMISSION | ON_AN_OPEN_PC if "rid" in SAID[name]}
    assert refused == dict.fromkeys(answered | {"file.offer"}, "permission_off")
    assert pc.win.events == [] and pc.sources.wishes == [] and pc.switch.done == []
    assert pc.explorer.shown == [] and pc.sources.asked == [] and pc.shell.asked == []


async def test_behind_the_lock_the_mouse_and_the_keyboard_are_dead(
    pc: Pc, phone: PhoneEnd, session: Session,
) -> None:
    pc.win.is_open = False
    await phone.state(lock=pc.desk.locked_by)
    refused = await everything(pc, phone)
    assert refused["file.show"] == "pc_locked"
    assert "pc_locked" not in {refused.get(name) for name in WITH_PERMISSION}
    assert pc.win.events == []
    assert pc.sources.wishes != [], "the volume does no harm there"


# --- a connected phone ---

async def test_a_permission_that_is_taken_away_counts_at_once(pc: Pc, backend: Backend) -> None:
    phone = PhoneEnd(pc.port, ONE, bytes.fromhex(await backend.pair()))
    await phone.connect()
    phone.tell("press", b="left", down=True, g=1, s=0, x=0, y=0)
    await pc.until(lambda: len(pc.win.events) == 1)
    began = asyncio.get_running_loop().time()
    await backend.data("permission", phone=ONE, on=False)
    await pc.until(lambda: pc.win.events[-1] == ("left", False, None))
    assert asyncio.get_running_loop().time() - began < 0.2
    assert (await phone.hears("state"))["control"] == "off"
    phone.motion(0, 2, 0, 1_000, 0)
    phone.tell("ping", n=1)
    await phone.hears("pong")
    assert len(pc.win.events) == 2
    await backend.data("permission", phone=ONE, on=True)
    assert (await phone.hears("state"))["control"] == "on"


async def test_a_phone_paired_by_qr_code_is_recognized_later(
    pc: Pc, backend: Backend, monkeypatch: pytest.MonkeyPatch,
) -> None:
    await backend.pair("2" * 16)                          # the same phone, an app that is gone
    new = await pc.pair(ONE)
    phone = pc.phone(new)
    await phone.connect()

    def full(*_args: Any) -> None:
        raise OSError

    with monkeypatch.context() as patch:
        patch.setattr(store, "write_private", full)
        assert (await backend.ask("known", phone=ONE, android_id="a1"))["code"] == "write_failed"
    assert new.android_id == ""
    await backend.data("known", phone=ONE, android_id="a1")
    assert [(kept.id, kept.android_id) for kept in pc.store.all()] == [(ONE, "a1")]
    assert pc.remote.status()["phones"][0]["connected"], "its line stays"
    await backend.data("known", phone=ONE, android_id="b2")
    assert new.android_id == "a1", "said once, it stays"


async def test_a_permission_that_cannot_be_written_stays(
    pc: Pc, backend: Backend, monkeypatch: pytest.MonkeyPatch,
) -> None:
    await backend.pair()

    def full(_path: Path, _text: str) -> None:
        raise OSError(28, "no space")

    monkeypatch.setattr(store, "write_private", full)
    assert (await backend.ask("permission", phone=ONE, on=False))["code"] == "write_failed"
    known = pc.store.find(ONE)
    assert known is not None and known.control


@pytest.mark.parametrize("reason", ["cut", "replaced"])
async def test_cut(pc: Pc, backend: Backend, reason: str) -> None:
    phone = PhoneEnd(pc.port, ONE, bytes.fromhex(await backend.pair()))
    await phone.connect()
    await backend.data("cut", phone=ONE, reason=reason)
    assert await phone.hears("bye") == {"t": "bye", "reason": reason}
    assert (await backend.ask("cut", phone="f" * 16, reason=reason))["code"] == "unknown_phone"


async def test_the_last_phone_takes_the_process_with_it(pc: Pc, backend: Backend) -> None:
    phone = PhoneEnd(pc.port, ONE, bytes.fromhex(await backend.pair()))
    await backend.pair(phone="0" * 15 + "2", android="a2")
    await phone.connect()
    await backend.data("unpair", phone=ONE)
    assert (await phone.hears("bye"))["reason"] == "cut"
    assert await phone.connect() == {"t": "refused", "code": "unknown_phone"}
    assert not pc.remote.over.is_set()
    await backend.data("unpair", phone="0" * 15 + "2")
    assert pc.remote.over.is_set()
    again = store.Store(pc.store._path)
    again.load()
    assert again.all() == []


# --- watching ---

async def test_a_watcher_hears_each_change_once(pc: Pc, backend: Backend) -> None:
    key = bytes.fromhex(await backend.pair())
    (known,) = (await backend.data("watch"))["phones"]
    assert not known["connected"]
    phone = PhoneEnd(pc.port, ONE, key)
    await phone.connect()
    assert (await backend.end.hears("status"))["phones"][0]["connected"]
    for step in range(5):
        phone.motion(0, 1, step, 1_000 * step, 0)
    assert (await backend.end.hears("status"))["phones"][0]["moved"]
    phone.tell("bye", reason="user")
    gone = (await backend.end.hears("status"))["phones"][0]
    assert not gone["connected"] and gone["line"] is None
    backend.end.writer.close()
    await pc.until(lambda: not pc.remote.watchers)


async def test_nothing_of_the_backends_stays_after_the_end(pc: Pc, backend: Backend) -> None:
    await backend.data("watch")
    await pc.remote.stop()
    assert await backend.end.is_dropped()
    assert not pc.remote._cable._tasks


def test_no_phone_message_is_known_on_the_backends_channel() -> None:
    assert protocol.check({"t": "go", "rid": 1}, "host") is None
    assert protocol.check({"t": "unpair", "rid": 1, "phone": ONE}) is None
    with pytest.raises(Problem, match="bad_message"):
        protocol.check({"t": "unpair", "rid": 1, "phone": "x"}, "host")
