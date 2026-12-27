"""The paired phones and this PC's identity: `~/.opendex/remote/pairs.json`.

They do not live in the backend's database: this process needs them while the backend is closed,
and one key kept in two places would be two truths. No key ever enters a log.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import platform
import secrets
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.storage.private_file import write_private

from .protocol import Problem

log = logging.getLogger(__name__)

PATH = Path.home() / ".opendex" / "remote" / "pairs.json"


@dataclass(slots=True)
class Phone:
    id: str                 # `phone` in the protocol
    key: bytes = field(repr=False)
    name: str
    model: str
    control: bool = True    # whether it may act on this PC
    added: int = 0          # seconds since 1970
    android_id: str = ""    # what OpenDeX's backend calls it; stays when the app is reinstalled
    endpoint: str = ""      # its iroh identity
    places: tuple[str, ...] = ()    # where it was in the network the last time


LOCKED_WAITS_S = (0.1, 0.2, 0.4, 0.8, 1.5)       # nothing runs yet that this would hold up


class Store:
    """Everything stays in memory; the file follows each change. Belongs to the event loop."""

    def __init__(self, path: Path = PATH) -> None:
        self._path = path
        self._writing = asyncio.Lock()
        self.pc = secrets.token_hex(8)
        self.secret = secrets.token_bytes(32)      # this PC's identity on the wireless line
        self.name = platform.node()[:60]
        self._phones: dict[str, Phone] = {}

    def load(self) -> None:
        """An unreadable file is put aside and the phones have to be paired again: starting with
        nothing beats not starting."""
        try:
            stored = json.loads(self._read())
            phones = [_phone(entry) for entry in stored["phones"]]
            pc, secret = str(stored["pc"]), bytes.fromhex(stored["secret"])
            if len(secret) != 32:
                raise ValueError("secret")
        except FileNotFoundError:
            return
        except (ValueError, KeyError, TypeError):
            log.warning("pairs.json is broken and was put aside")
            os.replace(self._path, self._path.with_suffix(".bozuk"))
            return
        self.pc, self.secret = pc, secret
        self._phones = {phone.id: phone for phone in phones}

    def _read(self) -> str:
        """A virus scanner or a backup holds the file for a moment. It is not put aside for that: the pairings would be gone."""
        for wait in LOCKED_WAITS_S:
            try:
                return self._path.read_text("utf-8")
            except FileNotFoundError:
                raise
            except OSError:
                time.sleep(wait)
        return self._path.read_text("utf-8")

    def find(self, phone: str) -> Phone | None:
        return self._phones.get(phone)

    def find_by_endpoint(self, endpoint: str) -> Phone | None:
        return next((phone for phone in self._phones.values() if phone.endpoint == endpoint), None)

    def all(self) -> list[Phone]:
        return list(self._phones.values())

    # Each of these is over once the file holds it. `write_failed` leaves all as it was.

    async def add(self, phone: Phone) -> None:
        """Replaces an older pairing of the same phone, also of an app that was reinstalled."""
        def with_it(phones: dict[str, Phone]) -> dict[str, Phone]:
            others = {
                old.id: old for old in phones.values()
                if not old.android_id or old.android_id != phone.android_id
            }
            return {**others, phone.id: phone}

        await self._change(with_it)

    async def recognize(self, phone: Phone, android_id: str) -> None:
        """Which phone it is, for a pairing by QR code, where only the app has spoken. Said once, it stays."""
        if phone.android_id:
            return
        phone.android_id = android_id
        try:
            await self.add(phone)
        except Problem:
            phone.android_id = ""
            raise

    async def remove(self, phone: str) -> None:
        await self._change(lambda phones: {k: v for k, v in phones.items() if k != phone})

    async def set_control(self, phone: Phone, on: bool) -> None:
        """Counts at once, and is taken back if it could not be written."""
        before = phone.control
        phone.control = on
        try:
            await self._change(dict)
        except Problem:
            phone.control = before
            raise

    async def place(self, phone: Phone, places: tuple[str, ...]) -> None:
        if places == phone.places:
            return
        phone.places = places
        with contextlib.suppress(Problem):     # it is known until this process ends
            await self._change(dict)

    async def _change(self, change: Callable[[dict[str, Phone]], dict[str, Phone]]) -> None:
        async with self._writing:
            before = self._phones
            self._phones = change(before)
            try:
                await asyncio.to_thread(self._save, self._text())
            except OSError:
                self._phones = before
                raise Problem("write_failed") from None

    def _text(self) -> str:
        phones = [
            {
                "phone": phone.id, "link_key": phone.key.hex(), "name": phone.name,
                "model": phone.model, "control": phone.control, "added": phone.added,
                "android_id": phone.android_id, "endpoint": phone.endpoint,
                "places": list(phone.places),
            }
            for phone in self._phones.values()
        ]
        stored = {"pc": self.pc, "secret": self.secret.hex(), "phones": phones}
        return json.dumps(stored, ensure_ascii=False, indent=1)

    def _save(self, text: str) -> None:
        # Written beside and moved over: a PC that loses power keeps one of the two.
        fresh = self._path.with_suffix(".new")
        write_private(fresh, text)
        os.replace(fresh, self._path)


def _phone(entry: dict[str, Any]) -> Phone:
    key = bytes.fromhex(entry["link_key"])
    if len(key) != 32:
        raise ValueError("link_key")
    return Phone(
        id=str(entry["phone"]), key=key, name=str(entry["name"]), model=str(entry["model"]),
        control=bool(entry["control"]), added=int(entry["added"]),
        android_id=str(entry.get("android_id", "")), endpoint=str(entry.get("endpoint", "")),
        places=tuple(str(place) for place in entry.get("places", ())),
    )


def new_phone(phone: str, name: str, model: str) -> Phone:
    return Phone(phone, secrets.token_bytes(32), name, model, added=int(time.time()))


def paired_phones(path: Path | None = None) -> frozenset[str]:
    """The ANDROID_IDs of the paired phones. For OpenDeX's backend, which has to know them while
    this process is not running."""
    try:
        stored = json.loads((path or PATH).read_text("utf-8"))
        return frozenset(str(entry["android_id"]) for entry in stored["phones"])
    except (OSError, ValueError, KeyError, TypeError):
        return frozenset()
