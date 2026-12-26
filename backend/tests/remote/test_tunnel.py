"""adb inside the phone app's wireless line, over a real iroh connection."""
from __future__ import annotations

import asyncio
from typing import Any

import pytest
from remote_fakes import Pc, WifiEnd

from opendex_remote import app, protocol
from opendex_remote.protocol import Problem

ANDROID = "a1b2"


@pytest.fixture(autouse=True)
def any_port(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(protocol, "TUNNEL_PORTS", (0,))


async def here(pc: Pc) -> tuple[WifiEnd, int]:
    """A phone whose app waits for adb, and the port for adb."""
    phone = await pc.wifi()
    await pc.store.recognize(pc.store.all()[0], ANDROID)
    data = await pc.remote.set_tunnel(ANDROID, True, 5555)
    assert data is not None and not data["here"]
    assert await phone.connect(ch="adb") == {"t": "ready"}
    await pc.until(lambda: pc.remote.status()["phones"][0]["tunnel_here"])
    return phone, data["port"]


async def frame(phone: WifiEnd) -> tuple[int, bytes]:
    head = await phone.reader.readexactly(protocol.HEAD_SIZE)
    return head[0], await phone.reader.readexactly(int.from_bytes(head[1:]))


async def test_bytes_go_both_ways(pc: Pc) -> None:
    phone, port = await here(pc)
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    writer.write(b"CNXN")
    assert await frame(phone) == (protocol.TUNNEL, b"CNXN")
    phone.writer.write(protocol.encode(protocol.TUNNEL, b"AUTH"))
    assert await reader.readexactly(4) == b"AUTH"
    big = bytes(range(256)) * 4096
    writer.write(big)
    got = b""
    while len(got) < len(big):
        got += (await frame(phone))[1]
    assert got == big
    writer.close()


async def test_adb_hears_when_the_phone_goes(pc: Pc) -> None:
    phone, port = await here(pc)
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    writer.write(b"x")
    await frame(phone)
    phone.connection.close(0, b"")
    assert await asyncio.wait_for(reader.read(), 5) == b""
    await pc.until(lambda: not pc.remote.status()["phones"][0]["tunnel_here"])


async def test_without_the_phone_adb_is_not_let_in(pc: Pc) -> None:
    await pc.wifi()
    await pc.store.recognize(pc.store.all()[0], ANDROID)
    data = await pc.remote.set_tunnel(ANDROID, True, 5555)
    assert data is not None
    reader, _ = await asyncio.open_connection("127.0.0.1", data["port"])
    assert await asyncio.wait_for(reader.read(), 5) == b""


async def test_a_phone_that_nobody_asked_is_turned_away(pc: Pc) -> None:
    phone = await pc.wifi()
    assert await phone.connect(ch="adb") == {"t": "refused", "code": "cut"}


async def test_the_cable_does_not_carry_it(pc: Pc) -> None:
    phone = pc.phone(await pc.pair("1" * 16))
    assert await phone.connect(ch="adb") is None


async def test_closing_ends_the_wait(pc: Pc) -> None:
    phone, port = await here(pc)
    await pc.remote.set_tunnel(ANDROID, False, 0)
    assert pc.remote.status()["phones"][0]["tunnel"] is None
    assert await phone.hear() is None
    with pytest.raises(OSError):
        await asyncio.open_connection("127.0.0.1", port)


async def test_an_unknown_phone(pc: Pc) -> None:
    with pytest.raises(Problem, match="unknown_phone"):
        await pc.remote.set_tunnel("nobody", True, 5555)


async def test_an_open_app_is_told(pc: Pc) -> None:
    phone = await pc.wifi()
    await pc.store.recognize(pc.store.all()[0], ANDROID)
    ready: Any = await phone.connect()
    assert ready["t"] == "ready"
    data = await pc.remote.set_tunnel(ANDROID, True, 5555)
    assert data is not None and data["told"]
    while (message := await phone.hear()) is not None and message["t"] != "tunnel":
        pass
    assert message == {"t": "tunnel", "port": 5555, "addrs": data["addrs"]}


async def test_the_beats_keep_it_and_silence_ends_it(pc: Pc, monkeypatch: pytest.MonkeyPatch) -> None:
    """An app that the phone has ended closes nothing."""
    monkeypatch.setattr(protocol, "TUNNEL_LOST_MS", 400)
    phone, port = await here(pc)
    for number in range(6):
        phone.writer.write(protocol.encode(protocol.BEAT, number.to_bytes(4)))
        await asyncio.sleep(0.1)
    assert pc.remote.status()["phones"][0]["tunnel_here"], "longer than the limit, but not silent"
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    writer.write(b"x")
    assert await asyncio.wait_for(reader.read(), 3) == b""
    await pc.until(lambda: not pc.remote.status()["phones"][0]["tunnel_here"])


async def test_the_waiting_connection_speaks_for_the_one_in_use(
    pc: Pc, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(protocol, "TUNNEL_LOST_MS", 400)
    phone, port = await here(pc)
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    writer.write(b"x")
    assert (await frame(phone))[1] == b"x"
    spare = await pc.stranger(phone.phone, b"\1" * 32)
    assert await spare.connect(ch="adb") == {"t": "ready"}
    for number in range(7):
        spare.writer.write(protocol.encode(protocol.BEAT, number.to_bytes(4)))
        await asyncio.sleep(0.1)
    phone.writer.write(protocol.encode(protocol.TUNNEL, b"still"))
    assert await asyncio.wait_for(reader.readexactly(5), 3) == b"still"


async def test_a_phone_that_comes_later_hears_that_adb_waits(pc: Pc) -> None:
    phone = await pc.wifi()
    await pc.store.recognize(pc.store.all()[0], ANDROID)
    data = await pc.remote.set_tunnel(ANDROID, True, 5555)
    assert data is not None and not data["told"]
    await phone.connect()
    while (message := await phone.hear()) is not None and message["t"] != "tunnel":
        pass
    assert message is not None and message["port"] == 5555


async def test_opendex_that_ends_without_a_word_ends_the_line(pc: Pc, monkeypatch: pytest.MonkeyPatch) -> None:
    """adb's own server lives on and would hold the connection."""
    monkeypatch.setattr(app, "BACKEND_BACK_S", 0.05)
    phone, port = await here(pc)
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    writer.write(b"x")
    await frame(phone)
    pc.remote.backend_left()
    assert await asyncio.wait_for(reader.read(), 5) == b""
    again = await pc.stranger(phone.phone, b"\1" * 32)
    assert await again.connect(ch="adb") == {"t": "refused", "code": "opendex_off"}


async def test_a_backend_that_comes_back_keeps_it(pc: Pc, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(app, "BACKEND_BACK_S", 0.05)
    await here(pc)
    pc.remote.backend_left()
    pc.remote.backend_came()
    await asyncio.sleep(0.1)
    assert pc.remote.status()["phones"][0]["tunnel_here"]


async def test_a_phone_that_forgets_this_pc_ends_the_line(pc: Pc) -> None:
    """"Forget" in the app: the touchpad's connection says so, and adb must not go on through the other one."""
    phone, port = await here(pc)
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    writer.write(b"x")
    await frame(phone)
    pad = await pc.stranger(phone.phone, b"\1" * 32)
    await pad.connect()
    pad.tell("bye", reason="unpaired")
    assert await asyncio.wait_for(reader.read(), 5) == b""
    await pc.until(lambda: not pc.store.all())
    with pytest.raises(OSError):
        await asyncio.open_connection("127.0.0.1", port)


async def test_a_phone_that_adb_has_never_seen_goes_by_its_number(pc: Pc) -> None:
    phone = await pc.wifi()
    data = await pc.remote.set_tunnel("", True, 5555, number=phone.phone)
    assert data is not None
    assert await phone.connect(ch="adb") == {"t": "ready"}
    await pc.until(lambda: pc.remote.status()["phones"][0]["tunnel_here"])
    await pc.remote.recognize(pc.store.all()[0], ANDROID)      # adb has said who it is: the line stays
    assert pc.remote.status()["phones"][0]["tunnel_here"]
    with pytest.raises(Problem, match="unknown_phone"):
        await pc.remote.set_tunnel("", True, 5555)
