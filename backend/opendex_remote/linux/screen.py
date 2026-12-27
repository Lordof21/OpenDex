"""The frames of a Linux screen for the live picture (picture_memory.py): from X itself, or under
Wayland from PipeWire, with a small program of GStreamer in between."""
from __future__ import annotations

import ctypes
import os
import subprocess
import sys
from typing import TYPE_CHECKING, Any, cast

from ..picture_memory import Origin, fill
from ..protocol import Rect

if TYPE_CHECKING:
    from av.video.frame import VideoFrame

FAMILIES = ("nvenc", "x264")
FPS = 60


def origin(job: dict[str, Any]) -> Origin | None:
    """What the phone wants to see. None when it is gone."""
    rect = cast(Rect, tuple(job["rect"]))
    if job["stream"]:
        return Origin(1.0, lambda: rect, lambda size: PipeWireGrabber(job["stream"], size))
    number = job["window"]
    if not number:
        return Origin(1.0, lambda: rect, lambda size: X11Grabber(0, rect, size))
    from .x11 import X11

    x11 = X11()
    window = x11.window(number)
    if x11.rect(window) is None:
        return None
    return Origin(1.0, lambda: x11.rect(window) or rect,
                  lambda size: X11Grabber(number, x11.rect(window) or rect, size))


class X11Grabber:
    """FFmpeg's own. It has a frame ready sixty times a second whether something moves or not, so one
    that is the same as the last is left out here."""

    def __init__(self, window: int, rect: Rect, size: tuple[int, int]) -> None:
        import av
        from av.video.reformatter import VideoReformatter

        self._size = size
        self._turn = VideoReformatter()
        self._last = b""
        display = os.environ.get("DISPLAY", ":0")
        options = {"framerate": str(FPS), "draw_mouse": "0",
                   "video_size": f"{rect[2] - rect[0]}x{rect[3] - rect[1]}"}
        if window:
            options["window_id"] = str(window)
        else:
            options |= {"grab_x": str(rect[0]), "grab_y": str(rect[1])}
        self._frames = av.open(display, format="x11grab", options=options).decode(video=0)

    def pull(self) -> VideoFrame:
        from av.error import EOFError as Ended

        for frame in self._frames:
            pixels = bytes(frame.planes[0])
            if pixels != self._last:
                self._last = pixels
                width, height = self._size
                return self._turn.reformat(frame, width, height, "nv12", dst_colorspace="ITU601")
        raise Ended(0, "the screen is gone")


def pipeline(stream: int, size: tuple[int, int]) -> list[str]:
    """Frames of one size, one after the other, on standard output. PipeWire has a new one only when
    something has changed."""
    width, height = size
    return [
        "gst-launch-1.0", "-q", "pipewiresrc", f"path={stream}", "do-timestamp=true", "!",
        "queue", "leaky=downstream", "max-size-buffers=1", "!", "videoconvert", "!", "videoscale", "!",
        f"video/x-raw,format=NV12,width={width},height={height},colorimetry=bt601", "!",
        "fdsink", "fd=1", "sync=false",
    ]


# Looked up here: between fork and exec of a program with threads nothing may be loaded any more.
_prctl = getattr(ctypes.CDLL(None), "prctl", None) if sys.platform == "linux" else None


def _end_with_me() -> None:
    """The process of a picture is killed, not asked, and has no time to end others."""
    dies_with_parent, kill = 1, 9
    if _prctl is not None:
        _prctl(dies_with_parent, kill)


class PipeWireGrabber:
    def __init__(self, stream: int, size: tuple[int, int]) -> None:
        self._size = size
        self._bytes = size[0] * size[1] * 3 // 2
        self._program = subprocess.Popen(
            pipeline(stream, size), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, bufsize=self._bytes, preexec_fn=_end_with_me)

    def __del__(self) -> None:
        if hasattr(self, "_program"):
            self._program.kill()
            self._program.wait()

    def pull(self) -> VideoFrame:
        from av.error import EOFError as Ended
        from av.video.frame import VideoFrame

        assert self._program.stdout is not None
        data = memoryview(self._program.stdout.read(self._bytes))
        if len(data) < self._bytes:
            raise Ended(0, "the desktop has ended the stream")
        width, height = self._size
        frame = VideoFrame(width, height, "nv12")
        fill(frame.planes[0], data[:width * height], width, width, height)
        fill(frame.planes[1], data[width * height:], width, width, height // 2)
        return frame
