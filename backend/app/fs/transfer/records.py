"""What a transfer is made of: its options, its planned folders and files, the job record the UI reads."""
from __future__ import annotations

import asyncio
import logging
import secrets
import time
from collections import deque
from dataclasses import dataclass
from typing import Any, Literal, Protocol
from collections.abc import Callable

from ..errors import FsError
from ..models import Entry, Location
from ..names import comparison_key
from ..providers.base import FsProvider

log = logging.getLogger("app.fs.transfer")

Op = Literal["copy", "move"]
Policy = Literal["ask", "replace", "skip", "keep_both", "replace_if_newer"]
State = Literal["queued", "scanning", "running", "waiting", "paused", "completed", "failed", "cancelled"]
POLICIES = ("ask", "replace", "skip", "keep_both", "replace_if_newer")
RESOLUTIONS = ("replace", "skip", "keep_both")
TERMINAL: frozenset[str] = frozenset({"completed", "failed", "cancelled"})
MAX_SOURCES = 5000
MAX_RECORDED = 50                        # errors / renames kept on a job
RETRIES = 2
RETRY_DELAY_S = 1.0
DEVICE_WAIT_S = 600.0
DEVICE_PROBE_S = 10.0                    # how often a parked job asks the phone itself
PROBE_TIMEOUT_S = 5.0
EMIT_INTERVAL_S = 0.2
CHANGED_INTERVAL_S = 1.0
SPEED_WINDOW_S = 3.0
MEDIA_EXTENSIONS = frozenset({
    "jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp", "mp4", "mkv", "webm", "3gp", "mov", "avi",
    "mp3", "m4a", "flac", "ogg", "opus", "wav", "aac", "pdf",
})
TRANSIENT = frozenset({"timeout", "io", "device_offline"})


class Store(Protocol):
    """What the engine reports to persistence (the file system's SQLite tables — or nothing, in tests)."""

    async def save_job(self, snapshot: dict[str, Any]) -> None: ...

    async def add_partial(self, provider: str, device: str | None, path: str, job_id: str) -> None: ...

    async def remove_partial(self, provider: str, device: str | None, path: str) -> None: ...

    async def sweep_job(self, job_id: str) -> None:
        """Deletes the temp files this job recorded and left behind (cancel / failure), then forgets them."""


class NullStore:
    async def save_job(self, snapshot: dict[str, Any]) -> None: ...

    async def add_partial(self, provider: str, device: str | None, path: str, job_id: str) -> None: ...

    async def remove_partial(self, provider: str, device: str | None, path: str) -> None: ...

    async def sweep_job(self, job_id: str) -> None: ...


ProviderFor = Callable[[Location], FsProvider]
Emit = Callable[[str, dict[str, Any]], None]


@dataclass(slots=True)
class DirTask:
    src: Location
    dest: Location                       # the folder to create (or merge into)
    parent: DirTask | None = None
    pending: int = 0                     # files under it not yet moved (move only)
    keep: bool = False                   # something under it stays behind (skipped / failed / a link): the source folder stays
    broken: bool = False                 # it could not be created: nothing under it is transferred


@dataclass(slots=True)
class ResumePoint:
    """What an interrupted copy left behind: `offset` bytes of the file are in the kept temporary file `temp`."""
    offset: int
    temp: str
    size: int                            # the source's size when those bytes were read
    mtime: float                         # ... and its modification time: both must still match before the bytes are trusted


@dataclass(slots=True)
class FileTask:
    src: Location
    dest_dir: Location                   # the folder the file goes into
    name: str                            # its name there, before conflict handling
    size: int
    mtime: float
    owner: DirTask | None = None         # the planned folder it belongs to (None: a file picked directly)
    decided: tuple[str, bool] | None = None   # (final name, overwrite) once conflict handling is done — a retry keeps it
    counted: int = 0                     # bytes of this file already added to the job (taken back on a retry)
    attempts: int = 0
    resume: ResumePoint | None = None    # set while a cut copy waits to be continued (providers permitting)
    digest: Any = None                   # the running hash of the bytes before `resume.offset` (verify jobs)
    copied: bool = False                 # it is at the destination, checked: a move only has to delete the source now
    reached: int = 0                     # the furthest byte any cut attempt got to: only going PAST it counts as progress


@dataclass(slots=True)
class Conflict:
    name: str
    incoming: dict[str, Any]
    existing: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return {"name": self.name, "incoming": self.incoming, "existing": self.existing,
                "choices": list(RESOLUTIONS)}


@dataclass(slots=True)
class TransferSpec:
    op: Op
    sources: list[Location]
    dest: Location
    policy: Policy = "ask"
    verify: bool = False


