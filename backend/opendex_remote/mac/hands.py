"""What a Mac does with itself, and with a file, a text or a link that has come from the phone."""
from __future__ import annotations

import ctypes
import time
from pathlib import Path

from .. import posix

_LOGIN = "/System/Library/PrivateFrameworks/login.framework/login"


class MacSwitch:
    def can_sleep(self) -> bool:
        return True

    def lock(self) -> bool:
        """What the menu's "Lock Screen" calls. Should it go one day, a display that is switched off
        locks as well, unless the user has allowed some time for that."""
        try:
            return int(ctypes.CDLL(_LOGIN).SACLockScreenImmediate()) == 0
        except (OSError, AttributeError):
            posix.run("/usr/bin/pmset", "displaysleepnow")
            return True

    def sleep(self) -> bool:
        return bool(posix.run("/usr/bin/pmset", "sleepnow"))


class MacExplorer:
    def downloads(self) -> Path:
        return Path.home() / "Downloads"

    def mark(self, file: Path) -> None:
        """"From the internet": Gatekeeper then asks before it is run for the first time."""
        posix.run("/usr/bin/xattr", "-w", "com.apple.quarantine",
                  f"0083;{int(time.time()):08x};OpenDeX;", str(file))

    def show(self, file: Path) -> None:
        posix.start("/usr/bin/open", "-R", str(file))

    def open(self, link: str) -> None:
        """In the user's own browser. The caller has seen to it that it is a web address."""
        posix.start("/usr/bin/open", link)

    def copy(self, text: str) -> None:
        from AppKit import NSPasteboard

        board = NSPasteboard.generalPasteboard()
        board.clearContents()
        if not board.setString_forType_(text, "public.utf8-plain-text"):
            raise OSError("the pasteboard took nothing")
