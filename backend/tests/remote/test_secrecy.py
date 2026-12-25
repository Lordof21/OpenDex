"""Nothing private reaches the log, whatever happens on the way (docs/SECURITY_MODEL.md)."""
from __future__ import annotations

import logging

import pytest
from remote_fakes import Pc

from opendex_remote.store import new_phone

SECRET = "GIZLI-ORNEK-42"


async def test_the_log_keeps_quiet(pc: Pc, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, "opendex_remote")
    known = new_phone("1" * 16, SECRET, "Model X")
    await pc.store.add(known)
    pc.store.name = SECRET
    phone = pc.phone(known)
    await phone.connect()
    phone.tell("text", n=1, ins=SECRET)                  # broken: `del` is missing
    phone.tell("text", n=2, **{"del": 0}, ins=SECRET)
    phone.tell("key", key=SECRET, mods=[])
    phone.tell(SECRET, any=SECRET)
    phone.tell("update.ask", rid=1)
    await phone.hears("result")
    await pc.remote.choose("open", SECRET)
    await pc.phone(known, key=bytes(32)).connect()
    await pc.phone(new_phone("2" * 16, SECRET, SECRET)).connect()
    phone.writer.write(b"\xff" + SECRET.encode() * 2)
    assert await phone.is_dropped()
    assert "Model X" in caplog.text, "there is a log at all"
    for private in (SECRET, known.key.hex(), pc.store.secret.hex(), "127.0.0.1"):
        assert private not in caplog.text
