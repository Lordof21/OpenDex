"""The update checker: version order, every way the GitHub call can fail, the schedule, what the user already dealt with.

No network: the transport is a fake (`FakeGet`) that returns queued answers or raises queued exceptions. OpenDeX only informs — there
is no download or install to test."""
from __future__ import annotations

import errno
import json
import socket
import ssl
import sys
import urllib.error
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from starlette.testclient import TestClient

from app.api.v1.endpoints import updates as updates_endpoint
from app.config import Settings
from app.schemas.settings import ProjectSettings
from app.updates import github
from app.updates.github import HttpAnswer, UpdateError
from app.updates.install_kind import detect
from app.updates.service import BACKOFF_S, RESTART_POLITENESS_S, UpdateService
from app.updates.version import is_newer, parse_version
from app.version import APP_VERSION

URL = "https://api.github.com/repos/o/r/releases?per_page=10"


# ---------------------------------------------------------------- helpers

def release(version, *, prerelease=False, body="notes", draft=False, assets=None, html_url=None):
    tag = version if version.startswith("v") else f"v{version}"
    return {
        "tag_name": tag, "name": f"OpenDeX {version}", "draft": draft, "prerelease": prerelease, "body": body,
        "published_at": "2026-11-15T11:46:50Z", "html_url": html_url or f"https://github.com/o/r/releases/tag/{tag}",
        "assets": assets if assets is not None else [
            {"name": f"OpenDeX_{version}_x64_tr-TR.msi", "size": 48_000_000, "state": "uploaded"},
            {"name": f"OpenDeX_{version}_windows-x64_portable.zip", "size": 47_000_000, "state": "uploaded"},
        ],
    }


def answer(payload, *, status=200, etag='W/"one"', headers=None):
    hdrs = {"etag": etag} if etag else {}
    hdrs.update(headers or {})
    body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    return HttpAnswer(status, hdrs, body, URL)


class FakeGet:
    """Returns / raises what was queued, in order; the last entry repeats."""

    def __init__(self, *steps):
        self.steps = list(steps)
        self.calls: list[dict] = []

    def __call__(self, url, headers):
        self.calls.append({"url": url, "headers": dict(headers)})
        step = self.steps.pop(0) if len(self.steps) > 1 else self.steps[0]
        if isinstance(step, BaseException):
            raise step
        if callable(step):
            return step(headers)
        return step


class Clock:
    def __init__(self, now=1_000_000.0):
        self.now = now

    def __call__(self):
        return self.now


class Store:
    def __init__(self, **values):
        self.value = ProjectSettings(**values)

    async def get(self):
        return self.value

    async def save(self, value):
        self.value = value


def make_service(tmp_path, *steps, current=None, clock=None, store=None, emit=None, install=None, **settings):
    clock = clock or Clock()
    store = store or Store()
    emitted: list[tuple] = []

    async def default_emit(type_, **payload):
        emitted.append((type_, payload))

    config = Settings(
        UPDATE_CHECK=settings.pop("UPDATE_CHECK", True), UPDATE_REPO="o/r", UPDATE_STATE_FILE=tmp_path / "state.json",
        UPDATE_FIRST_DELAY_S=0.0, UPDATE_FAKE_CURRENT=current or "", **settings,
    )
    fake = FakeGet(*steps)
    service = UpdateService(
        config, emit=emit or default_emit, get_project_settings=store.get,
        http_get=fake, clock=clock, install_info=install or detect(packaged=False),
    )
    service.emitted = emitted
    service.fake = fake
    service.clock = clock
    service.store = store
    return service


# ---------------------------------------------------------------- version order

@pytest.mark.parametrize("candidate,current,newer", [
    ("0.9.4", "0.9.3", True),
    ("v0.9.10", "0.9.9", True),          # numeric, not alphabetical
    ("0.9.3", "0.9.3", False),
    ("0.9.2", "0.9.3", False),
    ("1.0", "0.9.9", True),
    ("0.9.4-beta.1", "0.9.3", True),
    ("0.9.4-beta.1", "0.9.4", False),    # a pre-release is older than its final release
    ("0.9.4", "0.9.4-beta.2", True),
    ("0.9.4-beta.10", "0.9.4-beta.2", True),
    ("0.9.4-rc.1", "0.9.4-beta.9", True),
])
def test_version_order(candidate, current, newer):
    assert is_newer(parse_version(candidate), parse_version(current)) is newer


