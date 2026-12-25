"""The USB line, the handshake and a whole session over real sockets, with a mouse that is not
there."""
from __future__ import annotations

import asyncio
import json
import socket
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from typing import Any

import pytest
from remote_fakes import FakeWin, PhoneEnd

from opendex_remote import app, line_tcp, protocol, session
from opendex_remote.app import Remote
from opendex_remote.store import Phone, Store, new_phone

ONE, TWO, THREE = ("0" * 15 + digit for digit in "123")


class Pc:
    def __init__(self, path: Path) -> None:
        self.win = FakeWin()
        self.store = Store(path / "pairs.json")
        self.remote = Remote(self.store, self.win)
        self.port = 0

    async def pair(self, number: str) -> Phone:
        phone = new_phone(number, "phone", "model")
        await self.store.add(phone)
        return phone

    def phone(self, phone: Phone, **changes: Any) -> PhoneEnd:
        return PhoneEnd(self.port, phone.id, changes.pop("key", phone.key), **changes)

    async def until(self, true: Callable[[], bool]) -> None:
        async with asyncio.timeout(5):
            while not true():
                await asyncio.sleep(0.005)


@pytest.fixture
async def pc(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Pc]:
    monkeypatch.setattr(protocol, "TCP_PORTS", (0,))   # tests run side by side
    pc = Pc(tmp_path)
    await pc.remote.start()
    pc.port = pc.remote._line._servers[0].sockets[0].getsockname()[1]
    yield pc
    await pc.remote.stop()


# --- the handshake ---

async def test_a_paired_phone_gets_in(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    ready = await phone.connect()
    assert ready is not None and ready["t"] == "ready"
    assert phone.trusts, "the PC has proven itself first"
    assert ready["limits"] == {"json": 65_536, "image": 262_144, "file": 131_072}
    assert ready["state"]["control"] == "on" and ready["state"]["lock"] == "open"


async def test_a_wrong_key_is_answered_by_silence(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE), key=bytes(32))
    began = asyncio.get_running_loop().time()
    assert await phone.connect() is None
    assert not phone.trusts
    assert asyncio.get_running_loop().time() - began >= line_tcp.WRONG_PROOF_S * 0.9


async def test_a_line_relayed_from_another_port_fails_on_both_ends(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE), proven_port=28_120)
    assert await phone.connect() is None
    assert not phone.trusts


async def test_an_unknown_phone_is_told_so(pc: Pc) -> None:
    refused = await pc.phone(new_phone(ONE, "", "")).connect()
    assert refused == {"t": "refused", "code": "unknown_phone"}


@pytest.mark.parametrize(("versions", "code", "need"), [
    ({"proto": 3, "proto_min": 2}, "proto_pc_old", "pc"),
    ({"proto": 2, "proto_min": 1}, None, None),
])
async def test_versions(pc: Pc, versions: Any, code: str | None, need: str | None) -> None:
    answer = await pc.phone(await pc.pair(ONE)).connect(**versions)
    assert answer is not None
    if code:
        assert answer == {"t": "refused", "code": code, "need": need}
    else:
        assert answer["state"]["app"] == "pc_old"


