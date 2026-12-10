"""Nobody at the PC: the video pumps stop reading (the phone's encoder stalls on its socket) and a key frame brings the
picture back. Nothing on the phone is stopped."""
from __future__ import annotations

import asyncio
import struct
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.windows.session_reconfigure import SessionReconfigurer


def _reconfigurer(sessions=None):
    return SessionReconfigurer(
        MagicMock(), MagicMock(), MagicMock(), MagicMock(), sessions or {},
        serial_getter=lambda: "S", profile_getter=lambda: None, android_id_getter=lambda: "a",
    )


@pytest.mark.asyncio
async def test_a_key_frame_is_asked_for_each_window_on_the_way_back():
    r = _reconfigurer({"w1": MagicMock(), "w2": MagicMock()})
    r.request_keyframe = MagicMock(return_value=True)
    await r.set_away(True)
    await r.set_away(True)                                    # twice is once
    assert not r._present.is_set()
    r.request_keyframe.assert_not_called()
    await r.set_away(False)
    assert r._present.is_set()
    assert [c.args for c in r.request_keyframe.call_args_list] == [("w1", "away_end"), ("w2", "away_end")]
    r.request_keyframe.reset_mock()
    await r.set_away(False)
    r.request_keyframe.assert_not_called()                    # nothing was paused


@pytest.mark.asyncio
async def test_a_paused_pump_takes_nothing_more_from_the_socket():
    reader = asyncio.StreamReader()
    for pts in (1, 2, 3):
        reader.feed_data(struct.pack("!QI", pts, 2) + b"xy")
    reader.feed_eof()
    session = MagicMock()
    session.state.window_id = "w1"
    session.server.sockets.video = (reader, None)
    r = _reconfigurer({"w1": session})
    broadcaster = r._broadcasters.get_or_create.return_value
    broadcaster.broadcast = AsyncMock()
    r._died_with_link = AsyncMock(return_value=True)          # the end of the stream is not this test's business
    r.request_keyframe = MagicMock(return_value=True)

    await r.set_away(True)
    r.start_video_pump(session)
    await asyncio.sleep(0.05)
    assert broadcaster.broadcast.await_count == 1 and not session.pump_task.done()
    await r.set_away(False)
    await asyncio.wait_for(session.pump_task, 1)
    assert broadcaster.broadcast.await_count == 3