@pytest.mark.parametrize("text", ["", "latest", "v", "1.2.3.4.5", "nightly-2026", None])
def test_not_a_version(text):
    assert parse_version(text) is None


def test_version_text_is_canonical():
    assert parse_version("v0.9.4").text == "0.9.4"
    assert parse_version("0.9").text == "0.9.0"
    assert parse_version("0.9.5-beta.1").text == "0.9.5-beta.1"


# ---------------------------------------------------------------- classification of failures

def _classify(exc):
    return github.classify_exception(exc)


def test_name_cannot_be_looked_up_is_offline():
    err = urllib.error.URLError(socket.gaierror(11001, "getaddrinfo failed"))
    assert _classify(err).code == "offline"


def test_no_route_is_offline():
    assert _classify(urllib.error.URLError(OSError(errno.ENETUNREACH, "unreachable"))).code == "offline"
    winerr = OSError(); winerr.winerror = 10051
    assert _classify(urllib.error.URLError(winerr)).code == "offline"


def test_refused_is_unreachable():
    assert _classify(urllib.error.URLError(ConnectionRefusedError(10061, "refused"))).code == "unreachable"


def test_a_hung_connection_is_a_timeout():
    assert _classify(urllib.error.URLError(TimeoutError("timed out"))).code == "timeout"
    assert _classify(TimeoutError("read timed out")).code == "timeout"


def test_certificate_trouble_is_tls():
    assert _classify(urllib.error.URLError(ssl.SSLCertVerificationError(1, "bad certificate"))).code == "tls"


def test_proxy_tunnel_407():
    assert _classify(OSError("Tunnel connection failed: 407 Proxy Authentication Required")).code == "proxy_auth"


def test_a_bug_is_unexpected_not_a_stack_trace():
    assert _classify(KeyError("x")).code == "unexpected"


@pytest.mark.parametrize("status,code", [(407, "proxy_auth"), (403, "rate_limited"), (429, "rate_limited"), (404, "not_found"),
                                         (500, "server_error"), (503, "server_error"), (418, "bad_response")])
def test_status_codes(status, code):
    assert github.classify_status(HttpAnswer(status, {}, b"", URL), 100.0).code == code


def test_ok_and_not_modified_are_no_failure():
    assert github.classify_status(HttpAnswer(200, {}, b"", URL), 0) is None
    assert github.classify_status(HttpAnswer(304, {}, b"", URL), 0) is None


def test_rate_limit_waits_for_the_time_github_names():
    reset = github.classify_status(HttpAnswer(403, {"x-ratelimit-remaining": "0", "x-ratelimit-reset": "1000900"}, b"", URL), 1000000.0)
    assert reset.retry_at == 1000900.0
    after = github.classify_status(HttpAnswer(429, {"retry-after": "120"}, b"", URL), 1000000.0)
    assert after.retry_at == 1000120.0
    unknown = github.classify_status(HttpAnswer(403, {}, b"", URL), 1000000.0)
    assert unknown.retry_at == 1000000.0 + github.DEFAULT_RATE_LIMIT_WAIT_S


# ---------------------------------------------------------------- parsing the release list

def test_releases_are_newest_version_first_and_drafts_and_odd_tags_are_dropped():
    parsed = github.parse_releases(
        [release("0.9.2"), release("0.9.10"), release("0.9.4", draft=True), {"tag_name": "nightly", "assets": []}, release("0.9.3")], "o/r"
    )
    assert [r.version for r in parsed] == ["0.9.10", "0.9.3", "0.9.2"]


def test_prerelease_flag_and_security_marker():
    parsed = github.parse_releases(
        [release("0.9.5-beta.1"), release("0.9.4", body="Fix.\n<!-- opendex:security -->\n"), release("0.9.3", prerelease=True)], "o/r"
    )
    by = {r.version: r for r in parsed}
    assert by["0.9.5-beta.1"].prerelease and by["0.9.3"].prerelease and not by["0.9.4"].prerelease
    assert by["0.9.4"].security and not by["0.9.3"].security


def test_a_foreign_release_link_is_replaced_by_the_repository_page():
    parsed = github.parse_releases([release("0.9.4", html_url="https://evil.example/x")], "o/r")
    assert parsed[0].html_url == "https://github.com/o/r/releases/tag/v0.9.4"
    ok = github.parse_releases([release("0.9.4")], "o/r")
    assert ok[0].html_url == "https://github.com/o/r/releases/tag/v0.9.4"


