"""Pairing a phone without adb: it reads a QR code from this screen, and the person here compares
four digits. The code in the picture never travels; both sides only prove that they know it."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import secrets
import time
from typing import TYPE_CHECKING, Any, NamedTuple

from .protocol import Problem
from .store import Phone

if TYPE_CHECKING:
    from .app import Remote
    from .line_iroh import IrohChannel

CODE_S = 120


class Asked(NamedTuple):
    """A phone that proved to have read the code and waits for the person here."""

    digits: str
    model: str
    answer: asyncio.Future[bool]


class QrPairing:
    """Only the newest code is valid, once and for two minutes."""

    def __init__(self, remote: Remote) -> None:
        self._remote = remote
        self._code: bytes | None = None
        self._ends = 0.0
        self._asked: Asked | None = None

    @property
    def is_open(self) -> bool:
        return self._code is not None and time.monotonic() < self._ends

    def open(self) -> str:
        """The text of the QR code. An earlier code ends here, a phone that is waiting too."""
        self.answer(accept=False)
        self._code = secrets.token_bytes(16)
        self._ends = time.monotonic() + CODE_S
        asyncio.get_running_loop().call_later(CODE_S + 1, self._remote.rest)
        about = self._remote.about()
        text = json.dumps({
            "v": 1, "pc": self._remote.store.pc, "name": about["pc_name"],
            "endpoint": about["endpoint"], "addrs": about["addrs"][:4], "code": self._code.hex(),
        }, ensure_ascii=False, separators=(",", ":"))
        return "opendex://pair?d=" + base64.urlsafe_b64encode(text.encode()).rstrip(b"=").decode()

    def answer(self, accept: bool) -> bool:
        """What the person here said. False when no phone is waiting any more."""
        self._code = None
        if self._asked is None or self._asked.answer.done():
            return False
        self._asked.answer.set_result(accept)
        return True

    def asked(self) -> dict[str, str] | None:
        """For the backend's status: what to show and compare."""
        return {"code": self._asked.digits, "model": self._asked.model} if self._asked else None

    async def serve(self, channel: IrohChannel, hello: dict[str, Any]) -> None:
        """The channel `pair`, after its greeting. Raises Problem when it came to no pairing."""
        code, is_open = self._code, self.is_open
        self._code = None                      # used, whatever comes of it
        if code is None or not is_open or hello["endpoint"] != channel.endpoint:
            raise self._closed(channel)
        ends = hello["endpoint"], self._remote.about()["endpoint"]
        if not hmac.compare_digest(hello["code_proof"], proof(code, *ends)):
            raise self._closed(channel)
        answer = asyncio.get_running_loop().create_future()
        self._asked = asked = Asked(digits(code, *ends), hello["model"], answer)
        self._remote.changed()
        leaving = asyncio.ensure_future(channel.read())    # the phone has nothing more to say
        try:
            await asyncio.wait(
                (answer, leaving), timeout=CODE_S, return_when=asyncio.FIRST_COMPLETED)
            if not answer.done() or not answer.result():
                raise self._closed(channel)
            await self._pair(channel, hello)
        finally:
            leaving.cancel()
            if self._asked is asked:
                self._asked = None
            self._remote.changed()
            self._remote.rest()

    async def _pair(self, channel: IrohChannel, hello: dict[str, Any]) -> None:
        phone = Phone(
            id=hello["phone"], key=secrets.token_bytes(32), name=hello["model"],
            model=hello["model"], added=int(time.time()), endpoint=hello["endpoint"],
        )
        await self._remote.pair(phone)
        channel.tell("result", ok=True, data=self._remote.introduction(phone.key))

    def _closed(self, channel: IrohChannel) -> Problem:
        channel.tell("refused", code="pair_closed")
        return Problem("pair_closed")


def proof(code: bytes, phone: str, pc: str) -> str:
    """What shows that the phone has read the code. `phone` and `pc` are the endpoints."""
    return _hmac(code, f"pair|{phone}|{pc}").hex()


def digits(code: bytes, phone: str, pc: str) -> str:
    """The same four on both screens."""
    return f"{int.from_bytes(_hmac(code, f'check|{phone}|{pc}')[:4]) % 10_000:04}"


def _hmac(code: bytes, text: str) -> bytes:
    return hmac.new(code, text.encode(), hashlib.sha256).digest()