async def test_an_old_app_is_told_so_only_after_its_proof(
    pc: Pc, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(protocol, "PROTO_MIN", 2)
    paired = await pc.pair(ONE)
    refused = {"t": "refused", "code": "proto_app_old", "need": "app"}
    assert await pc.phone(paired).connect() == refused
    assert await pc.phone(paired, key=bytes(32)).connect() is None


@pytest.mark.parametrize("sent", [
    b"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
    protocol.encode_json({"t": "ping", "n": 1}),
    protocol.encode(protocol.BEAT, bytes(4)),
    b"\x01\x00\x01\x00\x00",
], ids=["HTTP", "a message too early", "a packet too early", "too long"])
async def test_anything_else_is_hung_up_on(pc: Pc, sent: bytes) -> None:
    phone = await pc.phone(await pc.pair(ONE)).dial()
    phone.writer.write(sent)
    assert await phone.hear() is None


async def test_the_other_channels_do_not_open(pc: Pc) -> None:
    paired = await pc.pair(ONE)
    assert await pc.phone(paired).connect(ch="host") is None
    assert await pc.phone(paired).connect(ch="video", view=1) is None


async def test_a_silent_caller_is_not_waited_for(pc: Pc, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(protocol, "GREETING_MS", 50)
    phone = await pc.phone(await pc.pair(ONE)).dial()
    assert await phone.hear() is None


async def test_the_ninth_waiting_connection_is_closed(pc: Pc) -> None:
    paired = await pc.pair(ONE)
    waiting = [await pc.phone(paired).dial() for _ in range(8)]
    await pc.until(lambda: pc.remote._line._waiting == 8)
    assert await pc.phone(paired).connect() is None
    waiting[0].writer.close()
    await pc.until(lambda: pc.remote._line._waiting == 7)
    ready = await pc.phone(paired).connect()
    assert ready is not None and ready["t"] == "ready"


async def test_a_taken_port_is_passed_over(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    with socket.socket() as other:
        other.bind(("127.0.0.1", 0))
        other.listen()
        taken = other.getsockname()[1]
        monkeypatch.setattr(protocol, "TCP_PORTS", (taken, 0))
        remote = Remote(Store(tmp_path / "pairs.json"), FakeWin())
        await remote.start()
        assert len(remote._line._servers) == 1
        await remote.stop()
        monkeypatch.setattr(protocol, "TCP_PORTS", (taken,))
        with pytest.raises(OSError):
            await Remote(Store(tmp_path / "pairs.json"), FakeWin()).start()


async def test_small_packets_leave_at_once(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    (running,) = pc.remote._sessions.values()
    connection = running._channel._writer.get_extra_info("socket")
    assert connection.getsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY)


# --- a session ---

async def test_gestures_reach_the_mouse_in_order(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    phone.motion(0, 1, 0, 10_000, 0)
    phone.tell("press", b="left", down=True, g=1, s=1, x=10_000, y=0)
    phone.motion(0, 1, 2, 20_000, 0)
    phone.tell("press", b="left", down=False, g=1, s=3, x=20_000, y=0)
    phone.tell("end", g=1, s=4, x=20_000, y=0, mode=0)
    phone.tell("ping", n=7)
    assert await phone.hears("pong") == {"t": "pong", "n": 7}
    await pc.until(lambda: len(pc.win.events) == 4)
    assert pc.win.events == [
        ("move", 1080, 540), ("left", True, (1080, 540)),
        ("move", 1200, 540), ("left", False, (1200, 540)),
    ]


async def test_a_button_is_released_when_the_finger_is_lost(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    phone.tell("press", b="left", down=True, g=1, s=0, x=0, y=0)
    for count in range(5):
        await asyncio.sleep(0.1)
        phone.writer.write(protocol.encode(protocol.BEAT, count.to_bytes(4)))
    assert pc.win.events == [("left", True, None)], "a beat keeps it down"
    began = asyncio.get_running_loop().time()
    await pc.until(lambda: len(pc.win.events) == 2)
    assert asyncio.get_running_loop().time() - began < 0.4
    assert pc.win.events[-1] == ("left", False, None)


async def test_a_zoom_without_a_finger_lets_ctrl_go(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    phone.motion(2, 1, 0, 50_000, 0)
    await pc.until(lambda: len(pc.win.events) == 3)
    assert [event[-1] for event in pc.win.events] == [True, 0, False]


async def test_a_button_is_released_when_the_line_ends(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    phone.tell("press", b="left", down=True, g=1, s=0, x=0, y=0)
    await pc.until(lambda: len(pc.win.events) == 1)
    phone.writer.transport.abort()
    await pc.until(lambda: len(pc.win.events) == 2)
    await pc.until(lambda: not pc.remote._sessions)


async def test_a_silent_line_is_closed(pc: Pc, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(protocol, "SILENCE_MS", 200)
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    assert await phone.is_dropped()


async def test_the_lock_closes_the_gate_and_lets_the_button_go(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    phone.tell("press", b="left", down=True, g=1, s=0, x=0, y=0)
    await pc.until(lambda: len(pc.win.events) == 1)
    pc.win.is_open = False
    assert (await phone.hears("state"))["lock"] == "locked"
    await pc.until(lambda: len(pc.win.events) == 2)
    phone.motion(0, 2, 0, 10_000, 0)
    phone.tell("press", b="left", down=True, g=2, s=1, x=10_000, y=0)
    phone.tell("ping", n=1)
    await phone.hears("pong")
    pc.win.is_open = True
    assert (await phone.hears("state"))["lock"] == "open"
    phone.motion(0, 3, 0, 1_000, 0)
    await pc.until(lambda: len(pc.win.events) == 3)
    assert pc.win.events[-1] == ("move", 972, 540), "nothing of the time before is caught up"


async def test_without_permission_a_phone_may_look_but_not_touch(pc: Pc) -> None:
    paired = await pc.pair(ONE)
    paired.control = False
    phone = pc.phone(paired)
    ready = await phone.connect()
    assert ready is not None and ready["state"]["control"] == "off"
    phone.motion(0, 1, 0, 10_000, 0)
    phone.tell("press", b="left", down=True, g=1, s=1, x=10_000, y=0)
    phone.tell("ping", n=1)
    await phone.hears("pong")
    assert pc.win.events == []


async def test_the_same_phone_again_replaces_itself(pc: Pc) -> None:
    paired = await pc.pair(ONE)
    first, second = pc.phone(paired), pc.phone(paired)
    await first.connect()
    ready = await second.connect()
    assert ready is not None and ready["t"] == "ready"
    assert await first.hears("bye") == {"t": "bye", "reason": "replaced"}
    assert await first.hear() is None
    second.tell("ping", n=1)
    await second.hears("pong")


async def test_there_is_room_for_two(pc: Pc) -> None:
    pairs = [await pc.pair(number) for number in (ONE, TWO, THREE)]
    phones = [pc.phone(paired) for paired in (*pairs, pairs[0])]
    answers = [await phone.connect() for phone in phones]
    assert [answer and answer["t"] for answer in answers] == ["ready", "ready", "refused", "ready"]
    assert answers[2] == {"t": "refused", "code": "busy"}


async def test_nonsense_is_dropped_and_a_flood_ends_the_session(
    pc: Pc, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(session, "MOST_MESSAGES", 20)
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    phone.tell("from the future")
    phone.tell("press", b="left")
    phone.tell("go", rid=0)
    phone.motion(9, 1, 0, 0, 0)
    phone.tell("power", rid=5, act="explode")
    assert await phone.hears("result") == {
        "t": "result", "rid": 0, "ok": False, "code": "bad_message",
    }
    assert (await phone.hears("result"))["rid"] == 5
    phone.tell("ping", n=1)
    await phone.hears("pong")
    for count in range(30):
        phone.tell("ping", n=count)
    assert await phone.is_dropped()
    assert pc.win.events == []


async def test_a_wrong_frame_ends_the_session(pc: Pc) -> None:
    phone = pc.phone(await pc.pair(ONE))
    await phone.connect()
    phone.writer.write(protocol.encode(protocol.FILE_CHUNK, b"x"))
    assert await phone.is_dropped()


async def test_goodbyes(pc: Pc) -> None:
    leaving, staying = pc.phone(await pc.pair(ONE)), pc.phone(await pc.pair(TWO))
    await leaving.connect()
    await staying.connect()
    leaving.tell("bye", reason="background")
    assert await leaving.is_dropped()
    staying.tell("press", b="left", down=True, g=1, s=0, x=0, y=0)
    await pc.until(lambda: len(pc.win.events) == 1)
    await pc.remote.stop()
    assert await staying.hears("bye") == {"t": "bye", "reason": "shutdown"}
    assert pc.win.events[-1] == ("left", False, None)
    assert app.STOP_S == 2


# --- the pairings ---

async def test_pairings_survive_a_restart(tmp_path: Path) -> None:
    path = tmp_path / "remote" / "pairs.json"
    store = Store(path)
    store.load()
    phone = new_phone(ONE, "Ayşe'nin telefonu", "model")
    await store.add(phone)
    again = Store(path)
    assert again.pc != store.pc
    again.load()
    assert again.pc == store.pc
    assert again.find(ONE) == phone
    assert again.find(TWO) is None
    assert phone.key.hex() not in repr(phone)


@pytest.mark.parametrize("text", [
    "", "[]", '{"pc": "x"}', json.dumps({"pc": "x", "phones": [{"phone": ONE, "link_key": "00"}]}),
])
async def test_a_broken_file_is_put_aside(tmp_path: Path, text: str) -> None:
    path = tmp_path / "pairs.json"
    path.write_text(text)
    store = Store(path)
    store.load()
    assert store.find(ONE) is None
    assert path.with_suffix(".bozuk").read_text() == text
    await store.add(new_phone(ONE, "", ""))
    assert path.exists()


async def test_a_full_disk_changes_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = Store(tmp_path / "pairs.json")
    first = new_phone(ONE, "", "")
    await store.add(first)

    def full(_path: Path, _text: str) -> None:
        raise OSError(28, "no space")

    monkeypatch.setattr("opendex_remote.store.write_private", full)
    with pytest.raises(protocol.Problem, match="write_failed"):
        await store.add(new_phone(ONE, "", ""))
    assert store.find(ONE) is first
