"""Clipboard sync: buttons, the automatic mode, and no echo."""
from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from app.clipboard.pc import Content
from app.clipboard.sync import LIMIT_BYTES, ClipboardError, ClipboardSync


class FakePc:
    def __init__(self):
        self.content, self.seq, self.writes = Content("none"), 1, []

    def copy(self, content):
        self.content, self.seq = content, self.seq + 1

    def read(self):
        return self.content

    def sequence(self):
        return self.seq

    def write_text(self, text):
        self.writes.append(text)
        self.copy(Content("text", text.encode()))

    def write_image(self, png):
        self.writes.append(png)
        self.copy(Content("image", png))


class FakePhone:
    def __init__(self):
        self.content, self.at, self.writes, self.reads = Content("none"), 1, [], 0

    def supported(self):
        return True

    def copy(self, content):
        self.content, self.at = content, self.at + 1

    async def stamp(self):
        return self.at, self.content.private

    async def read(self):
        self.reads += 1
        return self.content

    async def write(self, content):
        self.writes.append(content.data)
        self.copy(content)
        return self.at


def _sync(mode="auto"):
    pc, phone = FakePc(), FakePhone()
    events = AsyncMock()

    async def get_mode():
        return mode

    return ClipboardSync(phone, events, get_mode, pc=pc), pc, phone, events


def text(value, private=False):
    return Content("text", value.encode(), private)


@pytest.mark.asyncio
async def test_the_buttons_move_what_is_there():
    sync, pc, phone, events = _sync("manual")
    with pytest.raises(ClipboardError) as empty:
        await sync.send()
    assert empty.value.code == "pc_empty"
    pc.copy(text("hello"))
    assert (await sync.send()).direction == "to_phone"
    phone.copy(text("from the phone"))
    assert (await sync.fetch()).direction == "to_pc"
    assert pc.writes == ["from the phone"] and phone.writes == [b"hello"]
    events.emit.assert_awaited_with("clipboard_synced", direction="to_pc", kind="text")
    pc.copy(Content("text", b"x" * (LIMIT_BYTES + 1)))
    with pytest.raises(ClipboardError) as big:
        await sync.send()
    assert big.value.code == "too_large"


@pytest.mark.asyncio
async def test_manual_mode_never_looks_by_itself():
    sync, pc, phone, _ = _sync("manual")
    pc.copy(text("a"))
    phone.copy(text("b"))
    await sync.tick()
    await sync.tick()
    assert phone.reads == 0 and not phone.writes and not pc.writes


@pytest.mark.asyncio
async def test_auto_copies_only_what_was_copied_after_it_started_and_without_echo():
    sync, pc, phone, _ = _sync()
    pc.copy(text("old"))
    await sync.tick()                                   # notes the state: "old" is not a new copy
    await sync.tick()
    assert not phone.writes
    pc.copy(text("new"))
    await sync.tick()
    await sync.tick()                                   # our own write on the phone is not read back
    assert phone.writes == [b"new"] and phone.reads == 0
    phone.copy(text("reply\nline"))
    await sync.tick()
    await sync.tick()
    assert pc.writes == ["reply\nline"] and phone.writes == [b"new"]


@pytest.mark.asyncio
async def test_auto_leaves_private_content_and_the_keyboards_single_letters():
    sync, pc, phone, _ = _sync()
    await sync.tick()
    pc.copy(text("password", private=True))
    await sync.tick()
    phone.copy(text("secret", private=True))
    await sync.tick()
    phone.copy(text("ş"))
    await sync.tick()
    assert not phone.writes and not pc.writes
