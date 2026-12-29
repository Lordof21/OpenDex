"""`python -m opendex_remote`: the remote control process."""
from __future__ import annotations

import asyncio
import ctypes
import logging
import signal
import sys
from collections.abc import Awaitable, Callable
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

from . import __version__, posix, runs_here, system
from .app import Remote
from .store import Store

log = logging.getLogger(__name__)

CRASHED = 3
LOG_FILE = Path.home() / ".opendex" / "logs" / "remote.log"
NO_PORT = 3


def main(until: Callable[[], Awaitable[object]] | None = None) -> int:
    """Runs until Ctrl+C, until there is nothing left to do, or until what `until` gives is over."""
    if "--version" in sys.argv:                # build_remote.py: was everything packed?
        print(__version__)
        return 0
    if not runs_here():
        print("There is no remote control process for this system.", file=sys.stderr)
        return 1
    if "--parts" in sys.argv:                  # build_remote.py: what is loaded only once a phone is here
        if sys.platform == "win32":
            from . import media

            media.load()
        return 0
    if sys.platform == "win32":
        prepare_process()
    if "--chain" in sys.argv:
        from . import chain

        chain.main()
    mutex = single_instance()
    if mutex is None:
        return 0
    setup_logging()
    if sys.platform == "darwin":
        from .mac.tray import beside_the_menu_bar      # the main thread belongs to AppKit there

        return beside_the_menu_bar(lambda: asyncio.run(_run(until)))
    return asyncio.run(_run(until))


async def _run(until: Callable[[], Awaitable[object]] | None) -> int:
    store = Store()
    store.load()
    remote = Remote(store, *system.parts())
    try:
        await remote.start()
    except OSError:
        log.error("no port is free")
        return NO_PORT
    log.info("started, version %s", __version__)
    if sys.platform.startswith("linux"):       # the end of the session, or a newer copy of us
        asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, remote.over.set)
    try:
        await (until or remote.over.wait)()
    finally:
        await remote.stop()
    return 0


def prepare_process() -> None:
    """First of all: a coordinate read before this is in a scaled pixel, and every one after it
    would be wrong."""
    per_monitor_v2, above_normal = -4, 0x8000
    user32 = ctypes.WinDLL("user32")
    user32.SetProcessDpiAwarenessContext.argtypes = (ctypes.c_void_p,)
    user32.SetProcessDpiAwarenessContext(per_monitor_v2)
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    kernel32.SetPriorityClass.argtypes = (ctypes.c_void_p, ctypes.c_uint32)
    kernel32.SetPriorityClass(kernel32.GetCurrentProcess(), above_normal)


def single_instance() -> Any | None:
    """A handle to keep while the process lives, or None while another one has it."""
    if sys.platform != "win32":
        return posix.single_instance(__version__)
    already_exists = 183
    kernel32: Any = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW.restype = ctypes.c_void_p
    kernel32.CreateMutexW.argtypes = (ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p)
    handle = kernel32.CreateMutexW(None, False, "Local\\OpenDeXRemote")
    return None if ctypes.get_last_error() == already_exists else handle


def setup_logging() -> None:
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(LOG_FILE, maxBytes=5 * 1024 * 1024, backupCount=2,
                                  encoding="utf-8")
    logging.basicConfig(
        level=logging.INFO, handlers=[handler],
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )


def run() -> int:
    """`CRASHED` is what OpenDeX starts it again for (src-tauri/remote.rs); 1 is also what the installer's `taskkill` leaves."""
    try:
        return main()
    except Exception:
        log.exception("the remote control process has crashed")
        return CRASHED


if __name__ == "__main__":
    sys.exit(run())
