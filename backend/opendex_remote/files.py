"""What the user sends from the phone: files into Downloads\\OpenDeX, a text onto the clipboard, a
link into the browser. A file that was cut off goes on where it stopped, also after a restart: its
part stands under its number, and the digest at the end covers all of it.
"""
from __future__ import annotations

import asyncio
import contextlib
import errno
import hashlib
import logging
import os
import re
import secrets
import shutil
import sys
import time
import unicodedata
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any, BinaryIO, Protocol
from urllib.parse import urlsplit

from . import protocol
from .protocol import Problem

if TYPE_CHECKING:
    from .line_tcp import Channel

log = logging.getLogger(__name__)

LARGEST = 20 * 1024**3
LONGEST_TEXT = 1024 * 1024
ROOM = 200 * 1024 * 1024                       # is left free for Windows
KEPT_S = 3 * 24 * 3600                         # a part that nobody came back for
LONGEST_NAME, LONGEST_ENDING = 150, 20
REMEMBERED = 100
READ = 1024 * 1024
LOOK_S = 1.0
PICK_S = 120.0                                 # to choose something on the phone, and to send it

_RESERVED = re.compile(r"(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])", re.IGNORECASE)
_FULL = (errno.ENOSPC, errno.EDQUOT)


class Explorer(Protocol):
    """What Windows does with what has arrived (explorer.py)."""

    def downloads(self) -> Path: ...

    def mark(self, file: Path) -> None: ...

    def show(self, file: Path) -> None: ...

    def copy(self, text: str) -> None: ...

    def open(self, link: str) -> None: ...


@dataclass
class Incoming:
    number: str
    name: str
    size: int
    kind: str
    part: Path
    offset: int
    channel: Channel | None = None
    over: asyncio.Event = field(default_factory=asyncio.Event)


@dataclass
class Pick:
    """Something that a program on this PC waits for, and that the user chooses on the phone."""

    phone: str
    end: Callable[[list[Path]], None]
    timer: asyncio.TimerHandle
    files: list[str] | None = None             # None until the phone has said what was chosen


def safe_name(name: str) -> str:
    """A name that Windows takes and that says what it is: no path, no reserved word, nothing that
    turns the reading direction around to hide its ending."""
    name = re.split(r"[\\/]", name)[-1]
    name = "".join(char for char in name if not _is_hidden(char))
    name = re.sub(r'[<>:"|?*]', "_", name).strip(" ").rstrip(". ")
    stem, dot, ending = name.rpartition(".")
    if not stem or len(ending) > LONGEST_ENDING:
        stem, dot, ending = name, "", ""
    if _RESERVED.fullmatch(stem.partition(".")[0].rstrip(" ")):
        stem = f"_{stem}"
    room = LONGEST_NAME - len(dot + ending)
    return (stem[:room].rstrip(" ") + dot + ending) or "file"


def _is_hidden(char: str) -> bool:
    """Control characters, half a surrogate pair, and the marks for the writing direction."""
    return unicodedata.category(char) in ("Cc", "Cs") or char in "\u200e\u200f\u061c" or (
        "\u202a" <= char <= "\u202e" or "\u2066" <= char <= "\u2069")


def _take(part: Path, place: Path) -> Path:
    """FileExistsError when the place is taken. Renaming says so by itself only on Windows; elsewhere it writes over it."""
    if sys.platform == "win32":
        return part.rename(place)
    try:
        os.link(part, place)
    except FileExistsError:
        raise
    except OSError:                            # a file system without links
        return part.rename(place)
    part.unlink()
    return place


