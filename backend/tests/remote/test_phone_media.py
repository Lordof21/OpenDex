"""What the phone plays, and the wishes that go to OpenDeX's backend (phone_media.py)."""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from remote_fakes import Desktop

from opendex_remote import phone_media
from opendex_remote.app_names import AppNames
from opendex_remote.backend_client import Backend
from opendex_remote.phone_media import PhoneMedia, PhoneSound, Route
from opendex_remote.protocol import Problem

VIDEO = "com.video"


def session(package: str = VIDEO, **changes: Any) -> dict[str, Any]:
    return {
        "active": True, "package": package, "is_playing": True, "position": 30_000,
        "duration": 600_000, **changes,
    }


def music(current: int, muted: bool = False) -> dict[str, Any]:
    return {"ok": True, "streams": [
        {"id": 2, "current": 1, "max": 7, "muted": False},
        {"id": 3, "current": current, "max": 15, "muted": muted},
    ]}


def app(package: str = VIDEO, **changes: Any) -> dict[str, Any]:
    return {
        "package": package, "live_route": "pc", "volume": 0.4, "muted": False, "windows": ["w"],
        **changes,
    }


class Heard:
    """Everything that would reach sources.py."""

    def __init__(self, desktop: Desktop) -> None:
        self.desktop = desktop
        self.now = PhoneSound()
        self.backend = Backend(httpx.MockTransport(desktop), desktop.events)
        self.media = PhoneMedia(self.backend, AppNames(self.backend), self._hear)

    def _hear(self, sound: PhoneSound) -> None:
        self.now = sound

    async def until(self, true: Any) -> None:
        async with asyncio.timeout(5):
            while not true(self.now):
                await asyncio.sleep(0.002)

    async def sent(self, number: int) -> list[Any]:
        async with asyncio.timeout(5):
            while len(self.desktop.asked) < number:
                await asyncio.sleep(0.002)
        return self.desktop.asked


@pytest.fixture
async def heard(desktop: Desktop, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Heard]:
    monkeypatch.setattr(phone_media, "SEEK_LOOKS_S", (0.0, 0.0))
    monkeypatch.setattr(phone_media, "ECHO_S", 0.05)
    desktop.answer = httpx.Response(200, json={"ok": True})
    desktop.routes = {
        "/devices/state": {"active_android_id": "a1"},
        "/media/status": {**session(), "sessions": [session(), session("com.radio", duration=0)]},
        "/device/volumes": music(6), "/audio/apps": {"mode": "per_app", "apps": [app()]},
        "/apps": [{"package": VIDEO, "display_name": "Video"}],
    }
    one = Heard(desktop)
    one.backend.watch()
    await one.until(lambda now: dict(now.names).get(VIDEO) == "Video")
    yield one
    await one.backend.stop()


async def test_what_the_phone_plays_is_read_once(heard: Heard) -> None:
    assert heard.now.is_there and heard.now.level == 40
    assert dict(heard.now.routes) == {VIDEO: Route("pc", 40)}
    video, radio = heard.now.players
    assert (video.app, video.playing, video.len, video.seekable) == (VIDEO, True, 600_000, True)
    assert (radio.len, radio.seekable) == (None, False)


async def test_and_then_only_the_news_comes(heard: Heard) -> None:
    heard.desktop.says("device_volumes_update", **music(3))
    await heard.until(lambda now: now.level == 20)
    heard.desktop.says("device_volumes_update", ok=False, streams=[])
    await heard.until(lambda now: now.level is None)
    heard.desktop.says("app_audio_state", **app(live_route="both", muted=True))
    await heard.until(lambda now: dict(now.routes) == {VIDEO: Route("both", 0)})
    assert heard.now.is_there, "a phone that does not answer is still there"
    heard.desktop.says("device_media_update", **session(is_playing=False, can_seek=False))
    await heard.until(lambda now: not now.players[0].playing)
    assert len(heard.now.players) == 2 and not heard.now.players[0].seekable
    heard.desktop.says("device_media_update", active=False, error="sessions_unavailable")
    heard.desktop.says("app_audio_state", **app(windows=[]))
    await heard.until(lambda now: now.routes == ())
    assert len(heard.now.players) == 2, "it could not be read, which is not the same as nothing"
    heard.desktop.says("device_media_update", active=False)
    await heard.until(lambda now: now.players == ())


async def test_a_phone_that_is_gone_has_nothing(heard: Heard) -> None:
    heard.desktop.says("device_lost", reason="transport")
    heard.desktop.says("app_audio_mode", mode="legacy")
    await heard.until(lambda now: now.one_stream)
    assert heard.now.is_there, "it comes back in a moment"
    heard.desktop.says("device_lost", reason="user_disconnect")
    await heard.until(lambda now: now == PhoneSound())


