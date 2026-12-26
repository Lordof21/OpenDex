"""The PC speaks first, so that the firewall takes the phone's call for an answer."""
from __future__ import annotations

import asyncio
import socket

import iroh
import pytest
from remote_fakes import Pc, endpoint_of

from opendex_remote import knock, protocol
from opendex_remote.store import new_phone

SECRET = b"\1" * 32


@pytest.fixture
def door(monkeypatch: pytest.MonkeyPatch) -> socket.socket:
    """The phone's port."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as one:
        one.bind(("127.0.0.1", 0))
        one.setblocking(False)
        monkeypatch.setattr(protocol, "PHONE_UDP_PORTS", (one.getsockname()[1],))
        monkeypatch.setattr(knock, "KNOCK_S", 0.05)
        monkeypatch.setattr(knock, "in_reach", lambda addresses: addresses)
        yield one


async def heard(door: socket.socket) -> tuple[bytes, tuple[str, int]]:
    async with asyncio.timeout(5):
        return await asyncio.get_running_loop().sock_recvfrom(door, 2_048)


async def silent(door: socket.socket) -> bool:
    await asyncio.sleep(0.2)                   # what is still on its way
    while True:
        try:
            door.recvfrom(2_048)
        except BlockingIOError:
            break
    try:
        async with asyncio.timeout(0.4):
            await asyncio.get_running_loop().sock_recvfrom(door, 2_048)
    except TimeoutError:
        return True
    return False


async def test_it_knocks_from_the_port_that_the_phone_calls(pc: Pc, door: socket.socket) -> None:
    phone = new_phone("1" * 16, "phone", "model")
    phone.endpoint, phone.android_id = endpoint_of(SECRET), "a1"
    await pc.store.add(phone)
    await pc.remote.open_wireless()
    pc.remote.knocker.tell("a1", ("127.0.0.1",))
    for _ in range(3):                         # and goes on
        assert (await heard(door))[1][1] == pc.remote._wireless.port
    end = await pc.stranger(phone.id, SECRET)
    assert (await end.connect() or {})["t"] == "ready"
    assert await silent(door), "not while the phone is connected"
    end.connection.close(0, b"")
    await heard(door)
    pc.remote.knocker.tell("a1", ())
    pc.remote.knocker.stop()
    assert await silent(door), "the process ends"


async def test_a_phone_that_reads_the_code_is_let_in(
    pc: Pc, door: socket.socket, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(knock, "gateway", lambda: ("127.0.0.1",))
    await pc.remote.open_wireless()
    pc.remote.knocker.begin()
    assert await silent(door), "without a code there is nobody to wait for"
    pc.remote.qr.open()
    pc.remote.knocker.begin()
    await heard(door)
    pc.remote.qr.refuse()
    assert await silent(door)


async def test_a_phone_paired_by_the_code_is_looked_for_at_every_phone(pc: Pc, door: socket.socket) -> None:
    phone = new_phone("1" * 16, "phone", "model")
    phone.endpoint = endpoint_of(SECRET)
    await pc.store.add(phone)
    await pc.remote.open_wireless()
    pc.remote.knocker.tell("a1", ("127.0.0.1",))
    await heard(door)


def test_only_the_networks_of_this_pc(monkeypatch: pytest.MonkeyPatch) -> None:
    card = type("Card", (), {"family": socket.AF_INET, "address": "10.20.30.180", "netmask": "255.255.255.0"})
    monkeypatch.setattr(knock.psutil, "net_if_addrs", lambda: {"Wi-Fi": [card]})
    assert knock.in_reach(("10.20.30.121", "10.9.8.7", "127.0.0.1", "999.1.1.1")) == ("10.20.30.121",)


def test_the_message_of_the_backend() -> None:
    message = {"t": "near", "rid": 1, "android_id": "a1", "addrs": ["10.20.30.121"]}
    assert protocol.check(message, "host") == message
    with pytest.raises(protocol.Problem):
        protocol.check({**message, "addrs": ["example.com"]}, "host")


class App:
    """The phone's app in the background: it hears calls and says what kind they were."""

    def __init__(self, end: iroh.Endpoint) -> None:
        self._end = end
        self.port = int(end.bound_sockets()[0].rpartition(":")[2])

    async def called(self) -> bool:
        """Whether it is wanted."""
        async with asyncio.timeout(5):
            incoming = await self._end.accept_next()
            assert incoming is not None
            connection = await (await incoming.accept()).connect()
            await connection.closed()
            return bool(connection.alpn() == protocol.WANTED_ALPN.encode())


@pytest.fixture
async def app(pc: Pc, monkeypatch: pytest.MonkeyPatch) -> App:
    builder = iroh.EndpointBuilder()
    builder.apply_minimal()
    builder.relay_mode(iroh.RelayMode.disabled())
    builder.secret_key(SECRET)
    builder.alpns([protocol.ALPN.encode(), protocol.WANTED_ALPN.encode()])
    builder.bind_addr("127.0.0.1:0")
    one = App(await builder.bind())
    monkeypatch.setattr(protocol, "PHONE_UDP_PORTS", (one.port,))
    monkeypatch.setattr(knock, "in_reach", lambda addresses: addresses)
    phone = new_phone("1" * 16, "phone", "model")
    phone.endpoint, phone.android_id, phone.places = endpoint_of(SECRET), "a1", ("127.0.0.1",)
    await pc.store.add(phone)
    await pc.remote.open_wireless()
    return one


async def test_the_app_is_wanted_while_opendex_waits_for_it(pc: Pc, app: App) -> None:
    knocker = pc.remote.knocker
    knocker.begin()
    assert not await app.called(), "only: this PC is here"
    knocker.want("a1", True)
    assert await app.called()
    knocker.want("a1", False)
    knocker.hurry(pc.store.all()[0])
    assert not await app.called()


async def test_a_pc_that_has_just_started_calls_everybody(pc: Pc, app: App) -> None:
    pc.remote.knocker.start()
    assert await app.called()


async def test_who_was_heard_and_does_not_come_is_called_seldom(pc: Pc, app: App) -> None:
    pc.remote.knocker.begin()
    await app.called()
    await pc.until(lambda: pc.remote.knocker._answered == {"1" * 16})
    (call,) = pc.remote.knocker._calls()
    assert call.pace == knock.ANSWERED_EVERY_S


async def test_the_place_outlives_the_process(pc: Pc) -> None:
    await pc.store.add(new_phone("1" * 16, "phone", "model"))
    await pc.store.place(pc.store.all()[0], ("10.20.30.121",))
    pc.store.load()
    assert pc.store.all()[0].places == ("10.20.30.121",)
