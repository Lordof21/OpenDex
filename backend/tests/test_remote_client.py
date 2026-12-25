"""The backend's line to the remote control process, against that very process (without its Windows part)."""
from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent / "remote"))

from remote_fakes import Pc, stay_here, tcp_port  # noqa: E402

from app.device import remote_client  # noqa: E402
from app.device.remote_client import RemoteClient, RemoteError  # noqa: E402
from opendex_remote import local_api, protocol, store  # noqa: E402

TOKEN = "t" * 43
PHONE = "0123456789abcdef"


async def _nobody(reader, writer):
    """Some other program that got to the port first."""
    writer.write(b"HTTP/1.1 400 Bad Request\r\n\r\n")
    writer.close()


@pytest.fixture
async def pc(tmp_path, monkeypatch):
    """Listens on the second of its ports; the first belongs to another program."""
    monkeypatch.setattr(local_api, "TOKEN_FILE", tmp_path / "api-token")
    (tmp_path / "api-token").write_text(TOKEN)
    monkeypatch.setattr(remote_client, "RETRY_S", (0.02,))
    other = await asyncio.start_server(_nobody, "127.0.0.1", 0)
    stay_here(monkeypatch)
    pc = Pc(tmp_path)
    await pc.remote.start()
    pc.port = tcp_port(pc.remote)
    monkeypatch.setattr(protocol, "TCP_PORTS", (other.sockets[0].getsockname()[1], pc.port))
    monkeypatch.setattr(store, "PATH", tmp_path / "pairs.json")
    yield pc
    await pc.remote.stop()
    other.close()


@pytest.fixture
async def client():
    client = RemoteClient(lambda: TOKEN)
    yield client
    await client.stop()


async def _pair(client, android="a1", phone=PHONE):
    async with client.line() as line:
        await line.ask("pair.begin", android_id=android, name="Phone")
        await line.ask("pair.finish", android_id=android, phone=phone, endpoint="", model="M", control=True)


async def _until(what):
    async with asyncio.timeout(3):
        while not what():
            await asyncio.sleep(0.005)


async def test_the_second_port_is_found(pc, client):
    assert (await client.call("status"))["phones"] == []


async def test_a_wrong_token_and_nobody_there_are_the_same(pc, monkeypatch):
    with pytest.raises(RemoteError, match="remote_off"):
        await RemoteClient(lambda: "another").call("status")
    monkeypatch.setattr(protocol, "TCP_PORTS", (1,))
    with pytest.raises(RemoteError, match="remote_off"):
        await RemoteClient(lambda: TOKEN).call("status")


async def test_a_refusal_keeps_its_name(pc, client):
    with pytest.raises(RemoteError, match="unknown_phone"):
        await client.call("unpair", phone=PHONE)


async def test_without_a_paired_phone_nobody_is_called(pc, client, monkeypatch):
    dialled = []
    monkeypatch.setattr(client, "_dial", lambda _on_status: dialled.append(1))
    client.watch(lambda: None)
    await asyncio.sleep(0.1)
    assert dialled == [] and client.status is None


async def test_watching_follows_changes_and_finds_the_process_again(pc, client, monkeypatch):
    changes = []
    client.watch(lambda: changes.append(client.status))
    await _pair(client)
    client.look_again()
    await _until(lambda: client.status)
    assert client.status["phones"][0]["phone"] == PHONE and "t" not in client.status
    assert client.ports[0] == pc.port, "the port that answered is worth trying first on the phone, too"
    await client.call("permission", phone=PHONE, on=False)     # over the same line
    await _until(lambda: client.status["phones"][0]["control"] is False)
    assert len(changes) == 2, "one call for each change"

    await pc.remote.stop()
    await _until(lambda: client.status is None)
    pc.start_over()
    with monkeypatch.context() as only:
        only.setattr(protocol, "TCP_PORTS", (pc.port,))
        await pc.remote.start()
    await _until(lambda: client.status)


async def test_a_question_dies_with_the_line(pc, client, monkeypatch):
    async with client.line() as line:
        monkeypatch.setattr(local_api.HostChannel, "_answer", lambda self, message: asyncio.sleep(5))
        question = asyncio.create_task(line.ask("status"))
        await asyncio.sleep(0.05)
        await line.close()
        with pytest.raises(RemoteError, match="remote_off"):
            await question


async def test_only_the_names_of_paired_phones_are_read(pc, client, tmp_path):
    await _pair(client)
    assert client.paired() == {"a1"}
    assert json.loads((tmp_path / "pairs.json").read_text())["phones"][0]["link_key"]
    (tmp_path / "pairs.json").write_text("{broken")
    assert client.paired() == frozenset()


async def test_the_first_phone_can_come_by_qr(pc, client):
    """It is not in the file of the paired phones yet, and the status that names it arrives all the same."""
    seen = []
    client.watch(lambda: seen.append((client.status or {}).get("pairing")))
    code = await client.pair_by_qr()
    assert code["seconds"] == 120
    phone = await pc.stranger(PHONE, b"\2" * 32)
    pairing = asyncio.create_task(phone.pair(code["url"]))
    await _until(lambda: any(seen))
    assert await client.call("pair.qr_answer", accept=True, number=phone.number(code["url"])) == {"tries": None}
    answer = await pairing
    assert seen[-1] is None or seen[-1] == {"model": "Phone X", "known": False}
    assert answer["ok"]
    await _until(lambda: client.status["phones"] and client.status["pairing"] is None)
    with pytest.raises(RemoteError, match="pair_closed"):
        await client.call("pair.qr_answer", accept=True, number="0000")


async def test_what_the_user_chose_on_the_phone_arrives(pc, client):
    await _pair(client)
    picked = []
    client.on_picked = lambda pick, paths: picked.append((pick, paths))
    client.watch(lambda: None)
    await _until(lambda: client.status)
    asked = await client.call("pick", android_id="a1", accept="any", multiple=True)
    pc.remote.files.chosen(PHONE, asked["pick"], [])
    await _until(lambda: picked)
    assert picked == [(asked["pick"], [])]
