"""An encoder that accepts a size and then stays silent (Android-Dex issue #201: 728x1280 on a Kirin 990). scrcpy confirms the resize
before the encoder has produced anything, so nothing else notices: the window would stay black for good."""
import asyncio
import time
from types import SimpleNamespace

import pytest

from app.config import Settings
from app.events import EventBus
from app.streams.broadcaster import BroadcasterRegistry
from app.windows import display_limits
from app.windows.scrcpy_launcher import ScrcpyServer, serialize_reset_video
from app.windows.session_reconfigure import SessionReconfigurer

SILENCE_S = 0.05


def session_packet(w, h):
    return bytes([0x80, 0, 0, 1]) + w.to_bytes(4, "big") + h.to_bytes(4, "big")


def frame():
    return (1 << 61).to_bytes(8, "big") + (4).to_bytes(4, "big") + b"\0\0\0\1"


class _Phone:
    """One window: its video socket, its control socket, and the server that would be started next."""

    def __init__(self, w=728, h=1280):
        self.video = asyncio.StreamReader()
        self.sent, self.rebuilt = [], []
        self.session = SimpleNamespace(
            state=SimpleNamespace(window_id="w1", package="com.app", frozen=False, workspace_id=None, handoff_to_phone=False),
            server=SimpleNamespace(sockets=SimpleNamespace(video=(self.video, None)), is_alive=True, supports=lambda f: False),
            control=SimpleNamespace(send=self._send), stream_w=w, stream_h=h, target_display_w=w, target_display_h=h,
            rotates_on_resize=False, pump_task=None,
        )
        self.sessions = {"w1": self.session}
        self.reconfigure = SessionReconfigurer(
            None, Settings(), EventBus(), BroadcasterRegistry(), self.sessions,
            serial_getter=lambda: "SER", profile_getter=lambda: None, android_id_getter=lambda: None,
        )
        if hasattr(self.reconfigure, "_first_frame"):
            self.reconfigure._first_frame.TIMEOUT_S = SILENCE_S
        self.reconfigure.rebuild_window = self._rebuild
        self.reconfigure.start_video_pump(self.session)

    async def _send(self, payload):
        self.sent.append(payload)

    async def _rebuild(self, window_id):
        self.rebuilt.append(self.command())

    def command(self):
        server = ScrcpyServer(None, Settings(), "SER")
        return server._build_command(control=True, send_frame_meta=True, video=True, audio=False, max_size=0, video_bit_rate=1,
                                     max_fps=60, audio_codec="raw", new_display="728x1280", dpi=160)

    async def close(self):
        self.sessions.clear()
        self.video.feed_eof()
        await self.session.pump_task


@pytest.fixture
async def phone():
    getattr(display_limits, "forget_encoder", lambda: None)()
    p = _Phone()
    yield p
    await p.close()
    getattr(display_limits, "forget_encoder", lambda: None)()


async def _until(condition, timeout=1.0):
    end = time.monotonic() + timeout
    while not condition() and time.monotonic() < end:
        await asyncio.sleep(0.005)


async def test_a_confirmed_resize_without_a_picture_restarts_the_encoder_then_rebuilds_at_a_multiple_of_16(phone):
    phone.video.feed_data(frame())                          # the window worked …
    await asyncio.sleep(0.01)
    phone.video.feed_data(session_packet(728, 1280))        # … the resize is confirmed, and then nothing comes
    await _until(lambda: phone.rebuilt)
    assert phone.sent == [serialize_reset_video()]
    assert len(phone.rebuilt) == 1 and "min_size_alignment=16" in phone.rebuilt[0]


async def test_a_window_that_opens_black_is_helped_too(phone):
    await _until(lambda: phone.sent)
    assert phone.sent == [serialize_reset_video()]


async def test_a_phone_that_cannot_be_helped_is_not_restarted_for_ever(phone):
    for _ in range(8):                                      # every restart is confirmed again, none brings a picture
        phone.video.feed_data(session_packet(728, 1280))
        await asyncio.sleep(SILENCE_S * 1.5)
    assert len(phone.sent) == 1 and len(phone.rebuilt) == 1


async def test_a_working_encoder_is_left_alone(phone):
    for _ in range(6):
        phone.video.feed_data(session_packet(728, 1280) + frame())
        await asyncio.sleep(SILENCE_S * 0.6)
    await asyncio.sleep(SILENCE_S * 2)
    assert phone.sent == [] and phone.rebuilt == [] and "min_size_alignment" not in phone.command()


async def test_a_minimized_window_and_an_absent_user_are_not_silence(phone):
    phone.session.state.frozen = True
    await asyncio.sleep(SILENCE_S * 3)
    assert phone.sent == []
    phone.session.state.frozen = False
    await phone.reconfigure.set_away(True)                  # nobody reads the pictures: none can arrive
    phone.video.feed_data(session_packet(728, 1280))
    await asyncio.sleep(SILENCE_S * 3)
    assert phone.sent == [] and phone.rebuilt == []


async def test_a_size_that_already_fits_is_not_blamed():
    getattr(display_limits, "forget_encoder", lambda: None)()
    phone = _Phone(720, 1280)
    await _until(lambda: phone.rebuilt)
    assert len(phone.rebuilt) == 1 and "min_size_alignment" not in phone.rebuilt[0]
    await phone.close()
