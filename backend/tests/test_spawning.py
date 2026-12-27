"""A task that is cancelled while it starts adb ends, and leaves no program behind (app/device/spawning.py)."""
import asyncio
import sys

import pytest

from app.device import spawning

SLEEPS = (sys.executable, "-c", "import time; time.sleep(60)")


@pytest.mark.parametrize("turns", [0, 2, 3, 5])
async def test_a_cancelled_start_ends_and_so_does_the_program(monkeypatch, turns):
    started = []
    create = asyncio.create_subprocess_exec

    async def remembered(*command, **pipes):
        started.append(await create(*command, **pipes))
        return started[-1]

    monkeypatch.setattr(asyncio, "create_subprocess_exec", remembered)
    task = asyncio.create_task(spawning.spawn(*SLEEPS, stdout=asyncio.subprocess.PIPE))
    for _ in range(turns):
        await asyncio.sleep(0)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await asyncio.wait_for(task, 10)
    for _ in range(300 if turns else 0):                 # cancelled before its first turn, a task has started nothing
        if started:
            break
        await asyncio.sleep(0.01)
    assert len(started) == bool(turns)
    for program in started:
        assert await asyncio.wait_for(program.wait(), 10) != 0


async def test_what_cannot_be_started_says_so():
    with pytest.raises(OSError):
        await spawning.spawn("no-such-program-anywhere")
