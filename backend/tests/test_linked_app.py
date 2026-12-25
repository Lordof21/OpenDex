"""LinkedAppFill: an app opened from a link inside a window fills the window."""
import asyncio
from types import SimpleNamespace

import pytest

from app.events import EventBus
from app.schemas import WindowState
from app.windows.linked_app import LinkedAppFill

YOUTUBE, CHROME = "com.google.android.youtube", "com.android.chrome"


class Phone:
    """A daemon whose task becomes fullscreen when it is opened again."""

    def __init__(self, mode=5, *, stubborn=False) -> None:
        self.mode, self.stubborn = mode, stubborn
        self.calls: list[str] = []

    async def task_info(self, task_id):
        self.calls.append("info")
        return {"ok": True, "task_id": task_id, "display": 12, "mode": self.mode}

    async def reorder_task(self, task_id, *, front):
        self.calls.append("front" if front else "back")
        return True

    async def open_task(self, task_id):
        self.calls.append("open")
        if not self.stubborn:
            self.mode = 1
        return True


def _session(**state):
    values = {"window_id": "w1", "package": YOUTUBE, "width": 1920, "height": 936, "display_id": "12"} | state
    return SimpleNamespace(state=WindowState(**values), server=SimpleNamespace(display_id="12"), lifecycle_task=None)


def _task(task_id=7, package=CHROME, display=12, visible=True):
    return {"id": task_id, "package": package, "display": display, "visible": visible}


async def _show(phone, *tasks, session=None, times=1):
    events = EventBus()

    async def no_wait(_seconds):
        return None

    fill = LinkedAppFill(events, {"w1": session or _session()}, lambda: phone, sleep=no_wait)
    for _ in range(times):
        await fill._on_tasks(ok=True, tasks=list(tasks))
        await asyncio.gather(*fill._work.values())
    return fill


async def test_a_small_window_from_a_link_fills_the_window():
    phone = Phone()
    await _show(phone, _task(), _task(3, YOUTUBE))
    assert phone.calls == ["info", "back", "open", "info"] and phone.mode == 1


async def test_an_app_that_already_fills_it_is_left_alone_and_asked_once():
    phone = Phone(mode=1)
    await _show(phone, _task(), times=3)
    assert phone.calls == ["info"]


async def test_a_task_that_stays_small_is_not_flipped_forever():
    phone = Phone(stubborn=True)
    await _show(phone, _task(), times=3)
    assert phone.calls.count("open") == 2


async def test_it_is_asked_again_when_it_left_and_came_back():
    phone = Phone(mode=1)
    fill = await _show(phone, _task())
    await fill._on_tasks(ok=True, tasks=[_task(display=0)])
    await fill._on_tasks(ok=True, tasks=[_task()])
    await asyncio.gather(*fill._work.values())
    assert phone.calls == ["info", "info"]


@pytest.mark.parametrize("task", [
    _task(package=YOUTUBE), _task(display=0), _task(visible=False), _task(package="com.miui.home"), _task(package=""),
])
async def test_only_another_app_shown_in_the_window_counts(task):
    phone = Phone()
    await _show(phone, task)
    assert phone.calls == []


@pytest.mark.parametrize("state", [
    {"workspace_id": "eco"}, {"minimized": True}, {"frozen": True}, {"handoff_to_phone": True},
    {"package": "com.opendex.screen_mirror"},
])
async def test_a_workspace_or_a_window_on_its_way_is_not_touched(state):
    phone = Phone()
    await _show(phone, _task(), session=_session(**state))
    assert phone.calls == []


async def test_no_phone_helper_is_no_error():
    await _show(None, _task())
