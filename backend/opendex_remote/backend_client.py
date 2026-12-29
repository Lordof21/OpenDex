"""Asks OpenDeX's own backend, which may be closed: `opendex_off` is an ordinary answer.

The API token goes only to a listener that has proven to know it, by the same rule as in the
interface (frontend/src/lib/apiToken.js): another program could sit on the port.
"""
from __future__ import annotations

import asyncio
import hmac
import json
import logging
import subprocess
import sys
from collections.abc import AsyncIterable, Callable
from contextlib import AbstractAsyncContextManager
from pathlib import Path
from typing import Any, Protocol

import httpx
from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException

from . import posix, protocol
from .local_api import host_key
from .protocol import Problem

log = logging.getLogger(__name__)

URL = "http://127.0.0.1:8710"
LINES_URL = "ws://127.0.0.1:8710"
EVENT_LIMIT = 8 * 1024 * 1024                  # a notification may carry its picture
WATCH_S = 5
READ_S = 5.0
MOST_AT_ONCE = 4
PROGRAM = Path(__file__).parents[2] / "opendex.exe"   # we lie in OpenDeX's folder `remote`


class Listener(Protocol):
    """Whoever wants to know what happens in OpenDeX (devret.py, phone_media.py)."""

    async def joined(self) -> None:
        """From now on nothing is missed; what was before can be read."""
        ...

    def heard(self, name: str, about: dict[str, Any]) -> None:
        """One of the events in app/events.py."""
        ...

    def left(self) -> None: ...


Events = Callable[[str], AbstractAsyncContextManager[AsyncIterable[str | bytes]]]


def _line(token: str, path: str) -> Any:
    return connect(
        LINES_URL + path, additional_headers={"Authorization": f"Bearer {token}"}, proxy=None,
        compression=None, open_timeout=READ_S, max_size=EVENT_LIMIT,
    )


def _events(token: str) -> AbstractAsyncContextManager[AsyncIterable[str | bytes]]:
    line: AbstractAsyncContextManager[AsyncIterable[str | bytes]] = _line(token, "/ws/events")
    return line


