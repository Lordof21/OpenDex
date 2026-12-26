"""The one place that knows which system this is. Everything else gets its hands from here, and
hears what they cannot do."""
from __future__ import annotations

import sys
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, NamedTuple

from . import habits
from .habits import Habits
from .protocol import Rect

if TYPE_CHECKING:
    from .feel import Sense
    from .files import Explorer
    from .mobile_view import Places
    from .power import Switch
    from .sources import Sources
    from .windows import Shell

# What a phone need not offer where it is missing: other programs' windows, giving one of them the
# phone's shape, a finger on the picture, and what can be felt of the desktop.
WINDOWS, ARRANGE, TOUCH, FEEL = "windows", "arrange", "touch", "feel"
# What somebody at the PC has to allow first.
INPUT, SCREEN = "input", "screen"


def _nothing() -> tuple[str, ...]:
    return ()


def _no_stream(_monitor: Rect) -> int:
    return 0


class Ground(NamedTuple):
    """What differs between the systems without being anybody's work."""

    os: str = "windows"
    habits: Habits = habits.WINDOWS
    can: tuple[str, ...] = (WINDOWS, ARRANGE, TOUCH, FEEL)
    needs: Callable[[], tuple[str, ...]] = _nothing     # asked ten times a second
    stream: Callable[[Rect], int] = _no_stream          # Wayland's number for a monitor's picture


class Parts(NamedTuple):
    """In the order in which `Remote` takes them. The first three have no written interface: the
    classes for Windows are it."""

    win: Any
    desk: Any
    tray: Any
    sources: Sources
    switch: Switch
    explorer: Explorer
    shell: Shell
    places: Places
    sense: Sense
    show_phone: Callable[[str, bool], None]
    ground: Ground


def parts() -> Parts:
    if sys.platform == "win32":
        return _windows()
    if sys.platform == "darwin":
        from .mac import parts as mac

        return mac.parts()
    from .linux import parts as linux

    return linux.parts()


def _windows() -> Parts:
    from .arrival import windows_signs
    from .desk import Desk
    from .explorer import WindowsExplorer
    from .feel import WindowsSense
    from .mobile_view import WindowsPlaces
    from .power import WindowsSwitch
    from .sources import Sources
    from .tray import Tray
    from .win_input import WinInput
    from .windows import WindowsShell

    return Parts(
        WinInput(), Desk(), Tray(), Sources(), WindowsSwitch(), WindowsExplorer(), WindowsShell(),
        WindowsPlaces(), WindowsSense(), windows_signs(), Ground())
