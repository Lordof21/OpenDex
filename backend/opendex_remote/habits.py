"""What a gesture means on each system: the shortcuts that its own touchpad or its programs have.

Keys go by the names of docs/PHONE_APP_PROTOCOL.md. `win` is the key with the system's own sign:
Windows, Command or Super.
"""
from __future__ import annotations

import os
from collections.abc import Mapping
from typing import NamedTuple

Shortcut = tuple[str, tuple[str, ...]]


class Habits(NamedTuple):
    swipes: Mapping[tuple[int, str], Shortcut]      # fingers and direction
    strip: Mapping[str, Shortcut]                   # the buttons beside a live picture
    switch: str                                     # is held while Tab goes through the windows
    # Shortcuts that lead to the lock screen: half of one could stay pressed.
    refused: tuple[Shortcut, ...] = ()

    def takes(self, key: str, mods: set[str]) -> bool:
        return not any(key == one and mods >= set(held) for one, held in self.refused)


_STRIP: dict[str, Shortcut] = {
    "next": ("pagedown", ()), "prev": ("pageup", ()),
    "tab_next": ("tab", ("ctrl",)), "tab_prev": ("tab", ("ctrl", "shift")),
    "tab_new": ("t", ("ctrl",)), "tab_close": ("w", ("ctrl",)),
}

# What Windows' own touchpads do. The desktops move with the fingers: the next is on the right.
WINDOWS = Habits(
    {
        (3, "up"): ("tab", ("win",)), (3, "down"): ("d", ("win",)),
        (4, "up"): ("tab", ("win",)), (4, "down"): ("d", ("win",)),
        (4, "left"): ("right", ("ctrl", "win")), (4, "right"): ("left", ("ctrl", "win")),
    },
    _STRIP, "alt", (("l", ("win",)), ("delete", ("ctrl", "alt"))),
)

# Mission Control, and its keys for the desktop and for the spaces.
MAC = Habits(
    {
        (3, "up"): ("up", ("ctrl",)), (3, "down"): ("f11", ()),
        (4, "up"): ("up", ("ctrl",)), (4, "down"): ("f11", ()),
        (4, "left"): ("right", ("ctrl",)), (4, "right"): ("left", ("ctrl",)),
    },
    {**_STRIP, "tab_new": ("t", ("win",)), "tab_close": ("w", ("win",))},
    "win", (("q", ("ctrl", "win")),),
)


def linux(desktop: str | None = None) -> Habits:
    """`desktop` as in XDG_CURRENT_DESKTOP, such as "ubuntu:GNOME". KDE has other keys than most."""
    names = (os.environ.get("XDG_CURRENT_DESKTOP", "") if desktop is None else desktop).lower()
    is_kde = "kde" in names.split(":")
    overview: Shortcut = ("w", ("win",)) if is_kde else ("win", ())
    aside = ("ctrl", "win") if is_kde else ("ctrl", "alt")
    return Habits(
        {
            (3, "up"): overview, (3, "down"): ("d", ("win",)),
            (4, "up"): overview, (4, "down"): ("d", ("win",)),
            (4, "left"): ("right", aside), (4, "right"): ("left", aside),
        },
        _STRIP, "alt", (("l", ("win",)), ("delete", ("ctrl", "alt"))),
    )