class Files:
    """One file at a time for each phone. `arrived` gets the kind and the name of what has come."""

    def __init__(
        self, explorer: Explorer, is_open: Callable[[], bool], arrived: Callable[[str, str], None],
    ) -> None:
        self._explorer = explorer
        self._is_open = is_open
        self._arrived = arrived
        self._folder: Path | None = None
        self._expected: dict[str, Incoming] = {}                 # by phone
        self._done: OrderedDict[str, Path | None] = OrderedDict()    # by number
        self._waiting: set[asyncio.Task[None]] = set()           # for the lock to be opened
        self._picks: dict[str, Pick] = {}

    async def folder(self) -> Path:
        if self._folder is None:
            self._folder = await asyncio.to_thread(self._prepare)
        return self._folder

    def _prepare(self) -> Path:
        folder = self._explorer.downloads() / "OpenDeX"
        folder.mkdir(parents=True, exist_ok=True)
        for part in folder.glob(".*.part"):
            with contextlib.suppress(OSError):
                if time.time() - part.stat().st_mtime > KEPT_S:
                    part.unlink()
        return folder

    def stop(self) -> None:
        for task in self._waiting:
            task.cancel()
        for pick in self._picks.values():
            pick.timer.cancel()

    # --- a file's way ---

    async def offer(self, phone: str, offer: dict[str, Any]) -> int | None:
        """From which byte on the phone shall send; None when the file is here already."""
        await self._end(phone)
        number, size = offer["file"], offer["size"]
        if number in self._done:               # its last word never reached the phone
            return None
        if size > (LARGEST if offer["kind"] == "file" else LONGEST_TEXT):
            raise Problem("too_big")
        try:
            folder = await self.folder()
            part = folder / f".{number}.part"
            offset = part.stat().st_size if part.exists() else 0
            if offset > size:
                part.unlink()
                offset = 0
            free = shutil.disk_usage(folder).free
        except OSError as error:
            raise _written(error) from None
        if size - offset > free - ROOM:
            raise Problem("no_space")
        self._expected[phone] = Incoming(number, offer["name"], size, offer["kind"], part, offset)
        return offset

    def expects(self, phone: str, number: str) -> bool:
        file = self._expected.get(phone)
        return file is not None and file.number == number and file.channel is None

    async def receive(self, phone: str, channel: Channel) -> str | None:
        """Reads the file from its own channel. `done`, the name of a problem, or None when the
        line ended before the file: then the part stays for the next offer."""
        file = self._expected[phone]
        file.channel = channel
        try:
            is_whole = await self._write(file, channel)
            if is_whole:
                await self._finish(file)
                return "done"
            return None
        except (Problem, OSError) as error:
            problem = error if isinstance(error, Problem) else _written(error)
            log.info("a file failed: %s", problem.code)
            await asyncio.to_thread(file.part.unlink, missing_ok=True)
            return problem.code
        finally:
            file.over.set()
            if self._expected.get(phone) is file:
                del self._expected[phone]

    async def _write(self, file: Incoming, channel: Channel) -> bool:
        """Whether the whole file is here. Raises Problem when it is not the phone's file."""
        digest = hashlib.sha256()
        with await asyncio.to_thread(_reopen, file, digest) as part:
            size = file.offset
            while (frame := await channel.read()) is not None:
                kind, body = frame
                if kind == protocol.FILE_END:
                    if size != file.size or body != digest.digest():
                        raise Problem("hash_mismatch")
                    return True
                size += len(body)
                if size > file.size:
                    raise Problem("hash_mismatch")
                await asyncio.to_thread(_add, part, digest, body)
        return False

    async def _finish(self, file: Incoming) -> None:
        if file.kind == "file":
            place: Path | None = await asyncio.to_thread(self._put, file)
            self._arrived("file", file.name)
        else:
            place = None
            text = await asyncio.to_thread(file.part.read_text, "utf-8", "replace")
            await asyncio.to_thread(file.part.unlink)
            task = asyncio.create_task(self._hand_over(file.kind, text))
            self._waiting.add(task)
            task.add_done_callback(self._waiting.discard)
        self._done[file.number] = place
        while len(self._done) > REMEMBERED:
            self._done.popitem(last=False)
        self._look_at_picks()

    def _put(self, file: Incoming) -> Path:
        """Under its own name, and never in the place of another file."""
        self._explorer.mark(file.part)
        name = safe_name(file.name)
        wanted = file.part.with_name(name)
        count = 1
        while True:
            place = wanted if count == 1 else wanted.with_stem(f"{wanted.stem} ({count})")
            count += 1
            if place.exists() or place.is_symlink():
                continue
            try:
                return _take(file.part, place)
            except FileExistsError:            # it came at the same moment
                continue

    async def _hand_over(self, kind: str, text: str) -> None:
        """Behind the lock screen nobody would see it, so it waits there."""
        while not self._is_open():
            await asyncio.sleep(LOOK_S)
        link = text.strip()
        if kind == "link" and is_web(link):
            await asyncio.to_thread(self._explorer.open, link)
            return
        try:
            await asyncio.to_thread(self._explorer.copy, text)
        except OSError as error:
            log.warning("the clipboard is taken: %s", error.errno)
        else:
            self._arrived("text", "")

    # --- what the phone says about it ---

    def drop(self, phone: str) -> None:
        """The phone left or has another file: what was coming ends here. Its part stays."""
        file = self._expected.pop(phone, None)
        if file is not None and file.channel is not None:
            file.channel.close()

    async def _end(self, phone: str) -> None:
        """As `drop`, and waits until nothing is written any more."""
        file = self._expected.get(phone)
        self.drop(phone)
        if file is not None and file.channel is not None:
            await file.over.wait()

    async def cancel(self, phone: str, number: str) -> None:
        """The user changed their mind, so the part goes too."""
        self.give_up(number)
        file = self._expected.get(phone)
        if file is not None and file.number == number:
            await self._end(phone)
        with contextlib.suppress(OSError):     # then it goes with the old ones
            (await self.folder() / f".{number}.part").unlink(missing_ok=True)

    async def show(self, number: str | None = None) -> None:
        """Opens the folder with this file selected; without one, with the last."""
        places = [place for place in self._done.values() if place is not None]
        place = self._done.get(number) if number else places[-1] if places else None
        if place is None or not place.exists():
            raise Problem("source_lost")
        await asyncio.to_thread(self._explorer.show, place)


    # --- what a program on this PC waits for ---

    def pick(self, phone: str, end: Callable[[list[Path]], None]) -> str:
        """The number of a new request. `end` gets the files once all of them are here, in the order
        in which they were chosen; nothing when the user chose none, or took too long. What comes
        later is an ordinary file."""
        number = secrets.token_hex(8)
        timer = asyncio.get_running_loop().call_later(PICK_S, self._end_pick, number, [])
        self._picks[number] = Pick(phone, end, timer)
        return number

    def chosen(self, phone: str, number: str, files: list[str]) -> None:
        pick = self._picks.get(number)
        if pick is not None and pick.phone == phone:
            pick.files = files
            self._look_at_picks()

    def give_up(self, number: str) -> None:
        """This file will not come. Whoever waits gets the others."""
        for pick in self._picks.values():
            if pick.files and number in pick.files:
                pick.files.remove(number)
        self._look_at_picks()

    def _look_at_picks(self) -> None:
        for number, pick in list(self._picks.items()):
            if pick.files is not None and all(file in self._done for file in pick.files):
                places = [self._done[file] for file in pick.files]
                self._end_pick(number, [place for place in places if place is not None])

    def _end_pick(self, number: str, files: list[Path]) -> None:
        pick = self._picks.pop(number)
        pick.timer.cancel()
        pick.end(files)


def is_web(link: str) -> bool:
    try:
        parts = urlsplit(link)
        return parts.scheme in ("http", "https") and bool(parts.hostname) and link.isprintable()
    except ValueError:
        return False


def _reopen(file: Incoming, digest: Any) -> BinaryIO:
    """The part, ready for what is missing, with what it has already in the digest."""
    file.part.touch()
    part = file.part.open("r+b")
    while piece := part.read(READ):
        digest.update(piece)
    return part


def _add(part: BinaryIO, digest: Any, body: bytes) -> None:
    part.write(body)
    digest.update(body)


def _written(error: OSError) -> Problem:
    is_full = error.errno in _FULL or getattr(error, "winerror", None) == 112
    return Problem("no_space" if is_full else "write_failed")
