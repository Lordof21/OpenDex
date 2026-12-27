"""What a Linux PC does with itself, and with a file, a text or a link that has come from the phone."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

from .. import posix
from .bus import SESSION, Bus, BusError, Login

_TOOLS = (("wl-copy",), ("xclip", "-selection", "clipboard"), ("xsel", "--clipboard", "--input"))


class LinuxSwitch:
    def __init__(self, login: Login) -> None:
        self._login = login

    def can_sleep(self) -> bool:
        return self._login.can_sleep

    def lock(self) -> bool:
        return self._login.lock()

    def sleep(self) -> bool:
        return self._login.sleep()


class LinuxExplorer:
    def __init__(self, bus: Bus) -> None:
        self._bus = bus

    def downloads(self) -> Path:
        config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
        try:
            said = (config / "user-dirs.dirs").read_text("utf-8")
        except (OSError, UnicodeDecodeError):
            said = ""
        return downloads(said, Path.home())

    def mark(self, file: Path) -> None:
        """No desktop asks for such a mark. What has come is no program: that takes a mode of its own."""

    def show(self, file: Path) -> None:
        try:
            self._bus.ask(SESSION, "org.freedesktop.FileManager1", "/org/freedesktop/FileManager1",
                          "org.freedesktop.FileManager1", "ShowItems", "ass", [file.as_uri()], "")
        except (BusError, TimeoutError):
            posix.start("xdg-open", str(file.parent))

    def open(self, link: str) -> None:
        """In the user's own browser. The caller has seen to it that it is a web address."""
        posix.start("xdg-open", link)

    def copy(self, text: str) -> None:
        """A clipboard belongs to a program with a window: OpenDeX's, or one made for this."""
        if posix.shell_copy(text):
            return
        for tool in _TOOLS:
            if shutil.which(tool[0]) is None:
                continue
            try:
                done = subprocess.run(tool, input=text.encode("utf-8", "replace"), timeout=posix.TOOL_S,
                                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except (subprocess.TimeoutExpired, OSError):
                continue                       # the next one may do
            if done.returncode == 0:
                return
        raise OSError("nobody takes the text")


def downloads(said: str, home: Path) -> Path:
    """The user's language and wishes decide what the folder is called."""
    found = re.search(r'^\s*XDG_DOWNLOAD_DIR="(.*)"\s*$', said, re.MULTILINE)
    place = Path(found.group(1).replace("$HOME", str(home), 1)) if found else home / "Downloads"
    return place if place.is_absolute() and place != home else home / "Downloads"
