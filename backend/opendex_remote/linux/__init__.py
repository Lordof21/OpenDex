"""Linux: X11 with everything, Wayland with what its portals allow. Nothing outside of this folder
imports from it but system.py and chain.py, and its modules can be imported anywhere: the libraries
are loaded only when a part is made."""
import os


def is_wayland() -> bool:
    return bool(os.environ.get("WAYLAND_DISPLAY")) or os.environ.get("XDG_SESSION_TYPE") == "wayland"
