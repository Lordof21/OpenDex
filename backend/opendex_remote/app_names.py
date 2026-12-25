"""How the apps of the phone are called. OpenDeX's backend knows; a window or a player only comes
with its package."""
from __future__ import annotations

from collections.abc import Set
from typing import TYPE_CHECKING

from .protocol import Problem

if TYPE_CHECKING:
    from .backend_client import Backend

LONGEST = 60


class AppNames:
    def __init__(self, backend: Backend) -> None:
        self._backend = backend
        self._known: dict[str, str] = {}

    def of(self, package: str) -> str:
        return self._known.get(package, package)[:LONGEST]

    async def learn(self, packages: Set[str]) -> None:
        """Asks once, and again when an app is new."""
        if packages <= self._known.keys():
            return
        try:
            apps = await self._backend.read("/apps")
        except Problem:
            return
        for app in apps:
            self._known[app["package"]] = app["display_name"]
        for package in packages:               # none of the launcher's apps: it is not asked again
            self._known.setdefault(package, package)
