"""What OpenDeX's backend may ask this process: pair a phone, take its permission, watch.

It comes through the same three ports as a phone, on the channel `host`, and proves that it can
read the backend's API token, which only this user's programs can. A phone's key does not open it.
"""
from __future__ import annotations

import logging
import secrets
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple

from . import protocol
from .protocol import Problem
from .qr import CODE_S
from .store import Phone

if TYPE_CHECKING:
    from .app import Remote
    from .line_tcp import Channel

log = logging.getLogger(__name__)

TOKEN_FILE = Path.home() / ".opendex" / "api-token"


def host_key() -> bytes | None:
    """Read anew every time: the backend may have made another one."""
    try:
        return TOKEN_FILE.read_text("utf-8").strip().encode() or None
    except (OSError, UnicodeDecodeError):
        return None


class Pairing(NamedTuple):
    """Begun, and not finished before the phone has stored the key."""

    key: bytes
    name: str
    ends: float


class HostChannel:
    """One connection of the backend. A pairing that it began dies with it."""

    def __init__(self, remote: Remote, channel: Channel) -> None:
        self._remote = remote
        self._channel = channel
        self._pairings: dict[str, Pairing] = {}
        self._told: dict[str, Any] | None = None
        self._seen: set[str] = set()           # the phones whose place it told
        self._wanting: set[str] = set()        # those that it waits for
        self._is_watching = False              # the one that lasts as long as the backend
        self._works: dict[str, Callable[[dict[str, Any]], Awaitable[dict[str, Any] | None]]] = {
            "status": self._status,
            "watch": self._watch,
            "pair.begin": self._begin,
            "pair.finish": self._finish,
            "pair.qr": self._qr,
            "pair.qr_answer": self._qr_answer,
            "unpair": self._unpair,
            "permission": self._permission,
            "known": self._known,
            "cut": self._cut,
            "near": self._near,
            "pick": self._pick,
            "tunnel": self._tunnel,
            "want": self._want,
        }

    async def run(self) -> None:
        self._channel.tell("ready")
        try:
            while (frame := await self._channel.read()) is not None:
                await self._answer(protocol.decode_json(frame[1]))
        except Problem as problem:
            log.info("the backend's connection ended: %s", problem.code)
        finally:
            self._remote.watchers.discard(self._tell_changes)
            for android_id in self._seen:
                self._remote.knocker.tell(android_id, ())
            for android_id in self._wanting:
                self._remote.knocker.want(android_id, False)
            if self._is_watching:
                self._remote.backend_left()
            self._channel.close()

    async def _answer(self, message: dict[str, Any]) -> None:
        rid = message.get("rid")
        if type(rid) is not int:
            return
        try:
            asked = protocol.check(message, "host")
            if asked is None:
                raise Problem("bad_message")
            data = await self._works[asked["t"]](asked)
        except Problem as problem:
            self._channel.tell("result", rid=rid, ok=False, code=problem.code)
        except Exception:
            # A mistake in one work is its answer, not the end of the line to OpenDeX.
            log.exception("%s went wrong", message.get("t"))
            self._channel.tell("result", rid=rid, ok=False, code="lost")
        else:
            more = {} if data is None else {"data": data}
            self._channel.tell("result", rid=rid, ok=True, **more)

    def _phone(self, asked: dict[str, Any]) -> Phone:
        phone = self._remote.store.find(asked["phone"])
        if phone is None:
            raise Problem("unknown_phone")
        return phone

    # --- the works ---

    async def _status(self, _asked: dict[str, Any]) -> dict[str, Any]:
        return self._remote.status()

    async def _watch(self, _asked: dict[str, Any]) -> dict[str, Any]:
        """From now on a `status` follows every change."""
        self._remote.watchers.add(self._tell_changes)
        self._is_watching = True
        self._remote.backend_came()
        self._told = self._remote.status()
        return self._told

    def _tell_changes(self) -> None:
        status = self._remote.status()
        if status != self._told:
            self._told = status
            self._channel.tell("status", **status)

    async def _begin(self, asked: dict[str, Any]) -> dict[str, Any]:
        await self._remote.open_wireless()     # its address is part of the answer
        key = secrets.token_bytes(32)
        ends = time.monotonic() + protocol.PAIRING_S
        self._pairings[asked["android_id"]] = Pairing(key, asked["name"], ends)
        return self._remote.introduction(key)

    async def _finish(self, asked: dict[str, Any]) -> None:
        begun = self._pairings.pop(asked["android_id"], None)
        if begun is None or begun.ends < time.monotonic():
            raise Problem("pair_closed")
        await self._remote.pair(Phone(
            id=asked["phone"], key=begun.key, name=begun.name or asked["model"],
            model=asked["model"], control=asked["control"], added=int(time.time()),
            android_id=asked["android_id"], endpoint=asked["endpoint"],
        ))

    async def _qr(self, _asked: dict[str, Any]) -> dict[str, Any]:
        await self._remote.open_wireless()
        if not self._remote.about()["addrs"]:
            raise Problem("no_network")
        url = self._remote.qr.open()
        self._remote.knocker.begin()
        return {"url": url, "seconds": CODE_S}

    async def _qr_answer(self, asked: dict[str, Any]) -> dict[str, Any]:
        """Also closes the window: with `accept` false nothing is open any more."""
        tries = None
        if asked["accept"]:
            tries = self._remote.qr.accept(asked["number"])
        else:
            self._remote.qr.refuse()
        self._remote.rest()
        return {"tries": tries}

    async def _unpair(self, asked: dict[str, Any]) -> None:
        await self._remote.unpair(self._phone(asked))

    async def _permission(self, asked: dict[str, Any]) -> None:
        await self._remote.set_control(self._phone(asked), asked["on"])

    async def _known(self, asked: dict[str, Any]) -> None:
        """A phone that was paired by QR code has only now been seen over adb."""
        await self._remote.recognize(self._phone(asked), asked["android_id"])

    async def _cut(self, asked: dict[str, Any]) -> None:
        self._remote.cut(self._phone(asked), asked["reason"])

    async def _near(self, asked: dict[str, Any]) -> None:
        self._seen.add(asked["android_id"])
        self._remote.knocker.tell(asked["android_id"], tuple(asked["addrs"]))
        phone = next((one for one in self._remote.store.all() if one.android_id == asked["android_id"]), None)
        if phone is not None and asked["addrs"]:
            await self._remote.store.place(phone, tuple(asked["addrs"]))

    async def _want(self, asked: dict[str, Any]) -> None:
        """OpenDeX is there and its phone is not: the app shall come, also from the background."""
        (self._wanting.add if asked["on"] else self._wanting.discard)(asked["android_id"])
        self._remote.knocker.want(asked["android_id"], asked["on"], tuple(asked["addrs"]))

    async def _tunnel(self, asked: dict[str, Any]) -> dict[str, Any] | None:
        return await self._remote.set_tunnel(
            asked.get("android_id", ""), asked["on"], asked["port"], number=asked.get("phone"))

    async def _pick(self, asked: dict[str, Any]) -> dict[str, Any]:
        """The files follow as `pick.result` on this connection, which the backend keeps open."""
        number = ""

        def end(files: list[Path]) -> None:
            self._channel.tell("pick.result", pick=number, paths=[str(file) for file in files])

        number, is_told = self._remote.pick(
            asked["android_id"], asked["accept"], asked["multiple"], end)
        return {"pick": number, "pc": self._remote.store.pc, "told": is_told}
