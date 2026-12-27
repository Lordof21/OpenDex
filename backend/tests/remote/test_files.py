"""What the phone sends: names, broken lines, digests, texts and links (files.py)."""
from __future__ import annotations

import asyncio
import hashlib
import os
import time
from pathlib import Path
from typing import Any

import pytest
from remote_fakes import Pc, PhoneEnd

from opendex_remote import app, files, protocol
from opendex_remote.files import LONGEST_NAME, is_web, safe_name
from opendex_remote.tray import Texts, news

NUMBER = "f" * 16
CONTENT = bytes(range(256)) * 1_000            # two frames


@pytest.mark.parametrize("name, safe", [
    ("photo.jpg", "photo.jpg"), ("Ödev (son).docx", "Ödev (son).docx"), ("a.tar.gz", "a.tar.gz"),
    ("👨‍👩‍👧.png", "👨‍👩‍👧.png"), (".gitignore", ".gitignore"),
    ("..\\..\\Startup\\x.bat", "x.bat"), ("../../etc/passwd", "passwd"), ("C:\\a.txt", "a.txt"),
    ("..", "file"), (".", "file"), ("", "file"), ("   ", "file"), ("/", "file"), ("...", "file"),
    ("a.txt.", "a.txt"), ("a.txt . .", "a.txt"), (" a.txt", "a.txt"), ("a\n\tb.txt", "ab.txt"),
    ("con", "_con"), ("CON.txt", "_CON.txt"), ("nul.tar.gz", "_nul.tar.gz"), ("COM1", "_COM1"),
    ("lpt9.pdf", "_lpt9.pdf"), ("com¹.txt", "_com¹.txt"), ("CONOUT$", "_CONOUT$"),
    ("con .txt", "_con.txt"), ("contract.txt", "contract.txt"), ("com10.txt", "com10.txt"),
    ('a<b>c:d"e|f?g*.txt', "a_b_c_d_e_f_g_.txt"), ("a.txt:hidden", "a.txt_hidden"),
    ("photo\u202egpj.exe", "photogpj.exe"), ("\ud800a.txt", "a.txt"),
])
def test_a_name_that_windows_takes(name: str, safe: str) -> None:
    assert safe_name(name) == safe


def test_a_long_name_keeps_its_ending() -> None:
    assert safe_name("a" * 300 + ".jpeg") == "a" * (LONGEST_NAME - 5) + ".jpeg"
    assert len(safe_name("a." + "b" * 300)) == LONGEST_NAME


@pytest.mark.parametrize("link, is_one", [
    ("https://example.com/a?b=c", True), ("http://10.0.0.1:80", True), ("https://ö.example", True),
    ("file:///C:/x.exe", False), ("ms-settings:", False), ("javascript:alert(1)", False),
    ("https://", False), ("https://a\n.example", False), ("http://[", False), ("C:\\x.exe", False),
])
def test_only_a_web_address_is_opened(link: str, is_one: bool) -> None:
    assert is_web(link) == is_one


def test_the_notice(tmp_path: Path) -> None:
    texts = Texts(tmp_path / "none.json")
    assert news(["a.jpg"], texts) == "From the phone: a.jpg"
    assert news(["a.jpg", "b.jpg"], texts) == "2 files from the phone"
    assert news([], texts) == "The text from the phone is on the clipboard"


class Sender:
    """The phone's side of a file."""

    def __init__(self, pc: Pc, phone: PhoneEnd) -> None:
        self.pc = pc
        self.phone = phone

    def offer(self, size: int, number: str = NUMBER, **more: Any) -> None:
        fields = {"name": "a.bin", "mime": "", "kind": "file", **more}
        self.phone.tell("file.offer", file=number, size=size, **fields)

    async def open(self, number: str = NUMBER) -> PhoneEnd:
        line = PhoneEnd(self.phone.port, self.phone.phone, self.phone.key)
        assert (await line.connect(ch="file", file=number) or {}).get("t") == "ready"
        return line

    async def send(
        self, content: bytes, offset: int = 0, number: str = NUMBER, digest: bytes | None = None,
    ) -> None:
        line = await self.open(number)
        for at in range(offset, len(content), protocol.FILE_LIMIT):
            piece = content[at:at + protocol.FILE_LIMIT]
            line.writer.write(protocol.encode(protocol.FILE_CHUNK, piece))
        end = digest or hashlib.sha256(content).digest()
        line.writer.write(protocol.encode(protocol.FILE_END, end))

    async def whole(self, content: bytes, number: str = NUMBER, **more: Any) -> None:
        self.offer(len(content), number, **more)
        assert (await self.phone.hears("file.accept"))["offset"] == 0
        await self.send(content, number=number)
        assert (await self.phone.hears("file.state"))["state"] == "done"


