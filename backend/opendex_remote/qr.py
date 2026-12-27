"""Pairing a phone without adb: it reads a QR code from this screen, and the person here types the
four digits that the phone shows. The code in the picture never travels; both sides only prove that they know it."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import secrets
import time
from dataclasses import replace
from typing import TYPE_CHECKING, Any, NamedTuple

from .protocol import Problem
from .store import Phone

if TYPE_CHECKING:
    from .app import Remote
    from .line_iroh import IrohChannel

CODE_S = 120
TRIES = 3


class Asked(NamedTuple):
    """A phone that proved to have read the code and waits for the person here."""

    digits: str
    phone: str
    model: str
    known: bool             # paired already, and here once more
    answer: asyncio.Future[bool]


class QrPairing:
    """Only the newest code is valid, once and for two minutes."""

    def __init__(self, remote: Remote) -> None:
        self._remote = remote
        self._code: bytes | None = None
        self._ends = 0.0
        self._asked: Asked | None = None
        self._tries = 0

    @property
    def is_open(self) -> bool:
        return self._code is not None and time.monotonic() < self._ends

    def open(self) -> str:
        """The text of the QR code. An earlier code ends here, a phone that is waiting too."""
        self.refuse()
        self._code = secrets.token_bytes(16)
        self._ends = time.monotonic() + CODE_S
        asyncio.get_running_loop().call_later(CODE_S + 1, self._remote.rest)
        about = self._remote.about()
        text = json.dumps({
            "v": 1, "pc": self._remote.store.pc, "name": about["pc_name"],
            "endpoint": about["endpoint"], "addrs": about["addrs"][:4], "code": self._code.hex(),
        }, ensure_ascii=False, separators=(",", ":"))
        return "opendex://pair?d=" + base64.urlsafe_b64encode(text.encode()).rstrip(b"=").decode()

    def refuse(self) -> None:
        """Nothing is open any more, and a phone that is waiting is turned away."""
        self._code = None
        if self._asked is not None and not self._asked.answer.done():
            self._asked.answer.set_result(False)

    def accept(self, number: str) -> int | None:
        """`number`: what the person here has read from the phone. None when it is right; otherwise how
        many tries are left, and after the last one the phone is turned away."""
        if self._asked is None or self._asked.answer.done():
            raise Problem("pair_closed")
        if hmac.compare_digest(number, self._asked.digits):
            self._asked.answer.set_result(True)
            return None
        self._tries -= 1
        if self._tries <= 0:
            self.refuse()
        return self._tries

    def asked(self) -> dict[str, Any] | None:
        """For the backend's status. Without the number: whoever could read it here would not look at the phone."""
        if self._asked is None:
            return None
        return {"phone": self._asked.phone, "model": self._asked.model, "known": self._asked.known}

    def _known(self, hello: dict[str, Any]) -> Phone | None:
        """The pairing that this phone has already. Its endpoint is proven by the line, its number is only said."""
        phone = self._remote.store.find(hello["phone"])
        return phone if phone is not None and phone.endpoint == hello["endpoint"] else None

    async def serve(self, channel: IrohChannel, hello: dict[str, Any]) -> None:
        """The channel `pair`, after its greeting. Raises Problem when it came to no pairing."""
        code, is_open = self._code, self.is_open
        if code is None or not is_open or hello["endpoint"] != channel.endpoint:
            raise self._closed(channel)
        ends = hello["endpoint"], self._remote.about()["endpoint"]
        # Somebody who has not seen the code cannot use it up either: it has 128 bits, guessing is no way.
        if not hmac.compare_digest(hello["code_proof"], proof(code, *ends)):
            raise self._closed(channel)
        self._code = None                      # used, whatever comes of it
        answer = asyncio.get_running_loop().create_future()
        self._asked = asked = Asked(
            digits(code, *ends), hello["phone"], hello["model"], self._known(hello) is not None, answer)
        self._tries = TRIES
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
        if known := self._known(hello):        # only the key is new: what the user has allowed it stays
            phone = replace(
                phone, name=known.name, control=known.control, android_id=known.android_id)
        await self._remote.pair(phone)
        channel.tell("result", ok=True, data=self._remote.introduction(phone.key))

    def _closed(self, channel: IrohChannel) -> Problem:
        channel.tell("refused", code="pair_closed")
        return Problem("pair_closed")


def proof(code: bytes, phone: str, pc: str) -> str:
    """What shows that the phone has read the code. `phone` and `pc` are the endpoints."""
    return _hmac(code, f"pair|{phone}|{pc}").hex()


def digits(code: bytes, phone: str, pc: str) -> str:
    """The four that the phone shows. A phone other than the user's has others."""
    return f"{int.from_bytes(_hmac(code, f'check|{phone}|{pc}')[:4]) % 10_000:04}"


def _hmac(code: bytes, text: str) -> bytes:
    return hmac.new(code, text.encode(), hashlib.sha256).digest()
