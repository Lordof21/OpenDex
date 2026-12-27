"""TransferEngine, one file at a time: workers, conflicts, the copy itself, resuming and verifying."""
from __future__ import annotations

import asyncio
import contextlib
import hashlib

from ..errors import FsError
from ..models import Entry, Location
from ..names import comparison_key, unique_name
from ..providers.base import FsProvider, ResumeRejected
from .records import (
    DEVICE_PROBE_S, DEVICE_WAIT_S, MEDIA_EXTENSIONS, PROBE_TIMEOUT_S, RETRIES,
    RETRY_DELAY_S, TRANSIENT, Conflict, DirIndex, FileTask, ResumePoint, TransferJob,
)
from .helpers import _parent_of


class FilesMixin:
    # ------------------------------------------------------------------ 3. files

    async def _transfer_files(self, job: TransferJob, dest: FsProvider, index: DirIndex) -> None:
        queue: asyncio.Queue[FileTask] = asyncio.Queue()
        for task in job.files:
            queue.put_nowait(task)

        async def worker() -> None:
            while not job.cancelled:
                try:
                    task = queue.get_nowait()
                except asyncio.QueueEmpty:
                    return
                await job.gate.wait()
                await self._one_file(job, task, dest, index)

        runners = [asyncio.create_task(worker(), name=f"fs-worker-{job.id}-{i}")
                   for i in range(min(self._workers, max(1, len(job.files))))]
        try:
            await asyncio.gather(*runners)
        except BaseException:
            for runner in runners:
                runner.cancel()
            await asyncio.gather(*runners, return_exceptions=True)
            raise

    async def _one_file(self, job: TransferJob, task: FileTask, dest: FsProvider, index: DirIndex) -> None:
        src = self._provider_for(task.src)
        job.current = (job.current + [task.name])[-3:]
        try:
            while True:
                returns = self._returns(task)
                try:
                    if task.decided is None:
                        decision = await self._decide(job, task, dest, index)
                        if decision is None:
                            job.give_up_on(task, None)
                            return
                        task.decided = decision                  # a retry must not meet its own claimed name again
                    await self._copy(job, task, src, dest, *task.decided)
                    return
                except FsError as exc:
                    # bytes a retry will not have to send again
                    kept = task.counted if task.copied else task.resume.offset if task.resume is not None else 0
                    job.done_bytes -= task.counted - kept
                    task.counted = kept
                    if exc.code in TRANSIENT and task.attempts < RETRIES and not job.cancelled:
                        task.attempts += 1
                        if exc.code == "device_offline":
                            await self._wait_for_device(job, task, returns)
                        else:
                            await self._sleep(RETRY_DELAY_S * task.attempts)
                        continue
                    job.done_bytes -= task.counted
                    task.counted = 0
                    if task.copied:                              # the copy is there all the same, next to its source
                        job.touched[task.dest_dir.key()] = task.dest_dir
                        self._changed(task.dest_dir)
                    job.give_up_on(task, exc)
                    return
        finally:
            if task.resume is not None:                           # leaving the file unfinished: its kept half goes
                with contextlib.suppress(Exception):
                    await asyncio.shield(self._drop_resume(task, dest))
            if task.name in job.current:
                job.current.remove(task.name)
            self._publish(job)

    @staticmethod
    def _devices_of(task: FileTask) -> set[str]:
        return {d for d in (task.src.device, task.dest_dir.device) if d}

    def _returns(self, task: FileTask) -> int:
        """How often the devices of this file have come back so far."""
        return sum(self._came_back.get(d, 0) for d in self._devices_of(task))

    async def _reachable(self, task: FileTask) -> bool:
        """Do the devices of this file answer? The link can drop and return without anybody announcing it."""
        for loc in (task.src, task.dest_dir):
            if not loc.device:
                continue
            try:
                async with asyncio.timeout(PROBE_TIMEOUT_S):
                    await self._provider_for(loc).stat(loc.path)
            except TimeoutError:
                return False
            except FsError as exc:
                if exc.code in ("device_offline", "timeout"):
                    return False                               # any other answer IS an answer
        return True

    async def _wait_for_device(self, job: TransferJob, task: FileTask, returns: int) -> None:
        """Parks the whole job until the device that dropped is reachable again (the service calls `device_online`).
        `returns`: `_returns` when the failed attempt began. A device that has come back since is there already, and its
        announcement will not be repeated: waiting for it would park the job until DEVICE_WAIT_S is over."""
        if self._returns(task) != returns:
            return
        events = [self._online.setdefault(d, asyncio.Event()) for d in self._devices_of(task)]
        for event in events:
            event.clear()
        job.pause_reason = "device_offline"
        job.gate.clear()
        self._publish(job, force=True)
        try:
            async with asyncio.timeout(DEVICE_WAIT_S):
                while True:
                    try:
                        await asyncio.wait_for(asyncio.gather(*(e.wait() for e in events)), DEVICE_PROBE_S)
                        break
                    except TimeoutError:
                        if await self._reachable(task):
                            break
        except TimeoutError as exc:
            raise FsError("device_offline", "Cihaz geri gelmedi; işlem durduruldu.") from exc
        finally:
            if job.pause_reason == "device_offline":
                job.pause_reason = None
                job.gate.set()
                self._publish(job, force=True)

    # --- conflicts

    async def _decide(self, job: TransferJob, task: FileTask, dest: FsProvider, index: DirIndex) -> tuple[str, bool] | None:
        """(final name, overwrite) for a file, or None to skip it. Holds the destination folder's lock: two files can
        never claim one name."""
        async with index.lock(task.dest_dir):
            entries, claimed = await index.load(task.dest_dir, dest)
            key = comparison_key(task.name, casefold=dest.casefold)
            if key not in entries and key not in claimed:
                claimed.add(key)
                return task.name, False
            existing = entries.get(key)
            if existing is None or existing.is_dir:
                # Another file of THIS job holds the name, or a folder does: replacing is never right — keep both.
                resolution = "skip" if job.policy == "skip" else "keep_both"
            else:
                resolution = await self._resolve(job, task, existing)
            if resolution == "skip":
                return None
            if resolution == "replace":
                return task.name, True
            fresh = unique_name(task.name, set(entries) | claimed, casefold=dest.casefold)
            claimed.add(comparison_key(fresh, casefold=dest.casefold))
            job.note_rename(task.name, fresh)
            return fresh, False

    @staticmethod
    def _by_policy(policy: str, task: FileTask, existing: Entry) -> str:
        if policy == "replace_if_newer":
            return "replace" if task.mtime > existing.mtime + 1 else "skip"
        return policy

    async def _resolve(self, job: TransferJob, task: FileTask, existing: Entry) -> str:
        if job.policy != "ask":
            return self._by_policy(job.policy, task, existing)
        async with job.ask_lock:                                   # one question at a time
            if job.policy != "ask":                                # "apply to all" was answered while this one waited
                return self._by_policy(job.policy, task, existing)
            job.conflict = Conflict(
                task.name,
                {"size": task.size, "mtime": task.mtime, "path": task.src.path, "provider": task.src.provider},
                {"size": existing.size, "mtime": existing.mtime, "kind": existing.kind},
            )
            job.answer = asyncio.get_running_loop().create_future()
            job.state = "waiting"
            self._publish(job, force=True)
            try:
                resolution, apply_all = await job.answer
            finally:
                job.conflict, job.answer = None, None
                if not job.cancelled:
                    job.state = "running"
                    self._publish(job, force=True)
            if apply_all:
                job.policy = resolution
            return resolution

    # --- one file, start to finish

    async def _copy(self, job: TransferJob, task: FileTask, src: FsProvider, dest: FsProvider, name: str, overwrite: bool) -> None:
        final = dest.join(task.dest_dir.path, name)
        move = job.spec.op == "move"
        if task.copied:
            await self._drop_source(job, task, src, final)
            return
        here = task.src.provider == task.dest_dir.provider and task.src.device == task.dest_dir.device
        if move and here and not overwrite:
            try:
                await dest.rename(task.src.path, final, overwrite=False)            # one volume: no bytes travel at all
            except FsError as exc:
                if exc.code != "cross_device":
                    raise
            else:
                job.done_bytes += task.size
                self._file_done(job, task, final)
                self._source_moved(task)
                return
        offset = await self._continue_point(job, task, src, dest) if task.resume is not None else 0
        reader = await (src.open_reader(task.src.path, offset=offset) if offset else src.open_reader(task.src.path))
        writer = None
        temp = None
        digest = task.digest if offset and task.digest is not None else (hashlib.sha256() if job.spec.verify else None)
        task.digest = digest
        sent = offset                    # absolute: bytes of the file that are in the temporary file
        stage = "read"                   # where an error came from: only a failed READ (link, sleep) may be continued
        try:
            try:
                writer = await dest.open_writer(final, size=reader.size, tag=job.tag, overwrite=overwrite,
                                                **({"resume_at": offset} if offset else {}))
            except ResumeRejected as exc:                          # the kept half is not what we thought: start over
                await self._drop_resume(task, dest)
                raise FsError("io", "Yarım kalan dosya doğrulanamadı; dosya baştan başlıyor.", path=task.src.path) from exc
            task.resume = None                                     # the half now belongs to this attempt's writer
            temp = getattr(writer, "temp_path", None)
            if temp:
                await self._store.add_partial(task.dest_dir.provider, task.dest_dir.device, temp, job.id)
            async for chunk in reader.chunks():
                await job.gate.wait()
                if job.cancelled:
                    raise asyncio.CancelledError
                stage = "write"
                await writer.write(chunk)
                stage = "read"
                sent += len(chunk)
                task.counted += len(chunk)
                job.done_bytes += len(chunk)
                if digest is not None:
                    digest.update(chunk)
                job.sample()
                self._publish(job)
            if sent != reader.size:
                stage = "read" if sent < reader.size else "check"   # cut short = continue it; MORE than expected = a changed file
                raise FsError("io", "Kaynak dosya aktarım sırasında değişti.", path=task.src.path,
                              detail=f"expected {reader.size} bytes, received {sent}")
            await writer.commit(mtime=task.mtime)
            writer = None
        except BaseException as exc:
            if writer is not None:
                if (stage == "read" and temp and sent > 0 and isinstance(exc, FsError) and exc.code in TRANSIENT
                        and not job.cancelled and hasattr(writer, "suspend")):
                    # The link broke while READING (a pulled cable, Wi-Fi, a sleeping PC): keep the half file so the retry
                    # carries on from there instead of sending it all again.
                    length = None
                    with contextlib.suppress(Exception):
                        length = await asyncio.shield(writer.suspend())
                    if length == sent:
                        task.resume = ResumePoint(offset=sent, temp=temp, size=reader.size, mtime=task.mtime)
                        if sent > task.reached:
                            task.reached = sent
                            task.attempts = 0                      # it moved forward: a flaky link that keeps advancing is not a dead one
                        writer = None
                if writer is not None:
                    with contextlib.suppress(Exception):
                        await asyncio.shield(writer.abort())
            raise
        finally:
            with contextlib.suppress(Exception):
                await asyncio.shield(reader.aclose())
        task.digest = None
        if temp:
            await self._store.remove_partial(task.dest_dir.provider, task.dest_dir.device, temp)   # committed: nothing to sweep
        await self._verify(dest, final, reader.size, digest)
        if move:
            task.copied = True                                    # a retry must not meet its own copy as "already exists"
            await self._drop_source(job, task, src, final)
        else:
            self._file_done(job, task, final)

    async def _drop_source(self, job: TransferJob, task: FileTask, src: FsProvider, final: str) -> None:
        """The second half of a move: only after the copy is complete, size-checked and, when asked for, hashed."""
        try:
            await src.delete(task.src.path)
        except FsError as exc:
            if exc.code != "not_found":                           # an attempt whose answer was lost has deleted it
                raise
        self._file_done(job, task, final)
        self._source_moved(task)

    async def _continue_point(self, job: TransferJob, task: FileTask, src: FsProvider, dest: FsProvider) -> int:
        """Where a cut copy of `task` can carry on, or 0 once its leftover is dropped. It needs a source that can start at a
        byte and a destination that kept the half file, and the half must still be a prefix of THIS file: same size and
        modification time at the source, exactly the recorded length on disk. A failure to even ask (the link is still
        down) is not an answer: it propagates, the resume point stays, and the next attempt asks again."""
        resume = task.resume
        assert resume is not None
        if (not getattr(src, "resumable_read", False) or not getattr(dest, "resumable_write", False)
                or (job.spec.verify and task.digest is None)):
            await self._drop_resume(task, dest)
            return 0
        source = await src.stat(task.src.path)
        partial: Entry | None
        try:
            partial = await dest.stat(resume.temp)
        except FsError as exc:
            if exc.code != "not_found":
                raise
            partial = None
        if (partial is None or partial.size != resume.offset or source.size != resume.size
                or abs(source.mtime - resume.mtime) > 1):
            await self._drop_resume(task, dest)
            return 0
        return resume.offset

    async def _drop_resume(self, task: FileTask, dest: FsProvider) -> None:
        """Forgets a kept half file and deletes it (and its ledger entry)."""
        resume, task.resume, task.digest = task.resume, None, None
        if resume is None:
            return
        with contextlib.suppress(Exception):
            await dest.delete(resume.temp)
        with contextlib.suppress(Exception):
            await self._store.remove_partial(task.dest_dir.provider, task.dest_dir.device, resume.temp)

    @staticmethod
    async def _verify(dest: FsProvider, final: str, size: int, digest) -> None:
        """The size always; the whole content when the job asked for it (hashed on the destination itself)."""
        entry = await dest.stat(final)
        if entry.size != size:
            raise FsError("io", "Hedef dosya boyutu kaynakla uyuşmuyor.", path=final, detail=f"{entry.size} != {size}")
        if digest is not None and await dest.checksum(final) != digest.hexdigest():
            raise FsError("io", "Hedef dosyanın içeriği kaynakla uyuşmuyor.", path=final)

    def _file_done(self, job: TransferJob, task: FileTask, final: str) -> None:
        job.done_files += 1
        job.touched[task.dest_dir.key()] = task.dest_dir
        if job.spec.op == "move":
            parent = Location(task.src.provider, _parent_of(task.src.path), task.src.device)
            job.touched[parent.key()] = parent
        if "." in final and final.rsplit(".", 1)[-1].lower() in MEDIA_EXTENSIONS:
            job.media.append(final)
        self._changed(task.dest_dir)
        job.sample()
        self._publish(job)

    @staticmethod
    def _source_moved(task: FileTask) -> None:
        node = task.owner
        while node is not None:
            node.pending = max(0, node.pending - 1)
            node = node.parent
