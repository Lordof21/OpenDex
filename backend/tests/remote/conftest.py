"""The remote control process, running, for every test that talks to it."""
from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from remote_fakes import Pc

from opendex_remote import protocol


@pytest.fixture
async def pc(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Pc]:
    monkeypatch.setattr(protocol, "TCP_PORTS", (0,))   # tests run side by side
    pc = Pc(tmp_path)
    await pc.remote.start()
    pc.port = pc.remote._line._servers[0].sockets[0].getsockname()[1]
    yield pc
    await pc.remote.stop()
