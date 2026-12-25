"""What makes a sound, in the one list that the phone shows (docs/PHONE_APP_PROTOCOL.md, "Source").

Read on a thread of its own while at least one phone is connected. `message` is replaced as a whole,
so whoever looks at it needs no lock, and sees by its identity whether it is news.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import threading
import time
from collections.abc import Callable, Sequence
from typing import Any

from .volumes import Sound, Volumes

log = logging.getLogger(__name__)

MAIN = "pc:main"
MOST = 24
LOOK_S, LOOK_AT_APPS_S = 0.25, 1.0
ECHO_S = 0.4                    # the old level still comes back that long after a new one was set

Message = dict[str, Any]
NOTHING: Message = {"items": [], "volume": None, "video": None}


def app_id(key: str) -> str:
    """No path of this PC reaches the phone."""
    return "pc:app:" + hashlib.sha256(key.encode()).hexdigest()[:16]


def build(main: int | None, apps: Sequence[Sound]) -> Message:
    if main is None and not apps:
        return NOTHING
    items = [_item(MAIN, "", main, playing=False)]
    # Who plays comes first, so that a list that is too long loses the silent ones.
    for app in sorted(apps, key=lambda app: (not app.playing, app.program.name.casefold())):
        items.append(_item(app_id(app.key), app.program.name, app.level, app.playing))
    return {"items": items[:MOST], "volume": MAIN, "video": None}


def _item(number: str, name: str, level: int | None, playing: bool) -> dict[str, Any]:
    return {
        "id": number, "side": "pc", "name": name, "level": level, "copy": False,
        "playing": playing, "video": None, "order": 0,
    }


class Sources:
    def __init__(
        self, open_volumes: Callable[[], Volumes] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.message = NOTHING
        self._open_volumes = open_volumes or _open_volumes
        self._clock = clock
        self._thread: threading.Thread | None = None
        self._over = threading.Event()
        self._loop: asyncio.AbstractEventLoop
        self._wake: asyncio.Event
        self._volumes: Volumes
        self._apps: list[Sound] = []
        self._wanted: dict[str, int] = {}              # set by phones, not yet by us
        self._echo: dict[str, tuple[int, float]] = {}  # what we have set, and until when it counts

    # --- from the event loop of the process ---

    def start(self) -> None:
        self._over = threading.Event()
        self._thread = threading.Thread(
            target=self._run, args=(self._over,), name="media", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Does not wait: a new start may overlap with the end of the old one."""
        self._over.set()
        self._thread = None
        self.message = NOTHING

    def set_volume(self, source: str, level: int) -> None:
        """The last wish counts; one that was overtaken is never carried out."""
        self._wanted[source] = level
        if self._thread is not None:
            try:
                self._loop.call_soon_threadsafe(self._wake.set)
            except (AttributeError, RuntimeError):     # not up yet, and it looks by itself; or over
                pass

    # --- the thread `media` ---

    def _run(self, over: threading.Event) -> None:
        try:
            asyncio.run(self._watch(over))
        except Exception:
            log.exception("the levels cannot be read")
            self.message = NOTHING

    async def _watch(self, over: threading.Event) -> None:
        self._volumes = self._open_volumes()
        self._loop, self._wake = asyncio.get_running_loop(), asyncio.Event()
        looked = -LOOK_AT_APPS_S
        while not over.is_set():
            self._carry_out()
            if self._clock() - looked >= LOOK_AT_APPS_S:
                looked = self._clock()
                self._apps = self._volumes.apps()
            message = build(*self._with_echo(self._volumes.main()))
            if message != self.message and not over.is_set():
                self.message = message
            try:
                await asyncio.wait_for(self._wake.wait(), LOOK_S)
            except TimeoutError:
                pass
            self._wake.clear()

    def _carry_out(self) -> None:
        while self._wanted:
            source, level = self._wanted.popitem()
            if source == MAIN:
                self._volumes.set_main(level)
            elif key := next((app.key for app in self._apps if app_id(app.key) == source), None):
                self._volumes.set_app(key, level)
            else:
                continue
            self._echo[source] = (level, self._clock() + ECHO_S)

    def _with_echo(self, main: int | None) -> tuple[int | None, list[Sound]]:
        now = self._clock()
        self._echo = {source: echo for source, echo in self._echo.items() if echo[1] > now}
        level = {source: level for source, (level, _) in self._echo.items()}
        return level.get(MAIN, main), [
            app._replace(level=level.get(app_id(app.key), app.level)) for app in self._apps
        ]


def _open_volumes() -> Volumes:
    from .com import enter
    enter()
    return Volumes()
