"""The paired phones and this PC's identity: `~/.opendex/remote/pairs.json`.

They do not live in the backend's database: this process needs them while the backend is closed,
and one key kept in two places would be two truths. No key ever enters a log.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import platform
import secrets
import time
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


class Store:
    """Everything stays in memory; the file follows each change. Belongs to the event loop."""

    def __init__(self, path: Path = PATH) -> None:
        self._path = path
        self._writing = asyncio.Lock()
        self.pc = secrets.token_hex(8)
        self.name = platform.node()[:60]
        self._phones: dict[str, Phone] = {}

    def load(self) -> None:
        """An unreadable file is put aside and the phones have to be paired again: starting with
        nothing beats not starting."""
        try:
            stored = json.loads(self._path.read_text("utf-8"))
            phones = [_phone(entry) for entry in stored["phones"]]
            self.pc = str(stored["pc"])
        except FileNotFoundError:
            return
        except (ValueError, KeyError, TypeError):
            log.warning("pairs.json is broken and was put aside")
            os.replace(self._path, self._path.with_suffix(".bozuk"))
            return
        self._phones = {phone.id: phone for phone in phones}

    def find(self, phone: str) -> Phone | None:
        return self._phones.get(phone)

    async def add(self, phone: Phone) -> None:
        """Replaces an older pairing of the same phone. `write_failed` leaves all as it was."""
        async with self._writing:
            before = self._phones
            self._phones = {**before, phone.id: phone}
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
            }
            for phone in self._phones.values()
        ]
        return json.dumps({"pc": self.pc, "phones": phones}, ensure_ascii=False, indent=1)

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
    )


def new_phone(phone: str, name: str, model: str) -> Phone:
    return Phone(phone, secrets.token_bytes(32), name, model, added=int(time.time()))
