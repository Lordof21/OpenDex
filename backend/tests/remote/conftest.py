"""The remote control process, running, for every test that talks to it."""
from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from remote_fakes import Desktop, Pc, PhoneEnd, stay_here, tcp_port

from opendex_remote import local_api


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


@pytest.fixture
def desktop(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Desktop:
    monkeypatch.setattr(local_api, "TOKEN_FILE", tmp_path / "api-token")
    (tmp_path / "api-token").write_text("one")
    return Desktop("one")
