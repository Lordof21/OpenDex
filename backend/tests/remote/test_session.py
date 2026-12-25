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
    assert not pc.remote.unused.is_set()
    await backend.data("unpair", phone="0" * 15 + "2")
    assert pc.remote.unused.is_set()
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
