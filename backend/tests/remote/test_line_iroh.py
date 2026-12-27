"""The wireless line and pairing by QR code, with the real iroh on both ends of this computer."""
from __future__ import annotations

import asyncio
import re
import struct
from pathlib import Path

import pytest
from remote_fakes import Pc

from opendex_remote import protocol, qr
from opendex_remote.protocol import Problem
from opendex_remote.store import Store, new_phone

STRANGER = b"\2" * 32


def motion(seq: int, x: int, y: int) -> bytes:
    return struct.pack(">BBHIIii", 0, 0, 1, seq, 0, x, y)


async def test_a_paired_phone_works_without_a_cable(pc: Pc) -> None:
    phone = await pc.wifi()
    ready = await phone.connect()
    assert ready is not None and ready["t"] == "ready"
    assert pc.remote.status()["phones"][0]["line"] == "wifi"
    phone.wave(protocol.MOTION, motion(1, 0, 0))
    phone.wave(protocol.MOTION, motion(2, 1_000, 0))
    await pc.until(lambda: any(event[0] in ("move", "by") for event in pc.win.events))


async def test_a_phone_that_leaves_is_noticed_at_once(pc: Pc) -> None:
    phone = await pc.wifi()
    await phone.connect()
    phone.connection.close(0, b"")
    await pc.until(lambda: not pc.remote.status()["phones"][0]["connected"])


async def test_the_last_word_arrives(pc: Pc) -> None:
    phone = await pc.wifi()
    await phone.connect()
    await pc.remote.unpair(pc.store.all()[0])
    bye = await phone.hears("bye")
    assert bye["reason"] == "cut"


async def test_a_stranger_gets_no_answer(pc: Pc) -> None:
    await pc.wifi()
    stranger = await pc.stranger(pc.store.all()[0].id, STRANGER)
    assert await stranger.connect() is None


async def test_one_phone_cannot_come_as_another(pc: Pc) -> None:
    await pc.wifi("1" * 16)
    other = pc.store.all()[0].id
    phone = await pc.wifi("2" * 16, STRANGER)
    phone.phone = other
    refused = await phone.connect()
    assert refused == {"t": "refused", "code": "unknown_phone"}


async def test_the_backend_never_comes_from_the_network(pc: Pc) -> None:
    phone = await pc.wifi()
    assert await phone.connect(ch="host", phone=protocol.HOST) is None


async def test_no_port_is_open_before_the_first_pairing(pc: Pc) -> None:
    assert pc.remote.about()["addrs"] == [] and pc.remote.about()["endpoint"] == ""


async def test_the_identity_survives_a_restart(tmp_path: Path) -> None:
    store = Store(tmp_path / "pairs.json")
    store.load()
    await store.add(new_phone("1" * 16, "phone", "model"))
    again = Store(tmp_path / "pairs.json")
    again.load()
    assert again.secret == store.secret and again.pc == store.pc


def test_both_ends_are_the_same_iroh() -> None:
    """Raised on one end alone, they might not understand each other."""
    root = Path(__file__).parents[3]
    phone = (root / "mobile/modules/opendex/android/build.gradle").read_text("utf-8")
    pc = (root / "backend/opendex_remote/requirements.txt").read_text("utf-8")
    tests = (root / "backend/pyproject.toml").read_text("utf-8")
    phones = re.findall(r"computer\.iroh:iroh-android:([\d.]+)", phone)
    assert len(phones) == 1
    assert phones == re.findall(r"^iroh==([\d.]+)$", pc, re.MULTILINE)
    assert phones == re.findall(r'"iroh==([\d.]+)"', tests)


# --- QR ---

async def test_a_qr_pairing(pc: Pc) -> None:
    phone = await pc.stranger("ab" * 8, STRANGER)
    url = pc.remote.qr.open()
    pairing = asyncio.create_task(phone.pair(url))
    await pc.until(lambda: pc.remote.qr.asked() is not None)
    asked = pc.remote.status()["pairing"]
    assert pc.store.all() == []                # nothing before the person agrees
    assert pc.remote.qr.accept(phone.number(url)) is None
    answer = await pairing
    assert asked == {"phone": asked["phone"], "model": "Phone X", "known": False}
    assert answer is not None and answer["ok"]
    stored = pc.store.all()[0]
    assert answer["data"]["link_key"] == stored.key.hex() and stored.endpoint == phone.id
    assert answer["data"]["mac"] == ["02:11:22:33:44:55"]
    assert pc.remote.status()["pairing"] is None
    ready = await (await pc.stranger(stored.id, STRANGER)).connect()
    assert ready is not None and ready["t"] == "ready"


