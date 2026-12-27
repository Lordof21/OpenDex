"""Starting a program from a task that may be cancelled at any moment.

Cancelled while the program is just being started, Python's own `create_subprocess_exec` waits for the end of pipes that it has never
opened (CPython 3.12, `_make_subprocess_transport`): that task, and an event loop that waits for its tasks at the end, hang for ever. So
the start runs to its end in a task that takes no cancellation, a matter of milliseconds, and a program that nobody waits for any more
is ended at once."""
from __future__ import annotations

import asyncio
import contextlib
from typing import Any


class _Start(asyncio.Task):
    def cancel(self, msg: Any = None) -> bool:
        return False


def _end(start: asyncio.Task[asyncio.subprocess.Process]) -> None:
    if start.exception() is None:
        with contextlib.suppress(ProcessLookupError):
            start.result().kill()


async def spawn(*command: str, **pipes: Any) -> asyncio.subprocess.Process:
    start = _Start(asyncio.create_subprocess_exec(*command, **pipes), loop=asyncio.get_running_loop())
    try:
        return await asyncio.shield(start)
    except asyncio.CancelledError:
        start.add_done_callback(_end)
        raise
