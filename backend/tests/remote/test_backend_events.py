"""What the backend tells while a phone is connected, and a file that is locked for a moment."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from opendex_remote import store
from opendex_remote.backend_client import Backend
from opendex_remote.store import Store


class Hears:
    def __init__(self) -> None:
        self.heard_of: list[str] = []

    async def joined(self) -> None: ...

    def left(self) -> None: ...

    def heard(self, kind: str, payload: dict[str, Any]) -> None:
        if kind == "odd":
            raise TypeError("not what was expected")
        self.heard_of.append(kind)


async def test_an_event_nobody_understands_does_not_end_the_listening() -> None:
    backend, listener = Backend(), Hears()
    backend.listeners.append(listener)
    for text in ('{"type": "odd", "payload": {}}', "[]", "null", "{", json.dumps({"type": "good", "payload": {}})):
        backend._pass_on(text)
    assert listener.heard_of == ["good"]
    await backend.stop()


def test_a_file_that_is_locked_for_a_moment_is_read_a_little_later(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A virus scanner held it, and the remote control did not start at all."""
    path = tmp_path / "pairs.json"
    path.write_text(json.dumps({"pc": "ab", "secret": "00" * 32, "phones": []}), "utf-8")
    reads, real = [], Path.read_text

    def locked_twice(self: Path, *more: Any, **named: Any) -> str:
        if self == path and len(reads) < 2:
            reads.append(self)
            raise PermissionError
        return real(self, *more, **named)

    monkeypatch.setattr(store, "LOCKED_WAITS_S", (0.0, 0.0, 0.0))
    monkeypatch.setattr(Path, "read_text", locked_twice)
    pairs = Store(path)
    pairs.load()
    assert pairs.pc == "ab" and path.exists()