async def test_a_phone_that_pairs_again_stays_the_same_phone(pc: Pc) -> None:
    phone = await pc.wifi()
    before = pc.store.all()[0]
    await pc.store.recognize(before, "A1")
    await pc.remote.set_control(before, False)
    url = pc.remote.qr.open()
    pairing = asyncio.create_task(phone.pair(url))
    await pc.until(lambda: pc.remote.qr.asked() is not None)
    assert pc.remote.qr.asked()["known"]
    pc.remote.qr.accept(phone.number(url))
    await pairing
    [after] = pc.store.all()
    assert after.key != before.key
    assert (after.android_id, after.control) == ("A1", False)


async def test_a_number_alone_inherits_nothing(pc: Pc) -> None:
    await pc.wifi()
    before = pc.store.all()[0]
    await pc.store.recognize(before, "A1")
    other = await pc.stranger(before.id, STRANGER)
    url = pc.remote.qr.open()
    pairing = asyncio.create_task(other.pair(url))
    await pc.until(lambda: pc.remote.qr.asked() is not None)
    assert not pc.remote.qr.asked()["known"]
    pc.remote.qr.accept(other.number(url))
    await pairing
    assert all(one.android_id != "A1" for one in pc.store.all() if one.endpoint == other.id)


async def closed(pairing: asyncio.Task[object]) -> bool:
    answer = await pairing
    return bool(answer == {"t": "refused", "code": "pair_closed"})


async def test_three_wrong_numbers_end_the_pairing(pc: Pc) -> None:
    phone = await pc.stranger("ab" * 8, STRANGER)
    url = pc.remote.qr.open()
    pairing = asyncio.create_task(phone.pair(url))
    await pc.until(lambda: pc.remote.qr.asked() is not None)
    wrong = f"{(int(phone.number(url)) + 1) % 10_000:04}"
    assert [pc.remote.qr.accept(wrong) for _ in range(3)] == [2, 1, 0]
    assert await closed(pairing) and pc.store.all() == []


async def test_a_no_ends_the_pairing(pc: Pc) -> None:
    phone = await pc.stranger("ab" * 8, STRANGER)
    url = pc.remote.qr.open()
    pairing = asyncio.create_task(phone.pair(url))
    await pc.until(lambda: pc.remote.qr.asked() is not None)
    pc.remote.qr.refuse()
    assert await closed(pairing) and pc.store.all() == []
    await pc.until(pc.remote.over.is_set)


async def test_a_wrong_proof_does_not_use_the_code_up(pc: Pc) -> None:
    """Anybody in the network could end a pairing with it, without having seen the code."""
    url = pc.remote.qr.open()
    guess = await pc.stranger("ab" * 8, STRANGER)
    assert await closed(asyncio.create_task(guess.pair(url, code_proof="0" * 64)))
    assert pc.remote.qr.is_open


async def test_a_code_works_for_two_minutes_and_a_new_one_ends_it(
    pc: Pc, monkeypatch: pytest.MonkeyPatch
) -> None:
    old = pc.remote.qr.open()
    pc.remote.qr.open()
    phone = await pc.stranger("ab" * 8, STRANGER)
    assert await closed(asyncio.create_task(phone.pair(old)))
    monkeypatch.setattr(qr, "CODE_S", 0)
    pc.remote.qr.open()
    assert not pc.remote.qr.is_open


async def test_a_phone_that_walks_away_takes_the_question_along(pc: Pc) -> None:
    phone = await pc.stranger("ab" * 8, STRANGER)
    url = pc.remote.qr.open()
    pairing = asyncio.create_task(phone.pair(url))
    await pc.until(lambda: pc.remote.qr.asked() is not None)
    phone.connection.close(0, b"")
    await pc.until(lambda: pc.remote.qr.asked() is None)
    with pytest.raises(Problem, match="pair_closed"):
        pc.remote.qr.accept("0000")
    assert pc.store.all() == []
    await pairing
