"""Pictures of a Mac's screen, by ScreenCaptureKit: frames for the live one (picture_memory.py) and
the still ones of the list. macOS scales them itself, and sends a frame only when something changed."""
from __future__ import annotations

import ctypes
import functools
import logging
import queue
import threading
import weakref
from typing import TYPE_CHECKING, Any

from ..picture_memory import Origin, fill
from ..pictures import QUALITY, packed, small_size
from ..protocol import Rect
from . import seen

if TYPE_CHECKING:
    from av.video.frame import VideoFrame

log = logging.getLogger(__name__)

FAMILIES = ("videotoolbox",)
FPS = 60
ANSWER_S = 1.5
_NV12 = 0x3432_3076                              # '420v'
_SCREEN = 0                                      # SCStreamOutputTypeScreen
_READ_ONLY = 1                                   # kCVPixelBufferLock_ReadOnly
_BT601 = "ITU_R_601_4"


def origin(job: dict[str, Any]) -> Origin | None:
    """What the phone wants to see. None when it is gone, or when the user has not allowed it."""
    from Quartz import CGMainDisplayID

    CGMainDisplayID()                            # opens the line to the window server
    number, rect = job["window"], tuple(job["rect"])
    if number:
        def where() -> Rect:
            there = seen.one(number)
            return there.rect if there else rect

        make = _filter(number, rect)
        locate = where
    else:
        make = _filter(0, tuple(job["monitor"]))
        locate = lambda: rect  # noqa: E731
    if make is None:
        return None
    part = None if number or rect == tuple(job["monitor"]) else (rect, tuple(job["monitor"]))
    return Origin(float(make.pointPixelScale()), locate, lambda size: Stream(make, size, part))


def _content() -> Any:
    """What there is to capture; None without the permission."""
    from ScreenCaptureKit import SCShareableContent

    answer: queue.SimpleQueue[Any] = queue.SimpleQueue()

    def told(content: Any, error: Any) -> None:
        if error is not None:
            log.info("no content of the screen: %s", error.code())
        answer.put(content)

    ask = SCShareableContent.getShareableContentExcludingDesktopWindows_onScreenWindowsOnly_completionHandler_  # noqa: E501
    ask(False, True, told)
    try:
        return answer.get(timeout=ANSWER_S)
    except queue.Empty:
        return None


def _filter(number: int, monitor: Rect) -> Any:
    from Quartz import CGDisplayBounds
    from ScreenCaptureKit import SCContentFilter

    content = _content()
    if content is None:
        return None
    if number:
        window = next((one for one in content.windows() if one.windowID() == number), None)
        return window and SCContentFilter.alloc().initWithDesktopIndependentWindow_(window)
    displays = list(content.displays())
    if not displays:
        return None

    def is_there(display: Any) -> bool:
        at = CGDisplayBounds(display.displayID()).origin
        return (round(at.x), round(at.y)) == monitor[:2]

    display = next(filter(is_there, displays), displays[0])
    return SCContentFilter.alloc().initWithDisplay_excludingWindows_(display, [])


def _configuration(size: tuple[int, int], form: int | None = None) -> Any:
    from ScreenCaptureKit import SCStreamConfiguration

    wish = SCStreamConfiguration.alloc().init()
    wish.setWidth_(size[0])
    wish.setHeight_(size[1])
    wish.setShowsCursor_(False)
    if form is not None:
        wish.setPixelFormat_(form)
    return wish


# --- the live one ---

class _CoreVideo:
    """By its plain functions: they give an address, and no object for each row of a picture."""

    def __init__(self) -> None:
        video = ctypes.CDLL("/System/Library/Frameworks/CoreVideo.framework/CoreVideo")
        thing, number = ctypes.c_void_p, ctypes.c_size_t
        for function, result, arguments in (
            (video.CVPixelBufferLockBaseAddress, ctypes.c_int32, (thing, ctypes.c_uint64)),
            (video.CVPixelBufferUnlockBaseAddress, ctypes.c_int32, (thing, ctypes.c_uint64)),
            (video.CVPixelBufferGetBaseAddressOfPlane, thing, (thing, number)),
            (video.CVPixelBufferGetBytesPerRowOfPlane, number, (thing, number)),
            (video.CVPixelBufferGetHeightOfPlane, number, (thing, number)),
        ):
            function.restype, function.argtypes = result, arguments
        self._video = video

    def copy(self, pixels: Any, frame: VideoFrame) -> None:
        import objc

        video, buffer = self._video, objc.pyobjc_id(pixels)
        if video.CVPixelBufferLockBaseAddress(buffer, _READ_ONLY):
            raise OSError("a picture that cannot be read")
        try:
            for plane in (0, 1):
                stride = video.CVPixelBufferGetBytesPerRowOfPlane(buffer, plane)
                height = video.CVPixelBufferGetHeightOfPlane(buffer, plane)
                start = video.CVPixelBufferGetBaseAddressOfPlane(buffer, plane)
                rows = memoryview((ctypes.c_ubyte * (stride * height)).from_address(start)).cast("B")
                fill(frame.planes[plane], rows, stride, frame.width, height)
        finally:
            video.CVPixelBufferUnlockBaseAddress(buffer, _READ_ONLY)


