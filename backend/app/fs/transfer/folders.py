"""TransferEngine, folders: scanning what is to be done, the space check, creating folders, removing the ones a move emptied."""
from __future__ import annotations

import functools

from ..errors import FsError
from ..models import Location
from ..names import comparison_key, unique_name
from ..providers.base import FsProvider
from .records import (
    MAX_RECORDED, DirIndex, DirTask, FileTask, TransferJob,
)
from .helpers import _human, _inside, _parent_of, _same, target_name


class FoldersMixin:
    # ------------------------------------------------------------------ 1. scan: what is to be done

    async def _scan(self, job: TransferJob, dest: FsProvider, index: DirIndex) -> None:
        spec = job.spec
        for src_loc in spec.sources:
            await job.gate.wait()
            src = self._provider_for(src_loc)
            entry = await src.stat(src_loc.path)
            here = src_loc.provider == spec.dest.provider and src_loc.device == spec.dest.device
            if here and spec.op == "move" and _same(src.parent(src_loc.path), spec.dest.path, src):
                job.skipped += 1                                  # moved into the folder it is already in
                continue
            if here and entry.is_dir and _inside(spec.dest.path, src_loc.path, src):
                raise FsError("bad_request", "Bir klasör kendi içine kopyalanamaz.", path=src_loc.path)
            if entry.symlink:                                     # links are never followed, never copied
                job.skipped += 1
                continue
            name = target_name(entry.name or src.basename(src_loc.path), dest)
            if entry.is_dir:
                beside = here and _same(src.parent(src_loc.path), spec.dest.path, src)
                name = await self._free_folder_name(job, dest, index, name, beside=beside)
                await self._plan_folder(job, src, src_loc, dest, name)
            else:
                job.files.append(FileTask(src_loc, spec.dest, name, entry.size, entry.mtime))
                job.total_files += 1
                job.total_bytes += entry.size
            job.scanned += 1
            self._publish(job)

    async def _free_folder_name(self, job: TransferJob, dest: FsProvider, index: DirIndex, name: str, *, beside: bool = False) -> str:
        """A source folder merges into a destination folder of the same name; if a FILE holds the name, the folder is
        renamed (keep both) — a folder never replaces a file. `beside`: copied into the folder it is in, where the folder of
        the same name is the source itself, so the copy gets a name of its own."""
        entries, claimed = await index.load(job.spec.dest, dest)
        key = comparison_key(name, casefold=dest.casefold)
        existing = entries.get(key)
        if existing is not None and (beside or not existing.is_dir):
            fresh = unique_name(name, set(entries) | claimed, casefold=dest.casefold)
            job.note_rename(name, fresh)
            name, key = fresh, comparison_key(fresh, casefold=dest.casefold)
        claimed.add(key)
        return name

    async def _plan_folder(self, job: TransferJob, src: FsProvider, src_loc: Location, dest: FsProvider, name: str) -> None:
        """A folder and everything under it, in pre-order. Links are noted and left alone (a link into the tree itself
        would loop forever)."""
        top = DirTask(src_loc, Location(job.spec.dest.provider, dest.join(job.spec.dest.path, name), job.spec.dest.device))
        job.dirs.append(top)
        by_rel: dict[str, DirTask] = {"": top}
        move = job.spec.op == "move"
        async for item in src.walk(src_loc.path):
            parent = by_rel[item.rel.rpartition("/")[0]]
            child_name = target_name(item.entry.name, dest)
            child_src = Location(src_loc.provider, functools.reduce(src.join, item.rel.split("/"), src_loc.path), src_loc.device)
            job.scanned += 1
            if item.entry.symlink:
                job.skipped += 1
                parent.keep = True
            elif item.entry.is_dir:
                folder = DirTask(child_src, Location(parent.dest.provider, dest.join(parent.dest.path, child_name), parent.dest.device), parent)
                by_rel[item.rel] = folder
                job.dirs.append(folder)
            else:
                job.files.append(FileTask(child_src, parent.dest, child_name, item.entry.size, item.entry.mtime, parent))
                job.total_files += 1
                job.total_bytes += item.entry.size
                if move:
                    node: DirTask | None = parent
                    while node is not None:
                        node.pending += 1
                        node = node.parent
            self._publish(job)
            await job.gate.wait()

    async def _preflight(self, job: TransferJob, dest: FsProvider) -> None:
        """Refuses a transfer that cannot fit BEFORE a byte is written. A move inside one place copies nothing."""
        spec = job.spec
        inside_one_place = all(s.provider == spec.dest.provider and s.device == spec.dest.device for s in spec.sources)
        if job.total_bytes == 0 or (spec.op == "move" and inside_one_place):
            return
        free = (await dest.free_space(spec.dest.path)).free
        if job.total_bytes > free:
            raise FsError(
                "no_space",
                f"Hedefte yeterli yer yok: {_human(job.total_bytes)} gerekli, {_human(free)} boş.",
                detail=f"need={job.total_bytes} free={free}",
            )

    # ------------------------------------------------------------------ 2. folders

    async def _create_dirs(self, job: TransferJob, dest: FsProvider) -> None:
        for folder in job.dirs:
            await job.gate.wait()
            if folder.parent is not None and folder.parent.broken:
                folder.broken = True
                continue
            try:
                try:
                    existing = await dest.stat(folder.dest.path)
                except FsError as exc:
                    if exc.code != "not_found":
                        raise
                    existing = None
                if existing is None:
                    await dest.mkdir(folder.dest.path)
                elif not existing.is_dir:
                    raise FsError("exists", "Hedefte aynı adlı bir dosya var.", path=folder.dest.path)
            except FsError as exc:
                folder.broken = True
                folder.keep = True
                job.failed += 1
                if len(job.errors) < MAX_RECORDED:
                    job.errors.append({"name": dest.basename(folder.dest.path), **exc.to_dict()})
        runnable = []
        for task in job.files:                                  # nothing is attempted under a folder that could not exist
            if task.owner is not None and task.owner.broken:
                job.give_up_on(task, None)
            else:
                runnable.append(task)
        job.files = runnable

    # ------------------------------------------------------------------ 4. a move leaves no empty folders behind

    async def _remove_moved_folders(self, job: TransferJob) -> None:
        """Source folders go bottom-up, and only when EVERYTHING under them moved — never one that kept a skipped or
        failed file, a link, or gained a file meanwhile (checked empty just before)."""
        for folder in sorted(job.dirs, key=lambda f: len(f.src.path), reverse=True):
            if folder.keep or folder.broken or folder.pending:
                continue
            src = self._provider_for(folder.src)
            try:
                if await src.names(folder.src.path):
                    continue
                await src.delete(folder.src.path)
                parent = Location(folder.src.provider, _parent_of(folder.src.path), folder.src.device)
                job.touched[parent.key()] = parent
            except FsError as exc:
                job.failed += 1
                if len(job.errors) < MAX_RECORDED:
                    job.errors.append({"name": src.basename(folder.src.path), **exc.to_dict()})
