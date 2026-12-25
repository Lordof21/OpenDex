"""Asks OpenDeX's own backend, which may be closed: `opendex_off` is an ordinary answer.

The API token goes only to a listener that has proven to know it, by the same rule as in the
interface (frontend/src/lib/apiToken.js): another program could sit on the port.
"""
from __future__ import annotations

import asyncio
import hmac
import logging
import subprocess
import sys
from pathlib import Path
from typing import Any

import httpx

from . import protocol
from .local_api import host_key
from .protocol import Problem

log = logging.getLogger(__name__)

URL = "http://127.0.0.1:8710"
WATCH_S = 5
READ_S = 5.0
PROGRAM = Path(__file__).parents[2] / "opendex.exe"   # the package lies in OpenDeX's folder `remote`


class Backend:
    """Belongs to the event loop. Asks for a sign of life only while a phone is connected."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        # No proxy and no certificates: it never leaves this PC.
        self._http = httpx.AsyncClient(
            base_url=URL, timeout=READ_S, trust_env=False, verify=False, transport=transport,
        )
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
            await self._prove()
            await asyncio.sleep(WATCH_S)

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

    async def _post(self, path: str, body: dict[str, Any], otherwise: str) -> Any:
        """The answer's JSON. A refusal is raised with its own name when the phone knows it, and as
        `otherwise` when not; the backend's sentences never travel."""
        if self._token is None and not await self._prove():
            raise Problem("opendex_off")
        answer = await self._send(path, body)
        if answer.status_code == 401 and await self._prove():   # the backend has made a new token
            answer = await self._send(path, body)
        if answer.is_success:
            return answer.json() if answer.content else None
        code = _code_of(answer)
        log.info("the backend refused %s: %d %s", path, answer.status_code, code)
        if answer.status_code == 401:
            raise Problem("opendex_off")
        raise Problem(code if code in protocol.CODES else otherwise)

    async def _send(self, path: str, body: dict[str, Any]) -> httpx.Response:
        headers = {"Authorization": f"Bearer {self._token}"}
        try:
            return await self._http.post("/api/v1" + path, json=body, headers=headers)
        except httpx.TimeoutException:
            raise Problem("timeout") from None
        except httpx.HTTPError:
            self._token = None
            raise Problem("opendex_off") from None

    # --- what a phone wants of OpenDeX ---

    async def ask_update(self, phone: str) -> None:
        """OpenDeX installs the app's new version, as if "Update" had been pressed there."""
        await self._post("/companion/update-asked", {"phone": phone}, otherwise="timeout")


def _code_of(answer: httpx.Response) -> str:
    try:
        return str(answer.json()["code"])
    except (ValueError, KeyError, TypeError):
        return ""


def start_opendex(*arguments: str, program: Path | None = None) -> None:
    """Also wakes it when it waits without a phone: a second copy hands over to the first."""
    program = program or PROGRAM
    if sys.platform != "win32" or not program.is_file():   # a development copy has none
        raise Problem("opendex_off")
    try:
        subprocess.Popen(
            [program, *arguments], cwd=program.parent, creationflags=subprocess.DETACHED_PROCESS,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    except OSError as error:
        log.warning("OpenDeX could not be started: %s", error.errno)
        raise Problem("opendex_off") from None
