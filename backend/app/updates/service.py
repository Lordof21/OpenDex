"""The update checker: when to look, what was found, what the user already dealt with.

OpenDeX only INFORMS — there is no download or install here. One call (`GithubReleases.fetch`) returns the ten newest releases; from
that single answer come the newest version, the versions in between (their notes are shown together) and the notes of the version
the user runs now.

Rules (each one is a test in tests/test_update_service.py):
  * automatic checks start ~30 s after start-up, then once a day; after a failure 15 min → 1 h → 6 h (a rate-limit answer waits for
    the time GitHub names); a restart does not ask again within 6 h of the last good answer
  * automatic checks never run when the user switched them off or OPENDEX_UPDATE_CHECK=0 — a manual "Şimdi denetle" works unless
    the policy switch is off
  * an error never erases the last good answer: the screen keeps showing "last known"
  * a new version is announced (`update_available` event → the "hatırlatılsın mı?" dialog + the icon's dot) once per RUN of the app, so "Hatırlat" means "ask me again next time"; a skipped version ("Hatırlatma") never is. A launch with a known new version looks
    again at once (a cheap 304) instead of waiting out the 6 h politeness, so the reminder only ever follows a check that had internet
  * ETag: GitHub answers 304 for an unchanged list and a 304 does not use up the 60-requests-an-hour allowance
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import platform
import random
import re
import time
import urllib.parse
from dataclasses import asdict
from pathlib import Path
from typing import Any
from collections.abc import Awaitable, Callable

from ..config import IS_PACKAGED, Settings
from ..schemas.settings import ProjectSettings
from ..version import APP_VERSION
from .github import GithubReleases, HttpGet, UpdateError
from .install_kind import InstallInfo, detect
from .version import Version, is_newer, parse_version

log = logging.getLogger(__name__)

DEFAULT_API_BASE = "https://api.github.com"
DEFAULT_REPO = "Lordof21/OpenDex"
MANUAL_MIN_SPACING_S = 5.0          # a second "Şimdi denetle" within this many seconds is answered from memory
RESTART_POLITENESS_S = 6 * 3600.0   # a restart does not look again this soon after a good answer
BACKOFF_S = (15 * 60.0, 3600.0, 6 * 3600.0)
IDLE_RECHECK_S = 300.0              # while checks are off the schedule looks at the switch this often
_REPO = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_LOOPBACK = {"127.0.0.1", "localhost", "::1"}


def _safe_api_base(raw: str) -> str:
    """https anywhere; plain http only to this computer (a developer's fake GitHub)."""
    parts = urllib.parse.urlsplit(raw or "")
    if parts.scheme == "https" and parts.hostname:
        return raw.rstrip("/")
    if parts.scheme == "http" and parts.hostname in _LOOPBACK:
        return raw.rstrip("/")
    return DEFAULT_API_BASE


class UpdateService:
    def __init__(
        self,
        settings: Settings,
        *,
        emit: Callable[..., Awaitable[None]],
        get_project_settings: Callable[[], Awaitable[ProjectSettings]],
        http_get: HttpGet | None = None,
        clock: Callable[[], float] = time.time,
        install_info: InstallInfo | None = None,
    ) -> None:
        self._settings = settings
        self._emit = emit
        self._get_ps = get_project_settings
        self._clock = clock
        self._policy_disabled = not settings.UPDATE_CHECK
        self._install = install_info or detect(packaged=IS_PACKAGED)

        fake = parse_version(settings.UPDATE_FAKE_CURRENT) if (settings.UPDATE_FAKE_CURRENT and not IS_PACKAGED) else None
        self._fake = fake is not None
        self.current: Version = fake or parse_version(APP_VERSION) or Version((0, 0, 0, 0), ())

        repo = settings.UPDATE_REPO if _REPO.match(settings.UPDATE_REPO or "") else DEFAULT_REPO
        base = DEFAULT_API_BASE if IS_PACKAGED else _safe_api_base(settings.UPDATE_API_BASE)
        self._repo = repo
        self._client = GithubReleases(repo=repo, api_base=base, user_agent=f"OpenDeX/{APP_VERSION}", http_get=http_get, clock=clock)

        self._state_file: Path = settings.UPDATE_STATE_FILE
        self._releases: list[dict[str, Any]] = []
        self._etag: str | None = None
        self._last_checked_at: float | None = None
        self._last_ok_at: float | None = None
        self._skipped: str | None = None
        self._last_seen: str | None = None
        self._load()
        self._announced: set[str] = set()      # versions announced during THIS run (not persisted: a new launch asks again)

        self._error: dict[str, Any] | None = None
        self._checking = False
        self._failures = 0
        self._next_check_at: float | None = None
        self._last_attempt_at: float | None = None
        self._lock = asyncio.Lock()
        self._wake = asyncio.Event()
        self._task: asyncio.Task | None = None

        self._updated_from: str | None = None
        real = parse_version(APP_VERSION)
        seen = parse_version(self._last_seen)
        if real is not None:
            if seen is not None and is_newer(real, seen):
                self._updated_from = seen.text      # a newer version than the last run's (kept until the toast is acknowledged)
            elif seen != real:
                self._last_seen = real.text         # first run ever, or a downgrade: nothing to announce, just remember
                self._save()

    # ---------------------------------------------------------------- persistence

    def _load(self) -> None:
        try:
            data = json.loads(self._state_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if not isinstance(data, dict):
            return
        releases = data.get("releases")
        if isinstance(releases, list):
            self._releases = [r for r in releases if isinstance(r, dict) and parse_version(str(r.get("version", ""))) is not None]
        self._etag = data["etag"] if isinstance(data.get("etag"), str) else None
        for key, attr in (("last_checked_at", "_last_checked_at"), ("last_ok_at", "_last_ok_at")):
            value = data.get(key)
            setattr(self, attr, float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None)
        for key, attr in (("skipped_version", "_skipped"), ("last_seen_version", "_last_seen")):
            value = data.get(key)
            setattr(self, attr, value if isinstance(value, str) and value else None)

    def _save(self) -> None:
        data = {
            "etag": self._etag,
            "releases": self._releases,
            "last_checked_at": self._last_checked_at,
            "last_ok_at": self._last_ok_at,
            "skipped_version": self._skipped,
            "last_seen_version": self._last_seen,
        }
        tmp = self._state_file.with_name(self._state_file.name + ".tmp")
        try:
            self._state_file.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self._state_file)
        except OSError as exc:
            log.warning("🔄 [Güncelleme] durum dosyası yazılamadı: %s", exc)
            with contextlib.suppress(OSError):
                tmp.unlink()

    # ---------------------------------------------------------------- the picture the UI draws

    def _visible(self, channel: str) -> list[dict[str, Any]]:
        rows = [r for r in self._releases if channel == "beta" or not r.get("prerelease")]
        rows.sort(key=lambda r: parse_version(r["version"]).key(), reverse=True)  # type: ignore[union-attr]
        return rows

    def _size_of(self, release: dict[str, Any]) -> int | None:
        suffix = {"portable": "_portable.zip", "dmg": ".dmg", "appimage": ".appimage", "deb": ".deb", "rpm": ".rpm"}.get(self._install.kind, ("-setup.exe", ".msi"))   # an .msi until 0.9.5
        # Two .dmg files are published, one per processor.
        arch = {"arm64": ("aarch64", "arm64"), "x86_64": ("x64", "x86_64")}.get(platform.machine(), ()) if suffix == ".dmg" else ()
        for asset in release.get("assets", []):
            name = str(asset.get("name", "")).lower()
            if name.endswith(suffix) and asset.get("size") and (not arch or any(a in name for a in arch)):
                return int(asset["size"])
        return None

    def _public(self, release: dict[str, Any]) -> dict[str, Any]:
        return {
            "version": release["version"],
            "tag": release.get("tag", ""),
            "name": release.get("name", ""),
            "published_at": release.get("published_at", ""),
            "prerelease": bool(release.get("prerelease")),
            "security": bool(release.get("security")),
            "notes_md": release.get("notes_md", ""),
            "html_url": release.get("html_url", ""),
            "size": self._size_of(release),
        }

    def _newer(self, channel: str) -> list[dict[str, Any]]:
        return [r for r in self._visible(channel) if is_newer(parse_version(r["version"]), self.current)]  # type: ignore[arg-type]

    async def snapshot(self) -> dict[str, Any]:
        ps = await self._get_ps()
        channel = ps.update_channel
        visible = self._visible(channel)
        newer = self._newer(channel)
        latest = newer[0] if newer else None
        current_release = next((r for r in visible if parse_version(r["version"]) == self.current), None)
        if self._last_ok_at is None:
            status = "unknown"
        else:
            status = "available" if latest else "uptodate"
        return {
            "current": self.current.text,
            "install": {"kind": self._install.kind, "location": self._install.location},
            "phase": "checking" if self._checking else "idle",
            "status": status,
            "latest": self._public(latest) if latest else None,
            "newer": [self._public(r) for r in newer],
            "current_release": self._public(current_release) if current_release else None,
            "recent": [self._public(r) for r in visible],
            "skipped_version": self._skipped,
            "latest_skipped": bool(latest and latest["version"] == self._skipped),
            "last_checked_at": self._last_checked_at,
            "last_ok_at": self._last_ok_at,
            "next_check_at": self._next_check_at,
            "error": self._error,
            "auto_check": bool(ps.update_check_enabled) and not self._policy_disabled,
            "channel": channel,
            "policy_disabled": self._policy_disabled,
            "updated_from": self._updated_from,
            "dev_fake_current": self._fake,
            "releases_url": f"https://github.com/{self._repo}/releases",
        }

    # ---------------------------------------------------------------- checking

    async def check(self, *, manual: bool) -> dict[str, Any]:
        if self._policy_disabled:
            self._error = {"code": "disabled_by_policy", "detail": "OPENDEX_UPDATE_CHECK=0", "retry_at": None, "at": self._clock()}
            return await self.snapshot()
        if self._lock.locked():                      # one already runs: wait for it, do not ask GitHub twice
            async with self._lock:
                return await self.snapshot()
        async with self._lock:
            now = self._clock()
            if manual and self._last_attempt_at is not None and now - self._last_attempt_at < MANUAL_MIN_SPACING_S:
                return await self.snapshot()
            self._last_attempt_at = now
            self._checking = True
            try:
                await self._look(manual=manual)
            finally:
                self._checking = False
        return await self.snapshot()

    async def _look(self, *, manual: bool) -> None:
        etag = self._etag if self._releases else None
        try:
            result = await self._client.fetch(etag)
        except UpdateError as exc:
            self._fail(exc)
            return
        except Exception as exc:  # noqa: BLE001 — a bug must show as "unexpected", never kill the schedule
            log.exception("🔄 [Güncelleme] beklenmeyen hata")
            self._fail(UpdateError("unexpected", f"{type(exc).__name__}: {exc}"[:200]))
            return
        now = self._clock()
        if result.releases is not None:
            self._releases = [asdict(r) for r in result.releases]
            self._etag = result.etag
        self._last_checked_at = self._last_ok_at = now
        self._error = None
        self._failures = 0
        self._next_check_at = now + self._settings.UPDATE_INTERVAL_S * random.uniform(0.95, 1.05)  # noqa: S311 — so that not everybody asks at once
        self._save()
        ps = await self._get_ps()
        newer = self._newer(ps.update_channel)
        log.info("🔄 [Güncelleme] denetlendi: kurulu %s, en yeni %s", self.current.text, newer[0]["version"] if newer else "—")
        if newer:
            await self._announce(newer[0], manual=manual)

    def _fail(self, exc: UpdateError) -> None:
        now = self._clock()
        self._failures += 1
        self._last_checked_at = now
        self._error = {"code": exc.code, "detail": exc.detail, "retry_at": exc.retry_at, "at": now}
        wait = BACKOFF_S[min(self._failures - 1, len(BACKOFF_S) - 1)]
        self._next_check_at = max(now + wait, (exc.retry_at or 0) + 5.0)
        self._save()
        log.info("🔄 [Güncelleme] denetlenemedi (%s): %s", exc.code, exc.detail)

    async def _announce(self, release: dict[str, Any], *, manual: bool) -> None:
        version = release["version"]
        if version == self._skipped or version in self._announced:
            return
        self._announced.add(version)
        if not manual:     # whoever pressed "Şimdi denetle" is looking at the answer already
            await self._emit("update_available", version=version, security=bool(release.get("security")))

    # ---------------------------------------------------------------- the user's choices

    async def skip(self, version: str) -> dict[str, Any]:
        if parse_version(version) is not None:
            self._skipped = parse_version(version).text  # type: ignore[union-attr]
            self._save()
        return await self.snapshot()

    async def unskip(self) -> dict[str, Any]:
        self._skipped = None
        self._announced.clear()    # the version may be announced again: the user took it back
        self._save()
        return await self.snapshot()

    async def acknowledge_update(self) -> dict[str, Any]:
        """The "güncellendi" toast was shown."""
        real = parse_version(APP_VERSION)
        self._updated_from = None
        if real is not None:
            self._last_seen = real.text
            self._save()
        return await self.snapshot()

    # ---------------------------------------------------------------- the schedule

    def start(self) -> None:
        if self._task is None and not self._policy_disabled:
            self._task = asyncio.create_task(self._run(), name="update-check")

    async def stop(self) -> None:
        task, self._task = self._task, None
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task

    def settings_changed(self) -> None:
        """The user flipped the switch (or the channel): look at the schedule again now."""
        self._wake.set()

    async def _sleep(self, seconds: float) -> None:
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(self._wake.wait(), timeout=max(0.0, seconds))
        self._wake.clear()

    async def _run(self) -> None:
        await self._sleep(self._settings.UPDATE_FIRST_DELAY_S)
        while True:
            try:
                delay = await self._tick()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 — the schedule must outlive a bug
                log.exception("🔄 [Güncelleme] zamanlayıcı hatası")
                delay = IDLE_RECHECK_S
            await self._sleep(delay)

    def _has_announceable(self, channel: str) -> bool:
        newer = self._newer(channel)
        return bool(newer and newer[0]["version"] != self._skipped and newer[0]["version"] not in self._announced)

    def due_at(self, channel: str = "stable") -> float:
        if self._next_check_at is not None:
            return self._next_check_at
        # A restart does not ask again within 6 h of a good answer — unless that answer said "a new version is out" and it was not
        # announced in this run yet: then it looks now (ETag → a cheap 304), so the reminder always follows a check that had internet.
        if self._last_ok_at is not None and not self._has_announceable(channel):
            return self._last_ok_at + RESTART_POLITENESS_S
        return self._clock()

    async def _tick(self) -> float:
        """One pass of the schedule: look when it is time, return how long to sleep."""
        ps = await self._get_ps()
        if not ps.update_check_enabled:
            return IDLE_RECHECK_S
        wait = self.due_at(ps.update_channel) - self._clock()
        if wait > 0:
            return min(wait, 3600.0)
        await self.check(manual=False)
        return max(1.0, self.due_at(ps.update_channel) - self._clock())
