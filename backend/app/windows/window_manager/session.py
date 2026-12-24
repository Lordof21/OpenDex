"""One open window: its state, its scrcpy server, and the errors opening one can raise."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any

from ...schemas import (
    WindowHandle,
    WindowState,
)
from ..scrcpy_launcher import ControlSocket, ScrcpyServer



# Android 10+ restricts activity starts on virtual displays; scrcpy's TRUSTED
# display + shell context lifts it. Below API 29
# there is no pre-check API and starts raise SecurityException — we refuse with
# an actionable error instead of letting the user hit a raw crash.
MIN_API_FOR_VIRTUAL_DISPLAY_LAUNCH = 29

DEFAULT_DISPLAY_W = 1280
DEFAULT_DISPLAY_H = 720


class EncoderLimitError(RuntimeError):
    """All hardware encoder sessions are in use — close/minimize a window first."""


class UnsupportedDeviceError(RuntimeError):
    pass


@dataclass
class WindowSession:
    state: WindowState
    server: ScrcpyServer
    pump_task: asyncio.Task | None = None
    target_display_w: int = DEFAULT_DISPLAY_W  # Requested virtual display width (Android VD size)
    target_display_h: int = DEFAULT_DISPLAY_H  # Requested virtual display height (Android VD size)
    stream_w: int = DEFAULT_DISPLAY_W          # Negotiated video stream width (max_size scaled)
    stream_h: int = DEFAULT_DISPLAY_H          # Negotiated video stream height (max_size scaled)
    # "Sticky" per-session — freeze/unfreeze (budget reallocation, minimize
    # restore) must reuse whatever dpi a resize last set, not silently revert
    # to the phone default. Set properly whenever the session is constructed.
    dpi: int = 0
    # Same stickiness for encoder quality (the Settings panel). Read once
    # from the persisted ProjectSettings when the session is created/last
    # explicitly updated, then reused on every ordinary freeze/unfreeze
    # (minimize-restore, resize) — a trivial minimize should not need a DB
    # round-trip, and it must not silently drift back to some other default.
    max_fps: int = 0
    video_bit_rate: int = 0
    max_size: int = 0
    # Uygulama kilidi: "Tekrar dene" her seferinde `applock_gen`'i artırır → eski bekleyici
    # sessizce çıkar. `lifecycle_task`/`applock_task` eskiden başıboştu; pencere kapanırken İPTAL edilirler
    # (kapanmış pencere için yanlış "kilit açıldı" bildirimi yayınlanmasın).
    applock_gen: int = 0
    lifecycle_task: asyncio.Task | None = None
    applock_task: asyncio.Task | None = None
    # The app lock as the user sees it on this window: None (no lock) | "waiting" | "cancelled" | "timeout". One truth for whoever
    # announces it (the waiter, AppLockWatcher). While it is set the app is legitimately missing from the window's display:
    # AppPresence must not read that as "closed on the phone", and a click must not start the app again.
    applock: str | None = None
    applock_waiters: int = 0                   # running wait_for_app_lock_unlock calls (open, notification, "ask again")
    # Its task is on the way between its own display and the Workspace (TaskTeleporter): until the move is booked the session still names
    # the display the task has left, so AppPresence must not look for it there.
    teleporting: bool = False
    # When this window's server was last asked for a keyframe (monotonic; SessionReconfigurer.request_keyframe).
    keyframe_requested_at: float = float("-inf")
    # The app locks the display orientation: a landscape resize comes back rotated (see SessionReconfigurer._resolve_resize_ack).
    rotates_on_resize: bool = False
    # Set while the window's app stands on the PHONE after a pre-landing resized this window's display to the phone's own
    # size and density (handoff_manager.Landing): what the display has to return to before the app comes back.
    landing: Any = None
    # The user closed this window (window_manager.close_window): from that instant it is not listed, never reused by an
    # open, never healed — whatever the teardown behind it is still waiting for (the device lock, a stuck adb call).
    closing: bool = False
    # The in-place rebuild of this window after a link drop (heal_links), so closing it can abort the rebuild.
    heal_task: asyncio.Task | None = None

    def handle(self, **extra: Any) -> WindowHandle:
        """The window as the frontend sees it. An Eco member's stream lives on the ANCHOR (state.ws_url);
        /ws/video/{member_id} does not exist for it."""
        return WindowHandle(
            window_id=self.state.window_id,
            package=self.state.package,
            ws_url=self.state.ws_url or f"/ws/video/{self.state.window_id}",
            display_w=self.stream_w,
            display_h=self.stream_h,
            **extra,
        )

    @property
    def display_w(self) -> int:
        """Negotiated video stream width used for touch coordinate injection."""
        return self.stream_w

    @property
    def display_h(self) -> int:
        """Negotiated video stream height used for touch coordinate injection."""
        return self.stream_h

    @property
    def control(self) -> ControlSocket | None:
        return self.server.sockets.control if self.server.sockets else None