class Backend:
    """Belongs to the event loop. Asks for a sign of life only while a phone is connected."""

    def __init__(
        self, transport: httpx.AsyncBaseTransport | None = None, events: Events = _events,
    ) -> None:
        # No proxy and no certificates: it never leaves this PC.
        self._http = httpx.AsyncClient(
            base_url=URL, timeout=READ_S, trust_env=False, verify=False, transport=transport,  # noqa: S501
            limits=httpx.Limits(max_connections=MOST_AT_ONCE),
        )
        self._events = events
        self.listeners: list[Listener] = []
        self._token: str | None = None        # while the listener is known to be the backend
        self._watching: asyncio.Task[None] | None = None

    @property
    def state(self) -> str:
        return "running" if self._token else "off"

    def watch(self) -> None:
        if self._watching is None:
            self._watching = asyncio.create_task(self._watch(), name="backend-watch")

    async def rest(self) -> None:
        """The last phone is gone."""
        watching, self._watching = self._watching, None
        if watching is not None:
            watching.cancel()
            await asyncio.wait((watching,))

    async def stop(self) -> None:
        await self.rest()
        await self._http.aclose()

    async def _watch(self) -> None:
        while True:
            if await self._prove():
                await self._listen()
                await self._prove()            # the stream ends when OpenDeX is closed
            await asyncio.sleep(WATCH_S)

    async def _listen(self) -> None:
        """Until the stream of events ends. While it runs it is the sign of life."""
        token = self._token
        if token is None:
            return
        try:
            async with self._events(token) as events:
                for listener in self.listeners:
                    await listener.joined()
                async for text in events:
                    self._pass_on(text)
        except (OSError, WebSocketException, Problem, ValueError, KeyError) as error:
            log.info("no events of the backend: %s", type(error).__name__)
        finally:
            for listener in self.listeners:
                listener.left()

    def _pass_on(self, text: str | bytes) -> None:
        """One event that nobody understands costs that event: it used to end the listening, for as long as a phone stayed."""
        try:
            event = json.loads(text)
            kind, payload = event["type"], event["payload"]
        except (ValueError, KeyError, TypeError) as error:
            log.warning("an event of the backend makes no sense: %s", type(error).__name__)
            return
        for listener in self.listeners:
            try:
                listener.heard(kind, payload)
            except Exception:
                log.exception("the event %s was not understood", kind)

    def line(self, path: str) -> Any:
        """One of the backend's channels, to be entered. Raises OSError while there is no backend."""
        if self._token is None:
            raise OSError("no backend")
        return _line(self._token, path)

    async def _prove(self) -> bool:
        """Also the sign of life."""
        key, nonce = host_key(), protocol.nonce()
        self._token = None if key is None else await self._proven(key, nonce)
        return self._token is not None

    async def _proven(self, key: bytes, nonce: str) -> str | None:
        try:
            answer = await self._http.get("/api/auth/challenge", params={"nonce": nonce})
            given = str(answer.json()["proof"])
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            return None
        expected = hmac.new(key, f"opendex-backend:{nonce}".encode(), "sha256").hexdigest()
        return key.decode() if hmac.compare_digest(given.encode(), expected.encode()) else None

    async def read(self, path: str) -> Any:
        """The answer's JSON."""
        return (await self._ask("GET", path, otherwise="timeout")).json()

    async def picture(self, path: str) -> bytes:
        return (await self._ask("GET", path, otherwise="timeout")).content

    async def change(
        self, path: str, body: dict[str, Any], otherwise: str, within: float = READ_S,
        method: str = "POST",
    ) -> Any:
        """The answer's JSON."""
        answer = await self._ask(method, path, body, otherwise=otherwise, within=within)
        return answer.json() if answer.content else None

    async def _ask(
        self, method: str, path: str, body: dict[str, Any] | None = None, *, otherwise: str,
        within: float = READ_S,
    ) -> httpx.Response:
        """A refusal is raised with its own name when the phone knows it, and as `otherwise` when
        not; the backend's sentences never travel."""
        if self._token is None and not await self._prove():
            raise Problem("opendex_off")
        answer = await self._send(method, path, body, within)
        if answer.status_code == 401 and await self._prove():   # the backend has made a new token
            answer = await self._send(method, path, body, within)
        if answer.is_success:
            return answer
        code = _code_of(answer)
        log.info("the backend refused %s: %d %s", path, answer.status_code, code)
        if answer.status_code == 401:
            raise Problem("opendex_off")
        raise Problem(code if code in protocol.CODES else otherwise)

    async def _send(
        self, method: str, path: str, body: dict[str, Any] | None, within: float,
    ) -> httpx.Response:
        headers = {"Authorization": f"Bearer {self._token}"}
        try:
            return await self._http.request(
                method, "/api/v1" + path, json=body, headers=headers, timeout=within)
        except httpx.TimeoutException:
            raise Problem("timeout") from None
        except httpx.HTTPError:
            self._token = None
            raise Problem("opendex_off") from None

    # --- what a phone wants of OpenDeX ---

    async def repair(self) -> None:
        """OpenDeX tries at once whatever is missing between it and the phone."""
        await self.change("/device/repair", {}, otherwise="timeout")

    async def ask_update(self, phone: str) -> None:
        """OpenDeX installs the app's new version, as if "Update" had been pressed there."""
        await self.change("/companion/update-asked", {"phone": phone}, otherwise="timeout")


def _code_of(answer: httpx.Response) -> str:
    try:
        return str(answer.json()["code"])
    except (ValueError, KeyError, TypeError):
        return ""


def start_opendex(*arguments: str, program: Path | None = None) -> None:
    """Also wakes it when it waits without a phone: a second copy hands over to the first."""
    try:
        if sys.platform != "win32" and program is None:
            command = posix.opendex_command(arguments)
            if command is None:                # a development copy has none
                raise Problem("opendex_off")
            posix.start(*command)
            return
        program = program or PROGRAM
        if not program.is_file():
            raise Problem("opendex_off")
        subprocess.Popen(
            [program, *arguments], cwd=program.parent, creationflags=getattr(subprocess, "DETACHED_PROCESS", 0),
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    except OSError as error:
        log.warning("OpenDeX could not be started: %s", error.errno)
        raise Problem("opendex_off") from None