@pytest.fixture
def sender(pc: Pc, phone: PhoneEnd) -> Sender:
    return Sender(pc, phone)


@pytest.fixture
def folder(pc: Pc) -> Path:
    return pc.explorer.folder / "OpenDeX"


async def test_a_file_arrives_under_its_name(
    pc: Pc, phone: PhoneEnd, sender: Sender, folder: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(app, "NEWS_S", 0.05)
    await sender.whole(CONTENT, "1" * 16)
    await sender.whole(b"other", "2" * 16)
    assert (folder / "a.bin").read_bytes() == CONTENT
    assert (folder / "a (2).bin").read_bytes() == b"other"
    assert len(list(folder.iterdir())) == 2
    assert pc.explorer.marked == ["." + "1" * 16 + ".part", "." + "2" * 16 + ".part"]
    await pc.until(lambda: pc.tray.news == [["a.bin", "a.bin"]])
    phone.tell("file.show", rid=1, file="1" * 16)
    assert (await phone.hears("result"))["ok"]
    assert pc.explorer.shown == ["a.bin"]
    phone.tell("file.show", rid=2, file="3" * 16)
    assert (await phone.hears("result"))["code"] == "source_lost"


async def test_an_empty_file(sender: Sender, folder: Path) -> None:
    await sender.whole(b"")
    assert (folder / "a.bin").read_bytes() == b""


async def test_it_goes_on_where_it_stopped(
    pc: Pc, phone: PhoneEnd, sender: Sender, folder: Path,
) -> None:
    offset = 0
    for cut in (protocol.FILE_LIMIT, 1_000, 70_000):
        sender.offer(len(CONTENT))
        assert (await phone.hears("file.accept"))["offset"] == offset
        line = await sender.open()
        piece = CONTENT[offset:offset + cut]
        line.writer.write(protocol.encode(protocol.FILE_CHUNK, piece))
        await line.writer.drain()
        line.writer.close()
        offset += len(piece)
        await pc.until(lambda: not pc.remote.files.expects(phone.phone, NUMBER)
                       and not pc.remote.files._expected)
    sender.offer(len(CONTENT))
    assert (await phone.hears("file.accept"))["offset"] == offset
    await sender.send(CONTENT, offset)
    assert (await phone.hears("file.state"))["state"] == "done"
    assert (folder / "a.bin").read_bytes() == CONTENT


async def test_a_second_offer_waits_for_the_first_to_be_written(
    phone: PhoneEnd, sender: Sender,
) -> None:
    sender.offer(len(CONTENT))
    await phone.hears("file.accept")
    line = await sender.open()
    line.writer.write(protocol.encode(protocol.FILE_CHUNK, CONTENT[:9_000]))
    await line.writer.drain()
    sender.offer(len(CONTENT))
    offset = (await phone.hears("file.accept"))["offset"]
    await sender.send(CONTENT, offset)
    assert (await phone.hears("file.state"))["state"] == "done"


async def test_another_content_starts_anew(phone: PhoneEnd, sender: Sender, folder: Path) -> None:
    sender.offer(5)
    await phone.hears("file.accept")
    await sender.send(b"hello", digest=b"\0" * 32)
    assert (await phone.hears("file.state"))["code"] == "hash_mismatch"
    assert list(folder.iterdir()) == []
    await sender.whole(b"hello")


async def test_more_than_was_offered_is_refused(phone: PhoneEnd, sender: Sender) -> None:
    sender.offer(3)
    await phone.hears("file.accept")
    await sender.send(b"hello")
    assert (await phone.hears("file.state"))["code"] == "hash_mismatch"


async def test_what_came_already_is_not_taken_twice(
    phone: PhoneEnd, sender: Sender, folder: Path,
) -> None:
    await sender.whole(b"hello")
    sender.offer(5)
    assert (await phone.hears("file.state"))["state"] == "done"
    assert len(list(folder.iterdir())) == 1


async def test_no_room_and_too_big(
    phone: PhoneEnd, sender: Sender, monkeypatch: pytest.MonkeyPatch,
) -> None:
    sender.offer(files.LARGEST + 1)
    assert (await phone.hears("file.state"))["code"] == "too_big"
    monkeypatch.setattr(files, "ROOM", 2**60)
    sender.offer(1)
    assert (await phone.hears("file.state"))["code"] == "no_space"


async def test_a_cancelled_file_leaves_nothing(
    pc: Pc, phone: PhoneEnd, sender: Sender, folder: Path,
) -> None:
    sender.offer(len(CONTENT))
    await phone.hears("file.accept")
    line = await sender.open()
    line.writer.write(protocol.encode(protocol.FILE_CHUNK, CONTENT[:9_000]))
    await line.writer.drain()
    await pc.until(lambda: len(list(folder.iterdir())) == 1)
    phone.tell("file.cancel", file=NUMBER)
    assert await line.is_dropped()
    await pc.until(lambda: list(folder.iterdir()) == [])


async def test_a_channel_without_an_offer_is_closed(sender: Sender) -> None:
    line = PhoneEnd(sender.phone.port, sender.phone.phone, sender.phone.key)
    assert await line.connect(ch="file", file=NUMBER) is None


async def test_without_the_permission_nothing_comes(
    pc: Pc, phone: PhoneEnd, sender: Sender,
) -> None:
    await pc.remote.set_control(pc.store.all()[0], False)
    sender.offer(5)
    assert (await phone.hears("file.state"))["code"] == "permission_off"


async def test_a_text_and_a_link_wait_behind_the_lock_screen(
    pc: Pc, sender: Sender, folder: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(files, "LOOK_S", 0.01)
    pc.win.is_open = False
    await sender.whole("Merhaba 👋".encode(), "1" * 16, kind="text")
    await sender.whole(b"https://example.com", "2" * 16, kind="link")
    await sender.whole(b"calc.exe", "3" * 16, kind="link")
    await asyncio.sleep(0.05)
    assert pc.explorer.copied == pc.explorer.opened == []
    pc.win.is_open = True
    await pc.until(lambda: len(pc.explorer.copied) == 2 and bool(pc.explorer.opened))     # each waits on its own
    assert set(pc.explorer.copied) == {"Merhaba 👋", "calc.exe"}
    assert pc.explorer.opened == ["https://example.com"]
    assert list(folder.iterdir()) == []


async def test_a_part_that_nobody_came_back_for_goes(
    phone: PhoneEnd, sender: Sender, folder: Path,
) -> None:
    folder.mkdir()
    old, young = folder / ".1.part", folder / ".2.part"
    for part in (old, young):
        part.write_bytes(b"x")
    long_ago = time.time() - files.KEPT_S - 60
    os.utime(old, (long_ago, long_ago))
    sender.offer(1)
    await phone.hears("file.accept")
    assert not old.exists() and young.exists()


async def test_over_the_wireless_line(pc: Pc) -> None:
    phone = await pc.wifi()
    await phone.connect()
    phone.tell("file.offer", file=NUMBER, name="a.bin", size=len(CONTENT), mime="", kind="file")
    assert (await phone.hears("file.accept"))["offset"] == 0
    line = phone.beside()
    assert (await line.connect(ch="file", file=NUMBER) or {})["t"] == "ready"
    for at in range(0, len(CONTENT), protocol.FILE_LIMIT):
        piece = CONTENT[at:at + protocol.FILE_LIMIT]
        line.writer.write(protocol.encode(protocol.FILE_CHUNK, piece))
    line.writer.write(protocol.encode(protocol.FILE_END, hashlib.sha256(CONTENT).digest()))
    assert (await phone.hears("file.state"))["state"] == "done"
    assert (pc.explorer.folder / "OpenDeX" / "a.bin").read_bytes() == CONTENT


# --- what a program on the PC waits for ---

class Asked:
    """OpenDeX's side: the number of a request, and what has come of it."""

    def __init__(self, pc: Pc, phone: PhoneEnd) -> None:
        self.ends: list[list[str]] = []
        self.number = pc.remote.files.pick(phone.phone, self._end)

    def _end(self, files: list[Path]) -> None:
        self.ends.append([file.name for file in files])


async def test_the_files_come_in_the_order_of_the_choice(
    pc: Pc, phone: PhoneEnd, sender: Sender,
) -> None:
    asked = Asked(pc, phone)
    phone.tell("pick.done", pick=asked.number, files=["1" * 16, "2" * 16])
    await sender.whole(b"b", "2" * 16, name="b.jpg", pick=asked.number)
    assert asked.ends == []
    await sender.whole(b"a", "1" * 16, name="a.jpg", pick=asked.number)
    assert asked.ends == [["a.jpg", "b.jpg"]]
    phone.tell("pick.done", pick=asked.number, files=["1" * 16])
    await sender.whole(b"c", "3" * 16)
    assert len(asked.ends) == 1, "it ends once"


async def test_the_list_may_come_after_its_files(pc: Pc, phone: PhoneEnd, sender: Sender) -> None:
    asked = Asked(pc, phone)
    await sender.whole(b"a", "1" * 16, name="a.jpg", pick=asked.number)
    phone.tell("pick.done", pick=asked.number, files=["1" * 16])
    await pc.until(lambda: asked.ends == [["a.jpg"]])


async def test_nothing_was_chosen(pc: Pc, phone: PhoneEnd) -> None:
    asked = Asked(pc, phone)
    phone.tell("pick.done", pick="f" * 16, files=[])
    phone.tell("pick.done", pick=asked.number, files=[])
    await pc.until(lambda: asked.ends == [[]])


async def test_a_file_that_does_not_come_is_not_waited_for(
    pc: Pc, phone: PhoneEnd, sender: Sender,
) -> None:
    asked = Asked(pc, phone)
    phone.tell("pick.done", pick=asked.number, files=["1" * 16, "2" * 16, "3" * 16])
    await sender.whole(b"a", "1" * 16, name="a.jpg")
    sender.offer(files.LARGEST + 1, "2" * 16)
    assert (await phone.hears("file.state"))["code"] == "too_big"
    assert asked.ends == []
    phone.tell("file.cancel", file="3" * 16)
    await pc.until(lambda: asked.ends == [["a.jpg"]])


async def test_who_takes_too_long(
    pc: Pc, phone: PhoneEnd, sender: Sender, folder: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(files, "PICK_S", 0.05)
    asked = Asked(pc, phone)
    phone.tell("pick.done", pick=asked.number, files=["1" * 16])
    await pc.until(lambda: asked.ends == [[]])
    await sender.whole(b"a", "1" * 16, name="late.jpg", pick=asked.number)
    assert (folder / "late.jpg").exists() and len(asked.ends) == 1


async def test_another_phone_does_not_answer_for_it(pc: Pc, phone: PhoneEnd) -> None:
    asked = Asked(pc, phone)
    pc.remote.files.chosen("9" * 16, asked.number, [])
    assert asked.ends == []


def test_a_place_that_is_taken_at_the_last_moment_is_not_written_over(tmp_path: Path) -> None:
    from opendex_remote.files import _take

    part, place = tmp_path / "a.part", tmp_path / "a.txt"
    part.write_text("new")
    place.write_text("old")
    with pytest.raises(FileExistsError):
        _take(part, place)
    assert place.read_text() == "old" and part.exists()