async def test_a_slide_is_heard_live_and_kept_once(heard: Heard) -> None:
    for level in range(50, 60):
        heard.media.set_volume(VIDEO, level, final=False)
    heard.media.set_volume(VIDEO, 61, final=True)
    assert await heard.sent(1) == [
        (f"/api/v1/audio/apps/{VIDEO}", {"volume": 0.61, "muted": False})]
    assert dict(heard.now.routes)[VIDEO].level == 61, "before the phone has said so"
    heard.media.set_volume(VIDEO, 0, final=False)
    assert (await heard.sent(2))[1][1] == {"volume": 0.0, "live": True}


async def test_the_phones_own_volume_has_steps(heard: Heard) -> None:
    heard.media.set_volume("phone:media", 53, final=False)
    assert await heard.sent(1) == [
        ("/api/v1/device/volumes", {"stream_id": 3, "value": 8})]
    heard.desktop.says("device_volumes_update", **music(6))
    await asyncio.sleep(0.02)
    assert heard.now.level == 53, "the old one still comes back for a moment"


async def test_what_has_no_level_is_not_set(heard: Heard) -> None:
    heard.media.set_volume("com.radio", 10, final=True)
    heard.desktop.says("app_audio_state", **app(live_route="phone"))
    await heard.until(lambda now: dict(now.routes)[VIDEO].where == "phone")
    heard.media.set_volume(VIDEO, 10, final=True)
    await asyncio.sleep(0.02)
    assert heard.desktop.asked == []


async def test_a_seek_is_looked_after(heard: Heard) -> None:
    heard.desktop.routes["/media/status"] = {
        **session(), "sessions": [session(position=90_500)]}
    await heard.media.seek(VIDEO, 90_000)
    assert heard.desktop.asked == [
        ("/api/v1/media/seek", {"position": 90_000, "package": VIDEO})]
    with pytest.raises(Problem, match="seek_failed"):
        await heard.media.seek(VIDEO, 300_000)
    with pytest.raises(Problem, match="source_gone"):
        await heard.media.seek("com.gone", 1)
    heard.desktop.answer = httpx.Response(200, json={"ok": False, "error": "session_gone"})
    with pytest.raises(Problem, match="source_gone"):
        await heard.media.toggle(VIDEO)


async def test_the_next_track(heard: Heard) -> None:
    heard.desktop.says("device_media_update", **session(can_next=True))
    await heard.until(lambda now: now.players[0].skips == (False, True))
    await heard.media.skip(VIDEO, 1)
    await heard.media.skip(VIDEO, -1)
    assert [body["action"] for _, body in heard.desktop.asked] == ["next", "prev"]


async def test_ten_seconds_on(heard: Heard) -> None:
    heard.desktop.routes["/media/status"] = {
        **session(), "sessions": [session(position=40_000)]}
    await heard.media.jump(VIDEO, 10_000)
    assert abs(heard.desktop.asked[0][1]["position"] - 40_000) < 1_000


async def test_the_sound_of_an_app_goes_where_the_phone_says(heard: Heard) -> None:
    assert heard.now.can_route
    for package, where, body in (
        (VIDEO, "both", {"route": "both"}), ("com.radio", "pc", {"route": "pc", "standalone": True}),
    ):
        heard.desktop.answer = httpx.Response(200, json=app(package, live_route=where))
        await heard.media.route(package, where)
        assert heard.desktop.asked[-1] == (f"/api/v1/audio/apps/{package}", body)
        assert dict(heard.now.routes)[package].where == where, "without waiting for the news"
    heard.desktop.answer = httpx.Response(200, json=app(live_route="phone", windows=[]))
    await heard.media.route(VIDEO, "phone")
    assert VIDEO not in dict(heard.now.routes)
    asked = len(heard.desktop.asked)
    await heard.media.route(VIDEO, "phone")
    assert len(heard.desktop.asked) == asked, "it is there already"


async def test_a_sound_that_cannot_be_moved(heard: Heard) -> None:
    heard.desktop.answer = httpx.Response(200, json=app(live_route="phone", error="capture_failed"))
    with pytest.raises(Problem, match="route_failed"):
        await heard.media.route(VIDEO, "pc")
    with pytest.raises(Problem, match="source_gone"):
        await heard.media.route("com.nobody", "pc")
    heard.desktop.says("app_audio_mode", mode="legacy")
    await heard.until(lambda now: not now.can_route)
