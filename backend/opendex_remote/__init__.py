"""The remote control process: the only part of OpenDeX that talks to the phone app.

It runs beside the backend, in the user's session, and goes on when the backend is closed. From
`app` it may import only `app.version`, `app.config` (paths) and `app.storage.private_file`.
"""
import platform
import sys

from app.version import APP_VERSION

__version__ = APP_VERSION


def runs_here() -> bool:
    """Whether there is a remote control process for this system. The wireless line and the encoder
    come as finished libraries: for a Mac with Apple silicon from macOS 14 on, for Linux on x86-64."""
    if sys.platform == "win32":
        return True
    if sys.platform == "darwin":
        major = platform.mac_ver()[0].partition(".")[0]
        return platform.machine() == "arm64" and major.isdigit() and int(major) >= 14
    return sys.platform.startswith("linux") and platform.machine() == "x86_64"
