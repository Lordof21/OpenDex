"""Closing a stream that somebody else already waited for (events.close_writer; device 2026-12-27: "disconnect" ended half way)."""
from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from app.device.device_daemon_client import DeviceDaemonClient
from app.events import close_writer


class _Writer:
    """As asyncio's StreamWriter: every `wait_closed()` awaits the SAME future."""

    def __init__(self):
        self.closed = asyncio.get_running_loop().create_future()
        self.closes = 0

    def close(self):
        self.closes += 1

    def is_closing(self):
        return self.closes > 0

    async def wait_closed(self):
        await self.closed


@pytest.mark.asyncio
async def test_a_cancelled_waiter_leaves_the_stream_closable():
    writer = _Writer()
    first = asyncio.create_task(close_writer(writer))
    await asyncio.sleep(0)
    first.cancel()
    with pytest.raises(asyncio.CancelledError):
        await first
    assert not writer.closed.cancelled()
    await close_writer(writer, timeout=0.01)                  # raised CancelledError before
    writer.closed.set_exception(ConnectionResetError())       # a line that broke is a closed line
    await close_writer(writer)


@pytest.mark.asyncio
async def test_the_daemon_client_stops_and_forgets_its_socket_after_an_interrupted_stop():
    client = DeviceDaemonClient(adb=SimpleNamespace(), events=SimpleNamespace())
    client._writer = writer = _Writer()
    interrupted = asyncio.create_task(client._close_socket())
    await asyncio.sleep(0)
    interrupted.cancel()
    await asyncio.gather(interrupted, return_exceptions=True)
    await asyncio.wait_for(client.stop(), 2.0)
    assert client._writer is None and writer.closes >= 1
