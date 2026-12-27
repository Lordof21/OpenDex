"""An encoder that ends the scrcpy server's whole process (exit code 134) instead of refusing: Exynos phones at `configure`, a Qualcomm one
on Android 16 (Android-Dex issues #112, #183, #253, #285). Every window asked the same encoder again and died the same way."""
import asyncio
import contextlib
import re
from types import SimpleNamespace

import pytest

from app.config import Settings
from app.events import EventBus
from app.streams.broadcaster import BroadcasterRegistry
from app.windows import codec_choice
from app.windows.scrcpy_launcher import ScrcpyServer
from app.windows.session_reconfigure import SessionReconfigurer
from app.windows.spawn_profile import bring_up_server

LIST = """[server] INFO: List of video encoders:
    --video-codec=h264 --video-encoder=c2.exynos.h264.encoder   (hw) [vendor]
    --video-codec=h264 --video-encoder=OMX.Exynos.AVC.Encoder   (hw) [vendor] (alias for c2.exynos.h264.encoder)
    --video-codec=h264 --video-encoder=c2.android.avc.encoder   (sw)
    --video-codec=h265 --video-encoder=c2.exynos.hevc.encoder   (hw) [vendor]
    --video-codec=h265 --video-encoder=c2.android.hevc.encoder  (sw)
"""
DEFAULT = {"h264": "c2.exynos.h264.encoder", "h265": "c2.exynos.hevc.encoder"}
SESSION = bytes([0x80, 0, 0, 0]) + (1280).to_bytes(4, "big") + (720).to_bytes(4, "big")


@pytest.fixture(autouse=True)
def _fresh():
    def reset():
        codec_choice.reset()
        with contextlib.suppress(ImportError):
            from app.windows import encoder_rescue
            encoder_rescue.forget()

    reset()
    yield
    reset()


class _Process:
    def __init__(self):
        self.returncode = None
        self.ended = asyncio.Event()
        self.stdout = asyncio.StreamReader()

    def end(self, code):
        if self.returncode is None:
            self.returncode = code
            self.stdout.feed_eof()
            self.ended.set()

    def terminate(self):
        self.end(-15)

    kill = terminate

    async def wait(self):
        await self.ended.wait()
        return self.returncode


class _Phone:
    """adb and a scrcpy server that really listens. ``crash``: the encoders that take its process down, ``code``: with which exit code."""

    def __init__(self, crash, code=134):
        self.crash, self.code = set(crash), code
        self.asked, self.servers, self.listed = [], [], 0

    async def push(self, *a, **k): ...
    async def forward_remove(self, *a, **k): ...

    async def forward(self, port, socket_name, serial=None):
        self.port = port

    async def shell(self, command, serial=None, timeout_s=20.0):
        if "list_encoders=true" in command:
            self.listed += 1
            return LIST
        return ""

    async def spawn_shell(self, command, serial=None):
        codec = re.search(r"video_codec=(\S+)", command).group(1)
        named = re.search(r"video_encoder=(\S+)", command)
        encoder = named.group(1) if named else DEFAULT[codec]
        self.asked.append(encoder)
        process, connections = _Process(), []

        async def accept(reader, writer):
            connections.append(writer)
            if len(connections) == 1:
                writer.write(b"\0" + b"phone".ljust(64, b"\0"))
            if len(connections) < 2:
                return
            video = connections[0]
            video.write(codec.encode().ljust(4, b"\0"))
            if encoder in self.crash:
                for w in connections:
                    w.close()
                await asyncio.sleep(0.02)                  # the shell reports a moment later
                process.end(self.code)
            else:
                video.write(SESSION)

        self.servers.append(await asyncio.start_server(accept, "127.0.0.1", self.port))
        return process

    async def open_window(self):
        server = ScrcpyServer(self, Settings(), "SER")
        try:
            sockets = await bring_up_server(server, lambda: server.spawn(new_display="1280x720", dpi=160, video_codec="auto"))
            assert sockets.video_meta.width == 1280
            return True
        except Exception:
            return False
        finally:
            for w in (server.sockets.video if server.sockets else ())[1:]:
                w.close()
            for s in self.servers:
                s.close()


async def test_the_next_encoder_is_asked_when_one_takes_the_server_down():
    phone = _Phone(crash=["c2.exynos.hevc.encoder"])
    assert await phone.open_window()
    assert phone.asked == ["c2.exynos.hevc.encoder", "c2.exynos.h264.encoder"]        # hardware first, in the other codec


async def test_software_is_the_last_resort_and_the_next_window_does_not_crash_first():
    phone = _Phone(crash=["c2.exynos.hevc.encoder", "c2.exynos.h264.encoder"])
    assert await phone.open_window()
    assert phone.asked[2:] == ["c2.android.avc.encoder"]
    assert await phone.open_window()
    assert phone.asked[3:] == ["c2.android.avc.encoder"] and phone.listed == 1


async def test_a_phone_whose_encoders_all_crash_is_tried_once_each():
    phone = _Phone(crash=[*DEFAULT.values(), "c2.android.avc.encoder", "c2.android.hevc.encoder"])
    assert not await phone.open_window()
    assert len(phone.asked) == 4


@pytest.mark.parametrize("code", [1, 255])
async def test_an_exception_or_a_lost_link_strikes_no_encoder_off(code):
    """Too many windows for the phone's encoder ends with an exception (code 1), a pulled cable with 1 or 255: the encoder is fine."""
    phone = _Phone(crash=["c2.exynos.hevc.encoder"], code=code)
    assert not await phone.open_window()
    phone.crash.clear()
    assert await phone.open_window()
    assert phone.asked == ["c2.exynos.hevc.encoder"] * 2


async def test_a_crash_after_the_handshake_rebuilds_the_window_with_another_encoder():
    """Galaxy A15 (#285): the session packet arrives, then nothing but the end of the process."""
    video, rebuilt, gone = asyncio.StreamReader(), [], []
    phone = _Phone(crash=[])
    server = ScrcpyServer(phone, Settings(), "SER")
    command = lambda s: s._build_command(control=True, send_frame_meta=True, video=True, audio=False, max_size=0, video_bit_rate=1,  # noqa: E731
                                         max_fps=60, audio_codec="raw", new_display="1280x720", dpi=160)
    command(server)
    server._process = process = _Process()
    server._sockets = SimpleNamespace(video=(video, None), audio=None, control=None)
    session = SimpleNamespace(
        state=SimpleNamespace(window_id="w1", package="com.app", frozen=False, workspace_id=None, handoff_to_phone=False),
        server=server, control=None, stream_w=1280, stream_h=720, target_display_w=1280, target_display_h=720, pump_task=None,
    )

    async def rebuild(window_id):
        rebuilt.append(command(ScrcpyServer(phone, Settings(), "SER")))

    async def ended(s):
        gone.append(s)

    reconfigure = SessionReconfigurer(
        phone, Settings(), EventBus(), BroadcasterRegistry(), {"w1": session},
        serial_getter=lambda: "SER", profile_getter=lambda: None, android_id_getter=lambda: None, on_window_pump_ended=ended,
    )
    reconfigure.rebuild_window = rebuild
    reconfigure.start_video_pump(session)
    video.feed_eof()
    process.end(134)
    await asyncio.wait_for(session.pump_task, 5)
    await asyncio.sleep(0.05)
    assert not gone and len(rebuilt) == 1                    # not taken for a window that somebody closed on the phone
    assert "video_codec=h264" in rebuilt[0] and "video_encoder=c2.exynos.h264.encoder" in rebuilt[0]
