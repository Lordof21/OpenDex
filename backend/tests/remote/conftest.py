"""The remote control process, running, for every test that talks to it."""
from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from remote_fakes import Pc, PhoneEnd, stay_here, tcp_port


@pytest.fixture
async def pc(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Pc]:
    stay_here(monkeypatch)
    pc = Pc(tmp_path)
    await pc.remote.start()
    pc.port = tcp_port(pc.remote)
    yield pc
    await pc.remote.stop()


@pytest.fixture
async def phone(pc: Pc) -> PhoneEnd:
    """A paired phone that is connected."""
    end = pc.phone(await pc.pair("1" * 16))
    await end.connect()
    return end
