"""Everything that the remote control process needs of a Mac."""
from __future__ import annotations

from .. import habits, posix, system
from ..quiet import QuietSense
from ..sources import Machine, Sources
from ..system import Ground, Parts
from ..volumes import Volumes
from . import access
from .desk import MacDesk
from .hands import MacExplorer, MacSwitch
from .input import MacInput
from .shell import MacPlaces, MacShell
from .sound import MacOutput, MacPlayers
from .tray import MacTray


def parts() -> Parts:
    desk = MacDesk()
    return Parts(
        MacInput(), desk, MacTray(),
        Sources(lambda: Machine(Volumes(MacOutput()), MacPlayers(), desk.front)),
        MacSwitch(), MacExplorer(), MacShell(), MacPlaces(), QuietSense(), posix.shell_signs(),
        Ground("macos", habits.MAC, (system.WINDOWS, system.ARRANGE), access.needs))
