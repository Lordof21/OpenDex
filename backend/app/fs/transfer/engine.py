"""TransferEngine: the job API and a job's outer life. Planning and copying come from the mixins."""
from __future__ import annotations

import asyncio
import contextlib
import time
from typing import Any
from collections.abc import Awaitable, Callable

from ..errors import FsError
from ..models import Location
from .records import (
    CHANGED_INTERVAL_S, EMIT_INTERVAL_S, MAX_SOURCES, POLICIES, RESOLUTIONS, TERMINAL, DirIndex, Emit, NullStore, ProviderFor, Store,
    TransferJob, TransferSpec, log,
)
from .files import FilesMixin
from .folders import FoldersMixin


class TransferEngine(FoldersMixin, FilesMixin):
    def __init__(
        self,
        provider_for: ProviderFor,
        *,
        emit: Emit,
        store: Store | None = None,
        workers: int = 3,
        max_jobs: int = 2,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._provider_for = provider_for
        self._emit = emit
        self._store: Store = store or NullStore()
        self._workers = max(1, workers)
        self._slots = asyncio.Semaphore(max(1, max_jobs))
        self._clock = clock
        self._sleep = sleep
        self._jobs: dict[str, TransferJob] = {}
        self._last_emit: dict[str, float] = {}
        self._changed_at: dict[str, float] = {}
        self._online: dict[str, asyncio.Event] = {}
        self._came_back: dict[str, int] = {}                       # device -> how often `device_online` was told of it

    # ------------------------------------------------------------------ the API

    def create(self, spec: TransferSpec) -> TransferJob:
        """Validates (synchronously, so a bad request is an HTTP error, not a failed job) and queues the job."""
        if spec.op not in ("copy", "move") or spec.policy not in POLICIES:
            raise FsError("bad_request")
        if not spec.sources or len(spec.sources) > MAX_SOURCES:
            raise FsError("bad_request", "Kaynak listesi boş ya da çok uzun.")
        dest_provider = self._provider_for(spec.dest)
        dest = Location(spec.dest.provider, dest_provider.canonical(spec.dest.path), spec.dest.device)
        sources = []
        for src in spec.sources:                                   # a link is a source in its own right: never followed
            sources.append(Location(src.provider, self._provider_for(src).canonical(src.path, follow_leaf=False), src.device))
        if len({s.key() for s in sources}) != len(sources):
            raise FsError("bad_request", "Aynı öğe birden fazla kez seçilmiş.")
        job = TransferJob(TransferSpec(spec.op, sources, dest, spec.policy, spec.verify), self._clock)
        self._jobs[job.id] = job
        job.task = asyncio.create_task(self._supervise(job), name=f"fs-transfer-{job.id}")
        self._publish(job, force=True)
        return job

    def get(self, job_id: str) -> TransferJob:
        job = self._jobs.get(job_id)
        if job is None:
            raise FsError("not_found", "İşlem bulunamadı.")
        return job

    def list(self) -> list[dict[str, Any]]:
        return [j.snapshot() for j in sorted(self._jobs.values(), key=lambda j: j.created)]

    def pause(self, job_id: str) -> None:
        job = self.get(job_id)
        if job.state not in TERMINAL and job.pause_reason is None:
            job.pause_reason = "user"
            job.gate.clear()
            self._publish(job, force=True)

    def resume(self, job_id: str) -> None:
        """Continues a job the user paused — or one parked for a missing device (the user says: try now)."""
        job = self.get(job_id)
        if job.pause_reason == "user":
            job.pause_reason = None
            job.gate.set()
            self._publish(job, force=True)
        elif job.pause_reason == "device_offline":
            for event in self._online.values():
                event.set()

    def cancel(self, job_id: str) -> None:
        job = self.get(job_id)
        if job.state in TERMINAL:
            return
        job.cancelled = True
        job.gate.set()
        if job.answer is not None and not job.answer.done():
            job.answer.cancel()
        if job.task is not None:
            job.task.cancel()

    def remove(self, job_id: str) -> None:
        job = self.get(job_id)
        if job.state not in TERMINAL:
            raise FsError("busy", "Çalışan işlem silinemez; önce iptal edin.")
        del self._jobs[job_id]
        self._last_emit.pop(job_id, None)

    def clear_finished(self) -> int:
        done = [j.id for j in self._jobs.values() if j.state in TERMINAL]
        for job_id in done:
            self.remove(job_id)
        return len(done)

    def resolve(self, job_id: str, resolution: str, apply_to_all: bool) -> None:
        job = self.get(job_id)
        if resolution not in RESOLUTIONS:
            raise FsError("bad_request")
        if job.answer is None or job.answer.done():
            raise FsError("conflict_pending", "Bekleyen bir çakışma yok.")
        job.answer.set_result((resolution, bool(apply_to_all)))

    def device_online(self, serial: str) -> None:
        """The service reports a device reachable again: jobs parked for it go on."""
        self._came_back[serial] = self._came_back.get(serial, 0) + 1
        event = self._online.get(serial)
        if event is not None:
            event.set()

    async def aclose(self) -> None:
        tasks = [j.task for j in self._jobs.values() if j.task is not None]
        for job in list(self._jobs.values()):
            self.cancel(job.id)
        for task in tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task

    # ------------------------------------------------------------------ emitting

    def _publish(self, job: TransferJob, *, force: bool = False) -> None:
        now = self._clock()
        if not force and now - self._last_emit.get(job.id, -1e9) < EMIT_INTERVAL_S:
            return
        self._last_emit[job.id] = now
        self._emit("fs_transfer", job.snapshot())

    def _changed(self, loc: Location, *, force: bool = False) -> None:
        """A folder this job changed: open listings of it refresh (a folder at most once a second while a job runs)."""
        key, now = loc.key(), self._clock()
        if force or now - self._changed_at.get(key, -1e9) >= CHANGED_INTERVAL_S:
            self._changed_at[key] = now
            self._emit("fs_changed", {"provider": loc.provider, "device": loc.device, "path": loc.path})

    # ------------------------------------------------------------------ the job

    async def _supervise(self, job: TransferJob) -> None:
        try:
            async with self._slots:                                 # a third job waits here, `queued`, and can be cancelled there
                job.started = time.time()
                await self._run(job)
            job.state = "cancelled" if job.cancelled else ("failed" if job.failed and not job.done_files else "completed")
        except asyncio.CancelledError:
            job.state = "cancelled"
        except FsError as exc:
            job.state, job.error = "failed", exc.to_dict()
        except Exception as exc:  # one job's bug must not take the engine down
            log.exception("[fs] transfer %s crashed", job.id)
            job.state, job.error = "failed", FsError("io", detail=str(exc)).to_dict()
        finally:
            job.finished = time.time()
            job.current, job.conflict, job.pause_reason = [], None, None
            with contextlib.suppress(Exception):
                await self._after(job)
            job.files, job.dirs = [], []                          # the plan can be big; a finished job only needs its numbers
            self._publish(job, force=True)
            with contextlib.suppress(Exception):
                await self._store.save_job(job.snapshot())

    async def _after(self, job: TransferJob) -> None:
        """Whatever the outcome: stray temp files go, the phone's media scanner learns about new files, open listings refresh."""
        with contextlib.suppress(Exception):
            await self._store.sweep_job(job.id)
        for loc in job.touched.values():
            self._changed(loc, force=True)
        if job.media and job.spec.dest.provider == "phone":
            scan = getattr(self._provider_for(job.spec.dest), "scan", None)
            if scan is not None:
                await scan(job.media[:500])

    async def _run(self, job: TransferJob) -> None:
        dest = self._provider_for(job.spec.dest)
        if not (await dest.stat(job.spec.dest.path)).is_dir:
            raise FsError("not_a_dir", "Hedef bir klasör değil.", path=job.spec.dest.path)
        index = DirIndex()
        job.state = "scanning"
        self._publish(job, force=True)
        await self._scan(job, dest, index)
        await self._preflight(job, dest)
        job.state = "running"
        self._publish(job, force=True)
        await self._create_dirs(job, dest)
        await self._transfer_files(job, dest, index)
        if job.spec.op == "move" and not job.cancelled:
            await self._remove_moved_folders(job)
