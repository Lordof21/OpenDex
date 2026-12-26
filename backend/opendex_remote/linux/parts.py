"""Everything that the remote control process needs of a Linux desktop."""
from __future__ import annotations

import logging
from typing import Any

from .. import habits, posix, system
from ..quiet import NoPlaces, NoShell, QuietSense
from ..sources import Machine, Sources
from ..system import Ground, Parts
from ..volumes import Volumes
from . import is_wayland
from .bus import Bus, Login
from .desk import LinuxDesk
from .hands import LinuxExplorer, LinuxSwitch
from .input import X11Input
from .portal import Portal, PortalInput
from .shell import X11Places, X11Shell
from .sound import MprisPlayers, PulseOutput
from .tray import LinuxTray
from .x11 import X11

log = logging.getLogger(__name__)

LOGIN_S = 2.0


def parts() -> Parts:
    import asyncio

    bus = Bus()
    login = Login(bus)
    try:                                         # `Power` asks once whether this PC can sleep
        asyncio.run_coroutine_threadsafe(login.begin(), bus.loop).result(LOGIN_S)
    except (OSError, TimeoutError, IndexError) as error:
        log.warning("no news of the lock and of sleep: %s", error)

    def is_locked() -> bool:
        return login.is_locked

    def nobody() -> None:
        pass

    win: Any
    if is_wayland():
        portal, x11 = Portal(bus), None
        win, arrived = PortalInput(portal, is_locked), portal.open
        ground = Ground("linux", habits.linux(), (), portal.needs, portal.stream)
    else:
        x11 = X11()
        win, arrived = X11Input(x11, is_locked), nobody
        ground = Ground("linux", habits.linux(), (system.WINDOWS, system.ARRANGE))
    desk = LinuxDesk(x11)

    def machine() -> Machine:
        output = PulseOutput()
        return Machine(Volumes(output, output.program), MprisPlayers(bus), desk.front)

    return Parts(
        win, desk, LinuxTray(bus, login, arrived), Sources(machine), LinuxSwitch(login),
        LinuxExplorer(bus), X11Shell(x11, desk) if x11 else NoShell(),
        X11Places(x11) if x11 else NoPlaces(), QuietSense(), posix.shell_signs(), ground)