class Stream:
    """Keeps only the newest frame: whoever is slow gets no old ones."""

    def __init__(self, what: Any, size: tuple[int, int], part: tuple[Rect, Rect] | None) -> None:
        from CoreMedia import CMTimeMake
        from Quartz import CGRectMake
        from ScreenCaptureKit import SCStream

        self._size = size
        self._video = _CoreVideo()
        self._news = threading.Condition()
        self._newest: VideoFrame | None = None
        self._is_over = False
        wish = _configuration(size, _NV12)
        wish.setMinimumFrameInterval_(CMTimeMake(1, FPS))
        wish.setColorMatrix_(_BT601)
        wish.setQueueDepth_(4)
        if part is not None:
            (left, top, right, bottom), monitor = part
            wish.setSourceRect_(CGRectMake(
                left - monitor[0], top - monitor[1], right - left, bottom - top))
        self._ear = _ear(self)                   # ScreenCaptureKit does not hold on to it
        self._stream = SCStream.alloc().initWithFilter_configuration_delegate_(what, wish, self._ear)
        done, error = self._stream.addStreamOutput_type_sampleHandlerQueue_error_(
            self._ear, _SCREEN, None, None)
        if not done:
            raise OSError(f"no stream: {error}")
        me = weakref.ref(self)
        self._stream.startCaptureWithCompletionHandler_(lambda error: _started(me(), error))

    def __del__(self) -> None:
        if hasattr(self, "_stream"):
            self._stream.stopCaptureWithCompletionHandler_(None)

    def came(self, sample: Any) -> None:
        """A sample without pixels says that nothing has changed."""
        from av.video.frame import VideoFrame
        from CoreMedia import CMSampleBufferGetImageBuffer

        pixels = CMSampleBufferGetImageBuffer(sample)
        if pixels is None:
            return
        frame = VideoFrame(*self._size, "nv12")
        self._video.copy(pixels, frame)
        with self._news:
            self._newest = frame
            self._news.notify()

    def ended(self) -> None:
        with self._news:
            self._is_over = True
            self._news.notify()

    def pull(self) -> VideoFrame:
        from av.error import EOFError as Ended

        with self._news:
            self._news.wait_for(lambda: self._newest is not None or self._is_over)
            frame, self._newest = self._newest, None
        if frame is None:
            raise Ended(0, "the stream has ended")
        return frame


def _started(stream: Stream | None, error: Any) -> None:
    if error is not None and stream is not None:
        log.warning("no stream: %s", error.code())
        stream.ended()


@functools.cache
def _ear_class() -> Any:
    """Objective-C knows a class by its name, so there may be only one of it."""
    import objc
    from Foundation import NSObject

    protocols = [objc.protocolNamed(name) for name in ("SCStreamOutput", "SCStreamDelegate")]

    class Ear(NSObject, protocols=protocols):  # type: ignore[misc,call-arg]
        def stream_didOutputSampleBuffer_ofType_(self, _stream: Any, sample: Any, _kind: int) -> None:
            stream = self.owner()
            if stream is None:
                return
            try:
                stream.came(sample)
            except Exception:                    # it would end in the system's code, and be lost there
                log.exception("a frame")
                stream.ended()

        def stream_didStopWithError_(self, _stream: Any, _error: Any) -> None:
            stream = self.owner()
            if stream is not None:
                stream.ended()

    return Ear


def _ear(stream: Stream) -> Any:
    ear = _ear_class().alloc().init()
    ear.owner = weakref.ref(stream)              # a way that did not work has to let go of the screen
    return ear


# --- the ones that stand still ---

def still(number: int, width: int) -> bytes | None:
    """A JPEG of a window, or with 0 of the monitor with the pointer."""
    from PIL import Image
    from Quartz import (
        CGDataProviderCopyData, CGEventCreate, CGEventGetLocation, CGImageGetBytesPerRow,
        CGImageGetDataProvider, CGImageGetHeight, CGImageGetWidth,
    )
    from ScreenCaptureKit import SCScreenshotManager

    monitor: Rect = (0, 0, 0, 0)
    if not number:
        from .input import MacInput

        at = CGEventGetLocation(CGEventCreate(None))
        monitors = MacInput().monitors()
        monitor = next(((one.left, one.top, one.right, one.bottom) for one in monitors
                        if one.left <= at.x < one.right and one.top <= at.y < one.bottom), monitor)
    what = _filter(number, monitor)
    if not what:
        return None
    area = what.contentRect().size
    size = small_size((0, 0, round(area.width), round(area.height)), width)
    if size is None:
        return None
    answer: queue.SimpleQueue[Any] = queue.SimpleQueue()
    SCScreenshotManager.captureImageWithFilter_configuration_completionHandler_(
        what, _configuration(size), lambda image, _error: answer.put(image))
    try:
        image = answer.get(timeout=ANSWER_S)
    except queue.Empty:
        return None
    if image is None:
        return None
    pixels = bytes(CGDataProviderCopyData(CGImageGetDataProvider(image)))
    picture = Image.frombuffer(
        "RGB", (CGImageGetWidth(image), CGImageGetHeight(image)), pixels, "raw", "BGRX",
        CGImageGetBytesPerRow(image), 1)
    return packed(picture, "JPEG", quality=QUALITY)
