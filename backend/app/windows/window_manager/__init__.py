"""Window orchestration.

One scrcpy server instance per window (own scid, own virtual display via
``new_display``), plus the shared session audio owned by
:class:`~app.streams.audio_stream.SessionAudio`.

This package is the composition root and public API surface for window
lifecycle (open/close/bind): manager.py wires the collaborators, the mixins
(opening, closing, parking, resizing, healing, workspace) hold the methods — the actual heavy logic for the other lifecycle
concerns lives in sibling modules this class composes:
  * session_reconfigure.py — freeze/unfreeze/resize, the video pump
  * budget_reallocator.py  — visibility/focus-driven FPS budget, quality settings
  * handoff_manager.py     — PC<->phone handoff/reclaim, focus watchdog
  * window_lifecycle_coordinator.py — AppLock wait + Stealth DPI + task migration

Every public method above delegates to the matching composed object while
holding ``self._lock`` for the duration of the call.

Concurrency: every public method that touches a window's lifecycle (open,
close, freeze, unfreeze, resize, visibility/focus reallocation) acquires
``self._lock`` exactly once. This is not incidental — it fixes a real crash:
opening two windows in quick succession (each independently triggering an
auto-resize when the "gerçek çözünürlük" setting is on) used to run their
freeze+unfreeze cycles concurrently, since only ``open_window`` was ever
guarded. Two encoder teardown/setup sequences interleaving could transiently
ask the device for more simultaneous MediaCodec sessions than its hardware
limit — observed on a real device as the scrcpy server process dying with a
bare "Aborted" (a native abort, not a clean Java exception). Serializing
every lifecycle operation through one lock guarantees the device never sees
more than one in-flight open/close/reconfigure at a time, regardless of how
many concurrent HTTP requests the frontend fires.
"""
from .manager import WindowManager
from .session import EncoderLimitError, UnsupportedDeviceError, WindowSession

__all__ = ["EncoderLimitError", "UnsupportedDeviceError", "WindowManager", "WindowSession"]
