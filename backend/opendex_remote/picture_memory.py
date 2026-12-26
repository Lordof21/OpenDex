"""The live picture where frames come through the PC's memory: macOS and Linux. The bookkeeping, and
everything that the other process sees, is chain.py's."""
from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any, NamedTuple, Protocol, cast

from .chain import Encoder, Shot, Way, fitted, now_us
from .protocol import Rect

if TYPE_CHECKING:
    from av.video.codeccontext import VideoCodecContext
    from av.video.frame import VideoFrame

OPTIONS = {
    "nvenc": {"preset": "p2", "tune": "ull", "rc": "cbr", "delay": "0", "zerolatency": "1",
              "forced-idr": "1"},
    "videotoolbox": {"realtime": "1"},
    "x264": {"preset": "superfast", "tune": "zerolatency", "forced-idr": "1"},
}
NEVER = 36_000                                 # frames: a key frame only when somebody asks


class Grabber(Protocol):
    """Where the frames come from."""

    def pull(self) -> VideoFrame:
        """Waits for the next one that differs from the last. Raises av's EOFError at the end."""
        ...


class Origin(NamedTuple):
    """One thing that can be looked at."""

    scale: float                               # pixels of the picture for one of the desktop's units
    locate: Callable[[], Rect]                 # where it is now, in the desktop's units
    open: Callable[[tuple[int, int]], Grabber]


def ways(job: dict[str, Any], families: tuple[str, ...]) -> list[Way]:
    """The best codec first, and in each the encoder that worked last time."""
    order = sorted(families, key=lambda family: family != job["family"])
    return [Way("", 0, codec, family) for codec in job["codecs"] for family in order
            if (codec, family) != ("hevc", "x264")]      # the processor is too slow for that


class MemoryPicture(Encoder):
    def __init__(self, way: Way, job: dict[str, Any], origin: Origin) -> None:
        import av
        from av.codec.context import Flags

        left, top, right, bottom = origin.locate()
        real = (0, 0, round((right - left) * origin.scale), round((bottom - top) * origin.scale))
        # Four and not two: then a row of the picture has no filling at its end, whoever writes it.
        width, height = fitted(real, (job["w"], job["h"]))
        size = max(4, width & ~3), height
        name = "libx264" if way.family == "x264" else f"{way.codec}_{way.family}"
        codec = cast("VideoCodecContext", av.CodecContext.create(name, "w"))
        codec.width, codec.height = size
        codec.pix_fmt = "nv12"
        codec.framerate = 60
        codec.max_b_frames = 0
        codec.gop_size = -1 if way.family == "nvenc" else NEVER
        codec.flags |= Flags.low_delay
        # As from Windows: BT.601, 16 to 235, seen as BT.709.
        codec.colorspace, codec.color_range = 6, 1
        codec.color_primaries, codec.color_trc = 1, 1
        codec.options = dict(OPTIONS[way.family])
        super().__init__(way, codec, size, job["rate"])
        self._locate = origin.locate
        self._grabber = origin.open(size)

    def pull(self) -> Shot:
        frame = self._grabber.pull()
        return Shot(frame, self._locate(), now_us())


def fill(plane: Any, source: memoryview, stride: int, width: int, height: int) -> None:
    """Copies one plane of a picture into FFmpeg's, whose rows may be longer or shorter."""
    room = plane.line_size
    if room == stride:
        plane.update(bytes(source[:stride * height]).ljust(plane.buffer_size, b"\0"))
        return
    target = memoryview(plane)
    for row in range(height):
        target[row * room:row * room + width] = source[row * stride:row * stride + width]