class TransferJob:
    """The mutable record of one transfer. Everything the UI shows comes from `snapshot()`."""

    def __init__(self, spec: TransferSpec, clock: Callable[[], float]) -> None:
        self.id = secrets.token_hex(6)
        self.tag = self.id[:8]
        self.spec = spec
        self.policy: Policy = spec.policy
        self.state: State = "queued"
        self.pause_reason: str | None = None
        self.created = time.time()
        self.started: float | None = None
        self.finished: float | None = None
        self.scanned = 0
        self.total_files = 0
        self.total_bytes = 0
        self.done_files = 0
        self.done_bytes = 0
        self.skipped = 0
        self.failed = 0
        self.current: list[str] = []
        self.errors: list[dict[str, Any]] = []
        self.renamed: list[dict[str, str]] = []
        self.conflict: Conflict | None = None
        self.error: dict[str, Any] | None = None
        self.task: asyncio.Task | None = None
        self.gate = asyncio.Event()                         # cleared while paused
        self.gate.set()
        self.answer: asyncio.Future[tuple[str, bool]] | None = None
        self.ask_lock = asyncio.Lock()
        self.cancelled = False
        self.dirs: list[DirTask] = []
        self.files: list[FileTask] = []
        self.touched: dict[str, Location] = {}               # folders whose content changed
        self.media: list[str] = []                           # files the phone's media scanner should learn about
        self._clock = clock
        self._samples: deque[tuple[float, int]] = deque()

    # ------------------------------------------------------------------ progress

    def sample(self) -> None:
        now = self._clock()
        self._samples.append((now, self.done_bytes))
        while self._samples and now - self._samples[0][0] > SPEED_WINDOW_S:
            self._samples.popleft()

    @property
    def speed(self) -> float:
        if len(self._samples) < 2:
            return 0.0
        (t0, b0), (t1, b1) = self._samples[0], self._samples[-1]
        return max(0.0, (b1 - b0) / (t1 - t0)) if t1 > t0 else 0.0

    @property
    def eta(self) -> float | None:
        remaining = self.total_bytes - self.done_bytes
        return remaining / self.speed if self.speed > 0 and remaining > 0 else None

    def give_up_on(self, task: FileTask, error: FsError | None) -> None:
        """A file that will not be transferred: out of the totals (so the bar can still reach 100 %), into the tallies."""
        self.total_files -= 1
        self.total_bytes -= task.size
        if error is None:
            self.skipped += 1
        else:
            self.failed += 1
            if len(self.errors) < MAX_RECORDED:
                self.errors.append({"name": task.name, **error.to_dict()})
        node = task.owner
        while node is not None:
            node.keep = True
            node = node.parent

    def note_rename(self, original: str, final: str) -> None:
        if len(self.renamed) < MAX_RECORDED:
            self.renamed.append({"from": original, "to": final})

    @property
    def public_state(self) -> State:
        """What the UI is told. `state` is the engine's own phase (scanning / running …); a job whose gate is shut — the
        user paused it, or a vanished device parked it — is `paused`, whatever phase it stopped in. A pending conflict
        stays `waiting`: that card needs the user's answer, and the pause only takes hold again once it is given."""
        if self.pause_reason is not None and self.state not in TERMINAL and self.state != "waiting":
            return "paused"
        return self.state

    def snapshot(self) -> dict[str, Any]:
        eta = self.eta
        return {
            "id": self.id,
            "op": self.spec.op,
            "state": self.public_state,
            "pause_reason": self.pause_reason,
            "policy": self.policy,
            "verify": self.spec.verify,
            "sources": [{"provider": s.provider, "device": s.device, "path": s.path} for s in self.spec.sources[:20]],
            "source_count": len(self.spec.sources),
            "dest": {"provider": self.spec.dest.provider, "device": self.spec.dest.device, "path": self.spec.dest.path},
            "scanned": self.scanned,
            "total_files": self.total_files,
            "total_bytes": self.total_bytes,
            "done_files": self.done_files,
            "done_bytes": self.done_bytes,
            "skipped": self.skipped,
            "failed": self.failed,
            "speed": round(self.speed),
            "eta": None if eta is None else round(eta),
            "current": list(self.current),
            "errors": list(self.errors),
            "renamed": list(self.renamed),
            "conflict": self.conflict.to_dict() if self.conflict else None,
            "error": self.error,
            "created": self.created,
            "started": self.started,
            "finished": self.finished,
        }


class DirIndex:
    """What a destination folder holds, read ONCE and kept current as this job adds to it, compared the way that
    destination compares names. One lock per folder: two workers can never claim the same name."""

    def __init__(self) -> None:
        self._entries: dict[str, dict[str, Entry]] = {}
        self._claimed: dict[str, set[str]] = {}
        self._locks: dict[str, asyncio.Lock] = {}

    def lock(self, loc: Location) -> asyncio.Lock:
        return self._locks.setdefault(loc.key(), asyncio.Lock())

    async def load(self, loc: Location, provider: FsProvider) -> tuple[dict[str, Entry], set[str]]:
        key = loc.key()
        if key not in self._entries:
            entries: dict[str, Entry] = {}
            try:
                async for page in provider.list(loc.path):
                    for entry in page:
                        entries[comparison_key(entry.name, casefold=provider.casefold)] = entry
            except FsError as exc:
                if exc.code != "not_found":              # a folder this job is about to create: nothing in it yet
                    raise
            self._entries[key] = entries
            self._claimed[key] = set()
        return self._entries[key], self._claimed[key]