def test_not_a_list_is_a_bad_response():
    with pytest.raises(UpdateError) as err:
        github.parse_releases({"message": "hi"}, "o/r")
    assert err.value.code == "bad_response"


def test_notes_are_capped():
    parsed = github.parse_releases([release("0.9.4", body="x" * 100_000)], "o/r")
    assert len(parsed[0].notes_md) == github.MAX_NOTES_CHARS


# ---------------------------------------------------------------- a check

async def test_a_newer_release_is_found(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4"), release("0.9.3"), release("0.9.2")]), current="0.9.3")
    snap = await svc.check(manual=True)
    assert snap["status"] == "available"
    assert snap["latest"]["version"] == "0.9.4"
    assert snap["latest"]["size"] == 48_000_000           # dev → the installer's size
    assert [r["version"] for r in snap["newer"]] == ["0.9.4"]
    assert snap["current_release"]["version"] == "0.9.3"
    assert snap["error"] is None and snap["last_ok_at"] == svc.clock.now


async def test_every_release_in_between_is_listed_newest_first(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.6"), release("0.9.5"), release("0.9.4"), release("0.9.3")]), current="0.9.3")
    snap = await svc.check(manual=True)
    assert [r["version"] for r in snap["newer"]] == ["0.9.6", "0.9.5", "0.9.4"]


async def test_up_to_date(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.3")]), current="0.9.3")
    snap = await svc.check(manual=True)
    assert snap["status"] == "uptodate" and snap["latest"] is None and snap["newer"] == []


async def test_never_asked_is_unknown(tmp_path):
    svc = make_service(tmp_path, answer([]))
    assert (await svc.snapshot())["status"] == "unknown"


async def test_installed_size_follows_the_install_kind(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3", install=detect(packaged=True, executable=r"D:\Tools\OpenDeX\opendex-backend.exe", program_files=[r"C:\Program Files"], platform="win32"))
    snap = await svc.check(manual=True)
    assert snap["install"]["kind"] == "portable" and snap["latest"]["size"] == 47_000_000


async def test_the_channel_decides_about_prereleases(tmp_path):
    payload = [release("0.9.5-beta.1", prerelease=True), release("0.9.4"), release("0.9.3")]
    svc = make_service(tmp_path, answer(payload), current="0.9.3")
    assert (await svc.check(manual=True))["latest"]["version"] == "0.9.4"
    svc.store.value = svc.store.value.model_copy(update={"update_channel": "beta"})
    assert (await svc.snapshot())["latest"]["version"] == "0.9.5-beta.1"


async def test_a_failure_keeps_the_last_good_answer(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4")]), urllib.error.URLError(socket.gaierror(11001, "x")), current="0.9.3")
    await svc.check(manual=True)
    svc.clock.now += 100
    snap = await svc.check(manual=True)
    assert snap["error"]["code"] == "offline"
    assert snap["status"] == "available" and snap["latest"]["version"] == "0.9.4"     # "last known" is still there
    assert snap["last_ok_at"] == 1_000_000.0 and snap["last_checked_at"] == 1_000_100.0


async def test_a_good_answer_clears_the_error(tmp_path):
    svc = make_service(tmp_path, TimeoutError("slow"), answer([release("0.9.3")]), current="0.9.3")
    assert (await svc.check(manual=True))["error"]["code"] == "timeout"
    svc.clock.now += 100
    assert (await svc.check(manual=True))["error"] is None


async def test_an_unchanged_list_is_answered_with_304_and_keeps_what_we_know(tmp_path):
    def conditional(headers):
        return HttpAnswer(304, {}, b"", URL) if headers.get("If-None-Match") == 'W/"one"' else answer([release("0.9.4")])

    svc = make_service(tmp_path, answer([release("0.9.4")]), conditional, current="0.9.3")
    await svc.check(manual=True)
    svc.clock.now += 100
    snap = await svc.check(manual=True)
    assert svc.fake.calls[1]["headers"]["If-None-Match"] == 'W/"one"'
    assert snap["latest"]["version"] == "0.9.4" and snap["error"] is None and snap["last_ok_at"] == 1_000_100.0


async def test_only_the_version_number_and_the_app_name_are_sent(tmp_path):
    svc = make_service(tmp_path, answer([]))
    await svc.check(manual=True)
    sent = svc.fake.calls[0]["headers"]
    assert sent["User-Agent"] == f"OpenDeX/{APP_VERSION}"
    assert set(sent) <= {"Accept", "X-GitHub-Api-Version", "User-Agent", "If-None-Match"}


async def test_a_second_check_within_five_seconds_is_answered_from_memory(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.3")]))
    await svc.check(manual=True)
    svc.clock.now += 2
    await svc.check(manual=True)
    assert len(svc.fake.calls) == 1
    svc.clock.now += 10
    await svc.check(manual=True)
    assert len(svc.fake.calls) == 2


async def test_the_policy_switch_stops_everything(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4")]), UPDATE_CHECK=False)
    snap = await svc.check(manual=True)
    assert svc.fake.calls == []
    assert snap["error"]["code"] == "disabled_by_policy" and snap["policy_disabled"] and snap["auto_check"] is False
    svc.start()
    assert svc._task is None


async def test_unexpected_errors_never_escape(tmp_path):
    svc = make_service(tmp_path, KeyError("boom"))
    snap = await svc.check(manual=True)
    assert snap["error"]["code"] == "unexpected"


async def test_a_bad_body_is_a_bad_response(tmp_path):
    svc = make_service(tmp_path, answer(b"<html>captive portal</html>"))
    assert (await svc.check(manual=True))["error"]["code"] == "bad_response"


# ---------------------------------------------------------------- announcements

async def test_a_new_version_is_announced_once_by_the_schedule(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4", body="x<!-- opendex:security -->")]), current="0.9.3")
    await svc.check(manual=False)
    svc.clock.now += 100
    await svc.check(manual=False)
    assert svc.emitted == [("update_available", {"version": "0.9.4", "security": True})]


async def test_a_manual_check_does_not_toast_but_counts_as_announced(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3")
    await svc.check(manual=True)
    svc.clock.now += 100
    await svc.check(manual=False)
    assert svc.emitted == []


async def test_a_skipped_version_is_never_announced_but_a_newer_one_is(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4")]), answer([release("0.9.5"), release("0.9.4")]), current="0.9.3")
    await svc.skip("v0.9.4")
    await svc.check(manual=False)
    assert svc.emitted == []
    snap = await svc.snapshot()
    assert snap["latest_skipped"] is True and snap["skipped_version"] == "0.9.4"
    svc.clock.now += 100
    await svc.check(manual=False)
    assert svc.emitted == [("update_available", {"version": "0.9.5", "security": False})]


async def test_unskip_makes_the_version_announceable_again(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3")
    await svc.skip("0.9.4")
    await svc.check(manual=False)
    await svc.unskip()
    svc.clock.now += 100
    await svc.check(manual=False)
    assert [e[0] for e in svc.emitted] == ["update_available"]


async def test_garbage_is_not_a_skippable_version(tmp_path):
    svc = make_service(tmp_path, answer([]))
    assert (await svc.skip("whatever"))["skipped_version"] is None


# ---------------------------------------------------------------- the schedule

async def test_a_failure_backs_off_15_minutes_then_an_hour_then_six(tmp_path):
    svc = make_service(tmp_path, TimeoutError("slow"))
    waits = []
    for _ in range(4):
        svc.clock.now += 10_000_000
        await svc.check(manual=True)
        waits.append(svc._next_check_at - svc.clock.now)
    assert waits == [BACKOFF_S[0], BACKOFF_S[1], BACKOFF_S[2], BACKOFF_S[2]]


async def test_a_rate_limit_waits_for_the_time_github_named(tmp_path):
    svc = make_service(tmp_path, answer(b"{}", status=403, headers={"x-ratelimit-remaining": "0", "x-ratelimit-reset": str(1_000_000 + 7200)}))
    snap = await svc.check(manual=True)
    assert snap["error"]["code"] == "rate_limited" and snap["error"]["retry_at"] == 1_007_200.0
    assert svc._next_check_at >= 1_007_200.0


async def test_after_a_good_answer_the_next_look_is_about_a_day_away(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.3")]))
    await svc.check(manual=True)
    assert 0.9 * 86400 < svc._next_check_at - svc.clock.now < 1.1 * 86400


async def test_the_schedule_looks_on_its_own_with_no_question_asked_first(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.3")]))
    assert "privacy_notice_pending" not in await svc.snapshot()
    await svc._tick()
    assert len(svc.fake.calls) == 1


async def test_the_schedule_does_not_look_when_the_user_switched_it_off(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.3")]), store=Store(update_check_enabled=False))
    await svc._tick()
    assert svc.fake.calls == []
    assert (await svc.snapshot())["auto_check"] is False
    await svc.check(manual=True)               # ...but a manual look always works
    assert len(svc.fake.calls) == 1


async def test_the_schedule_looks_when_it_is_time(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.3")]))
    await svc._tick()
    assert len(svc.fake.calls) == 1
    await svc._tick()                           # not due again for a day
    assert len(svc.fake.calls) == 1


async def test_a_restart_does_not_ask_again_within_six_hours(tmp_path):
    first = make_service(tmp_path, answer([release("0.9.3")]))
    await first.check(manual=True)
    again = make_service(tmp_path, answer([release("0.9.3")]), clock=Clock(first.clock.now + 3600))
    assert again.due_at() == first.clock.now + RESTART_POLITENESS_S
    await again._tick()
    assert again.fake.calls == []


async def test_a_new_launch_asks_again_about_a_version_the_user_only_postponed(tmp_path):
    """"Hatırlat" is just closing the dialog: the next RUN of the app announces the same version again."""
    first = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3")
    await first.check(manual=False)
    assert [e[0] for e in first.emitted] == ["update_available"]
    second = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3", clock=Clock(first.clock.now + 3600))
    await second.check(manual=False)
    assert second.emitted == [("update_available", {"version": "0.9.4", "security": False})]


async def test_a_skipped_version_stays_silent_in_later_launches(tmp_path):
    first = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3")
    await first.skip("0.9.4")
    second = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3", clock=Clock(first.clock.now + 90_000))
    await second.check(manual=False)
    assert second.emitted == []


async def test_a_launch_with_a_known_new_version_looks_at_once_instead_of_waiting_six_hours(tmp_path):
    first = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3")
    await first.check(manual=True)
    second = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3", clock=Clock(first.clock.now + 600))
    assert second.due_at() == second.clock.now                    # cheap 304 now, so the reminder follows a check that had internet
    await second._tick()
    assert len(second.fake.calls) == 1 and second.emitted[0][0] == "update_available"


async def test_after_announcing_in_this_run_the_politeness_wait_is_back(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3")
    await svc.check(manual=False)
    svc._next_check_at = None                                    # as after a restart of the schedule, same run
    assert svc.due_at() == svc._last_ok_at + RESTART_POLITENESS_S


async def test_no_reminder_comes_from_the_cache_alone_when_offline(tmp_path):
    first = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3")
    await first.check(manual=True)
    offline = make_service(tmp_path, urllib.error.URLError(socket.gaierror(11001, "x")), current="0.9.3", clock=Clock(first.clock.now + 600))
    await offline._tick()
    assert offline.emitted == []                                  # the dialog only ever follows a check that reached GitHub
    assert (await offline.snapshot())["error"]["code"] == "offline"


# ---------------------------------------------------------------- what survives a restart

async def test_the_last_answer_is_on_screen_before_the_network_is(tmp_path):
    first = make_service(tmp_path, answer([release("0.9.4")]), current="0.9.3")
    await first.check(manual=True)
    second = make_service(tmp_path, urllib.error.URLError(socket.gaierror(11001, "x")), current="0.9.3")
    snap = await second.snapshot()
    assert snap["status"] == "available" and snap["latest"]["version"] == "0.9.4" and snap["last_ok_at"] == first.clock.now
    after = await second.check(manual=True)
    assert after["error"]["code"] == "offline" and after["latest"]["version"] == "0.9.4"


async def test_a_broken_state_file_is_ignored(tmp_path):
    (tmp_path / "state.json").write_text("{not json", encoding="utf-8")
    svc = make_service(tmp_path, answer([release("0.9.3")]))
    assert (await svc.snapshot())["status"] == "unknown"
    (tmp_path / "state.json").write_text(json.dumps({"releases": "x", "last_ok_at": "never", "skipped_version": 5}), encoding="utf-8")
    assert (await make_service(tmp_path, answer([])).snapshot())["status"] == "unknown"


async def test_a_newer_running_version_than_last_time_is_reported_once(tmp_path):
    (tmp_path / "state.json").write_text(json.dumps({"last_seen_version": "0.9.0"}), encoding="utf-8")
    svc = make_service(tmp_path, answer([]))
    assert (await svc.snapshot())["updated_from"] == "0.9.0"
    assert (await svc.acknowledge_update())["updated_from"] is None
    assert (await make_service(tmp_path, answer([])).snapshot())["updated_from"] is None


async def test_the_first_run_and_a_downgrade_announce_nothing(tmp_path):
    assert (await make_service(tmp_path, answer([])).snapshot())["updated_from"] is None      # no state file yet
    (tmp_path / "state.json").write_text(json.dumps({"last_seen_version": "9.9.9"}), encoding="utf-8")
    assert (await make_service(tmp_path, answer([])).snapshot())["updated_from"] is None


async def test_the_developer_override_shows_the_new_version_screen(tmp_path):
    svc = make_service(tmp_path, answer([release("0.9.3")]), current="0.9.0")
    snap = await svc.check(manual=True)
    assert snap["current"] == "0.9.0" and snap["dev_fake_current"] and snap["latest"]["version"] == "0.9.3"


async def test_the_developer_override_is_ignored_in_a_shipped_build(tmp_path, monkeypatch):
    from app.updates import service as service_module
    monkeypatch.setattr(service_module, "IS_PACKAGED", True)
    svc = make_service(tmp_path, answer([]), current="0.1.0")
    assert svc.current.text == APP_VERSION and not (await svc.snapshot())["dev_fake_current"]


async def test_the_api_root_is_https_or_this_computer_only(tmp_path):
    from app.updates.service import DEFAULT_API_BASE, _safe_api_base
    assert _safe_api_base("https://ghe.example/api/v3") == "https://ghe.example/api/v3"
    assert _safe_api_base("http://127.0.0.1:9000/") == "http://127.0.0.1:9000"
    assert _safe_api_base("http://evil.example") == DEFAULT_API_BASE
    assert _safe_api_base("ftp://x") == DEFAULT_API_BASE
    assert _safe_api_base("") == DEFAULT_API_BASE


# ---------------------------------------------------------------- how it is installed

@pytest.mark.skipif(sys.platform != "win32", reason="Program Files / drive-letter paths only mean something to Windows' path rules")
def test_install_kind():
    assert detect(packaged=False).kind == "dev"
    pf = [r"C:\Program Files"]
    assert detect(packaged=True, executable=r"C:\Program Files\OpenDeX\opendex-backend.exe", program_files=pf).kind == "msi"
    assert detect(packaged=True, executable=r"D:\Downloads\OpenDeX\opendex-backend.exe", program_files=pf).kind == "portable"
    assert detect(packaged=True, executable=r"C:\Program Files Tools\OpenDeX\x.exe", program_files=pf).kind == "portable"


# ---------------------------------------------------------------- the routes

def _client(tmp_path, *steps, **kwargs):
    svc = make_service(tmp_path, *steps, **kwargs)
    app = FastAPI()
    app.include_router(updates_endpoint.router, prefix="/api")
    app.state.ctx = SimpleNamespace(updates=svc)
    return TestClient(app), svc


def test_routes_round_trip(tmp_path):
    client, svc = _client(tmp_path, answer([release("0.9.4"), release("0.9.3")]), current="0.9.3")
    snap = client.get("/api/updates").json()
    assert snap["status"] == "unknown" and snap["current"] == "0.9.3"
    snap = client.post("/api/updates/check").json()
    assert snap["status"] == "available" and snap["latest"]["version"] == "0.9.4"
    assert client.post("/api/updates/skip", json={"version": "0.9.4"}).json()["latest_skipped"] is True
    assert client.post("/api/updates/unskip").json()["skipped_version"] is None
    assert client.post("/api/updates/acknowledge").json()["updated_from"] is None
    assert client.post("/api/updates/notice", json={"enabled": False}).status_code == 404     # the first-run question is gone


def test_the_skip_route_validates_its_body(tmp_path):
    client, _ = _client(tmp_path, answer([]))
    assert client.post("/api/updates/skip", json={}).status_code == 422


@pytest.mark.parametrize("origin, target, goes", [
    ("https://api.github.com/a", "https://api.github.com/b", True),
    ("https://api.github.com/a", "http://api.github.com/b", False),
    ("http://127.0.0.1:9/a", "http://127.0.0.1:9/b", True),
])
def test_a_redirect_never_leaves_https(origin, target, goes):
    import urllib.request

    from app.updates.github import _SameHostRedirect

    handler = _SameHostRedirect({"api.github.com", "127.0.0.1"})
    answer = handler.redirect_request(urllib.request.Request(origin), None, 302, "moved", {}, target)
    assert (answer is not None) is goes
