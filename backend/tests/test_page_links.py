"""Web links between the phone and the PC: what may be passed on, what a phone app says it shows, and how a link is opened on the phone."""
import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.windows import page_links
from app.windows.page_links import (
    PageLinkReader,
    clean_https_url,
    iso_duration_ms,
    open_url,
    page_link_from_assist,
    viewer_for,
    viewer_from_query,
    wait_for_display,
)

WIKI = "https://en.wikipedia.org/wiki/Android_(operating_system)"
# Measured on the phone (Brave): the page address, a content provider for the page text, the launching intent.
BRAVE_REPLY = {
    "type": "assist_content", "ok": True, "task_id": 5376, "web_uri": WIKI,
    "structured": json.dumps({"page_metadata": {"is_work_profile": False, "content_uri": "content://com.brave.browser.PageContentProvider/text/x"}}),
    "intent": "Intent { act=android.intent.action.VIEW pkg=com.brave.browser }",
}
YOUTUBE_REPLY = {
    "type": "assist_content", "ok": True, "web_uri": "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    "structured": json.dumps({"@videoId": "jNQXAC9IVRw", "@videoTimeStamp": "PT6M39.7S", "@isPlayerVisible": True, "@isPlayerMinimized": False}),
}
# Measured: Reddit and YouTube Music answer with an intent only.
NO_PAGE_REPLY = {"type": "assist_content", "ok": True, "intent": "Intent { cmp=com.reddit.frontpage/.MainActivity }"}


# ------------------------------------------------------------------ the address


@pytest.mark.parametrize("raw, expected", [
    (WIKI, WIKI),
    ("  https://example.com/a?b=1&c=2#frag  ", "https://example.com/a?b=1&c=2#frag"),
    ("HTTPS://Example.COM/Path", "https://example.com/Path"),
    ("https://example.com/a b", "https://example.com/a%20b"),                      # a space inside is encoded, not passed to a shell
    ("https://example.com/it's", "https://example.com/it%27s"),                    # a quote can never close the shell's quote
    ("https://example.com/?q=a|b[1]", "https://example.com/?q=a%7Cb%5B1%5D"),
    ("https://bücher.example/straße", "https://xn--bcher-kva.example/stra%C3%9Fe"),   # IDN host in ASCII
    ("https://example.com:8443/x", "https://example.com:8443/x"),
    ("https://example.com/%E2%9C%93", "https://example.com/%E2%9C%93"),             # existing escapes are kept
])
def test_a_good_address_is_rebuilt_in_a_form_that_is_safe_to_pass_on(raw, expected):
    assert clean_https_url(raw) == expected


@pytest.mark.parametrize("raw", [
    None, 5, "", "   ", "http://example.com/", "javascript:alert(1)", "file:///sdcard/x", "intent://x#Intent;end", "content://a/b",
    "data:text/html,hi", "ftp://example.com/", "//example.com/", "example.com", "https://", "https:///path",
    "https://user:pass@example.com/", "https://user@example.com/", "https://example.com/\nx", "https://example.com/\x00",
    "https://exa mple.com/", "https://" + "a" * 70 + ".com/", "https://example.com/" + "a" * 2100,
    "https://example.com:99999/", "https://-.example/\u0000",
    "https://[2001:db8::1]/x",       # a bracketed host is outside the pattern the shell line allows: not offered
])
def test_what_must_not_be_passed_on_is_refused(raw):
    assert clean_https_url(raw) is None


def test_the_rebuilt_address_has_nothing_a_shell_reads_as_syntax():
    for raw in ["https://e.com/`id`", "https://e.com/$(id)", "https://e.com/;rm -rf /", "https://e.com/a'b\"c\\d", "https://e.com/<x>{y}|z"]:
        clean = clean_https_url(raw)
        assert clean is None or page_links._URL_RE.fullmatch(clean)
        assert clean is None or not any(ch in clean for ch in "'\"`\\ <>{}|[]^")


def test_the_site_is_shown_without_www():
    assert page_links.site_of("https://www.youtube.com/watch?v=1") == "youtube.com"
    assert page_links.site_of("https://m.example.com/") == "m.example.com"


@pytest.mark.parametrize("value, ms", [
    ("PT6M39.7S", 399_700), ("PT1H2M3S", 3_723_000), ("PT45S", 45_000), ("PT2M", 120_000), ("P1DT1H", 90_000_000), ("PT0S", 0),
])
def test_the_second_a_player_is_at_is_read(value, ms):
    assert iso_duration_ms(value) == ms


@pytest.mark.parametrize("value", [None, 12, "", "P", "PT", "6M39S", "PT-5S", "abc", "PT5X"])
def test_a_second_that_cannot_be_read_is_none(value):
    assert iso_duration_ms(value) is None


# ------------------------------------------------------------------ phone → PC


def test_a_browsers_answer_is_a_page_without_a_second():
    lookup = page_link_from_assist(BRAVE_REPLY)
    assert lookup.reason is None
    link = lookup.link
    assert (link.url, link.host, link.position_ms, link.video) == (WIKI, "en.wikipedia.org", None, False)


def test_a_players_answer_carries_the_second_it_is_at():
    link = page_link_from_assist(YOUTUBE_REPLY).link
    assert link.url == "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=399s"
    assert (link.host, link.position_ms, link.video) == ("youtube.com", 399_700, True)


def test_an_app_that_names_no_page_gets_no_link():
    assert page_link_from_assist(NO_PAGE_REPLY) == page_links.PageLookup(None, "no_page")
    assert page_link_from_assist({"ok": True, "web_uri": "   "}).reason == "no_page"
    assert page_link_from_assist({"ok": False, "error": "no_content"}).reason == "no_page"
    assert page_link_from_assist(None).reason == "no_page"


def test_a_page_that_is_not_https_is_not_offered():
    assert page_link_from_assist({"ok": True, "web_uri": "http://example.com/"}).reason == "not_https"
    assert page_link_from_assist({"ok": True, "web_uri": "content://x/y"}).reason == "not_https"
    assert page_link_from_assist({"ok": True, "web_uri": "https://user:pw@example.com/"}).reason == "not_https"


class _Clock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now


def _daemon(reply=BRAVE_REPLY, *, task=5376, connected=True, supported=True):
    daemon = MagicMock()
    daemon.is_connected = connected
    daemon.supports = MagicMock(return_value=supported)
    daemon.find_task = AsyncMock(return_value={"found": task is not None, "task_id": task})
    daemon.assist_content = AsyncMock(return_value=reply)
    daemon.refresh_media = AsyncMock()
    daemon.send_media_action = AsyncMock(return_value=True)
    return daemon


async def test_the_page_is_asked_of_the_window_s_own_display_and_kept_for_a_few_seconds():
    daemon, clock = _daemon(), _Clock()
    reader = PageLinkReader(lambda: daemon, clock=clock)
    first = await reader.read("com.brave.browser", "219")
    again = await reader.read("com.brave.browser", "219")
    assert first.link.url == WIKI and again is first
    daemon.find_task.assert_awaited_once_with("com.brave.browser", "219")
    daemon.assist_content.assert_awaited_once_with(5376)
    clock.now += page_links.CACHE_S + 0.1
    await reader.read("com.brave.browser", "219")
    assert daemon.assist_content.await_count == 2
    await reader.read("com.brave.browser", "0")          # another display is another question
    assert daemon.find_task.await_count == 3


async def test_a_fresh_ask_skips_what_is_kept_and_replaces_it():
    daemon, clock = _daemon(YOUTUBE_REPLY), _Clock()
    reader = PageLinkReader(lambda: daemon, clock=clock)
    await reader.read("com.google.android.youtube", "")
    moved = dict(YOUTUBE_REPLY, structured=json.dumps({"@videoId": "jNQXAC9IVRw", "@videoTimeStamp": "PT7M0S"}))
    daemon.assist_content = AsyncMock(return_value=moved)
    assert (await reader.read("com.google.android.youtube", "")).link.position_ms == 399_700            # kept
    now = await reader.read("com.google.android.youtube", "", fresh=True)
    assert now.link.position_ms == 420_000
    assert (await reader.read("com.google.android.youtube", "")).link.position_ms == 420_000           # and the fresh answer is what is kept


async def test_two_asks_at_the_same_moment_are_one_question():
    daemon = _daemon()
    gate = asyncio.Event()

    async def slow(_task):
        await gate.wait()
        return BRAVE_REPLY

    daemon.assist_content = AsyncMock(side_effect=slow)
    reader = PageLinkReader(lambda: daemon)
    asks = [asyncio.ensure_future(reader.read("com.brave.browser", "219")) for _ in range(3)]
    await asyncio.sleep(0.05)
    gate.set()
    results = await asyncio.gather(*asks)
    assert daemon.assist_content.await_count == 1
    assert all(r.link and r.link.url == WIKI for r in results)


@pytest.mark.parametrize("daemon, reason", [
    (None, "no_daemon"),
    (_daemon(connected=False), "no_daemon"),
    (_daemon(supported=False), "no_daemon"),
    (_daemon(task=None), "no_task"),
    (_daemon(NO_PAGE_REPLY), "no_page"),
    (_daemon(None), "no_page"),
])
async def test_why_there_is_no_link_is_said(daemon, reason):
    assert (await PageLinkReader(lambda: daemon).read("com.reddit.frontpage", "219")).reason == reason


async def test_a_phone_that_fails_is_no_page_and_never_an_error():
    daemon = _daemon()
    daemon.assist_content = AsyncMock(side_effect=OSError("link down"))
    assert (await PageLinkReader(lambda: daemon).read("com.brave.browser", "219")).reason == "no_page"


async def test_a_missing_daemon_is_a_moment_and_is_not_remembered():
    state = {"daemon": None}
    reader = PageLinkReader(lambda: state["daemon"])
    assert (await reader.read("com.brave.browser", "219")).reason == "no_daemon"
    state["daemon"] = _daemon()
    assert (await reader.read("com.brave.browser", "219")).link is not None


async def test_a_package_that_is_not_one_is_never_sent_to_the_phone():
    daemon = _daemon()
    assert (await PageLinkReader(lambda: daemon).read("com.x; reboot", "219")).reason == "no_task"
    daemon.find_task.assert_not_awaited()


async def test_the_phone_player_is_paused_only_when_it_is_playing():
    daemon = _daemon()
    daemon.refresh_media = AsyncMock(return_value={"sessions": [{"package": "com.google.android.youtube", "state": "PLAYING"}]})
    reader = PageLinkReader(lambda: daemon)
    assert await reader.pause_if_playing("com.google.android.youtube") is True
    daemon.send_media_action.assert_awaited_once_with("pause", "com.google.android.youtube")
    daemon.send_media_action.reset_mock()
    daemon.refresh_media = AsyncMock(return_value={"sessions": [{"package": "com.google.android.youtube", "state": "PAUSED"}]})
    assert await reader.pause_if_playing("com.google.android.youtube") is False
    daemon.refresh_media = AsyncMock(return_value={"sessions": [{"package": "com.spotify.music", "state": "PLAYING"}]})
    assert await reader.pause_if_playing("com.google.android.youtube") is False      # somebody else's music is left alone
    daemon.send_media_action.assert_not_awaited()
    assert await PageLinkReader(lambda: None).pause_if_playing("com.google.android.youtube") is False


# ------------------------------------------------------------------ PC → phone

# `cmd package query-activities --brief` as the phone printed it (the best match is listed first).
QUERY_YOUTUBE = """2 activities found:
  Activity #0:
    priority=0 preferredOrder=0 match=0x508000 specificIndex=-1 isDefault=true
    com.google.android.youtube/.UrlActivity
  Activity #1:
    priority=0 preferredOrder=0 match=0x208000 specificIndex=-1 isDefault=true
    com.android.chrome/com.google.android.apps.chrome.IntentDispatcher
"""
CHOOSER_ONLY = "1 activities found:\n  Activity #0:\n    priority=0 preferredOrder=0 match=0x0 specificIndex=-1 isDefault=false\n    com.android.intentresolver/.ResolverActivity\n"


def test_the_app_for_a_link_is_the_best_match_never_the_chooser():
    assert viewer_from_query(QUERY_YOUTUBE) == "com.google.android.youtube"
    assert viewer_from_query(CHOOSER_ONLY) is None
    assert viewer_from_query("No activity found") is None
    assert viewer_from_query("") is None
    assert viewer_from_query(CHOOSER_ONLY + "    com.android.chrome/.Main\n") == "com.android.chrome"


async def test_the_app_is_asked_of_android_with_a_rebuilt_address():
    adb = MagicMock()
    adb.shell = AsyncMock(return_value=QUERY_YOUTUBE)
    assert await viewer_for(adb, "R5C", "https://www.youtube.com/watch?v=a b") == "com.google.android.youtube"
    command = adb.shell.await_args.args[0]
    assert command.startswith("cmd package query-activities --brief -a android.intent.action.VIEW")
    assert "-d 'https://www.youtube.com/watch?v=a%20b'" in command
    assert await viewer_for(adb, "R5C", "http://example.com/") is None
    adb.shell = AsyncMock(side_effect=OSError("offline"))
    assert await viewer_for(adb, "R5C", WIKI) is None


async def test_a_link_is_opened_on_a_display_in_the_named_app():
    adb = MagicMock()
    adb.shell = AsyncMock(return_value="Starting: Intent { act=android.intent.action.VIEW dat=https://en.wikipedia.org/... }\n")
    outcome = await open_url(adb, "R5C", WIKI, display_id="219", package="com.android.chrome")
    assert outcome == page_links.OpenOutcome(True, "opened", "com.android.chrome")
    assert adb.shell.await_args.args[0] == (
        f"am start --display 219 -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '{WIKI}' -p com.android.chrome")
    assert adb.shell.await_args.kwargs["serial"] == "R5C"


async def test_without_an_app_android_chooses():
    adb = MagicMock()
    adb.shell = AsyncMock(return_value="Starting: Intent {...}")
    await open_url(adb, "R5C", WIKI, display_id="0", package=None)
    assert " -p " not in adb.shell.await_args.args[0]


@pytest.mark.parametrize("url, display, package", [
    ("http://example.com/", "0", None), ("javascript:alert(1)", "0", None), (WIKI, "0; reboot", None), (WIKI, "", None),
    (WIKI, "0", "com.x; reboot"), (WIKI, "0", "not a package"),
])
async def test_nothing_unsafe_reaches_the_shell(url, display, package):
    adb = MagicMock()
    adb.shell = AsyncMock(return_value="")
    outcome = await open_url(adb, "R5C", url, display_id=display, package=package)
    assert outcome.ok is False
    adb.shell.assert_not_awaited()


@pytest.mark.parametrize("output", [
    "Error: Activity not started, unable to resolve Intent { act=android.intent.action.VIEW }",
    "Exception occurred while executing 'start':\njava.lang.SecurityException",
    "Error type 3\nError: Activity class {x/y} does not exist.",
])
async def test_a_refusal_by_the_phone_is_said(output):
    adb = MagicMock()
    adb.shell = AsyncMock(return_value=output)
    assert (await open_url(adb, "R5C", WIKI, display_id="0", package="com.android.chrome")).code == "not_accepted"


async def test_a_failing_shell_is_a_refusal_and_never_an_exception():
    adb = MagicMock()
    adb.shell = AsyncMock(side_effect=TimeoutError())
    assert (await open_url(adb, "R5C", WIKI, display_id="0", package=None)).ok is False


def _session(display="219", handoff=False, closing=False):
    return SimpleNamespace(closing=closing, state=SimpleNamespace(display_id=display, handoff_to_phone=handoff))


async def test_a_window_receives_on_its_own_display_or_the_phones_while_its_app_is_there():
    assert await wait_for_display(lambda: _session("219")) == "219"
    assert await wait_for_display(lambda: _session("219", handoff=True)) == "0"


async def test_a_window_still_opening_is_waited_for_and_one_that_never_comes_gives_up():
    sessions = iter([None, _session(None), _session("")])
    last = _session("41")
    calls = []

    def getter():
        calls.append(1)
        return next(sessions, last)

    assert await wait_for_display(getter, timeout_s=2.0, poll_s=0.01) == "41"
    assert len(calls) >= 4
    assert await wait_for_display(lambda: None, timeout_s=0.05, poll_s=0.01) is None
    assert await wait_for_display(lambda: _session("5", closing=True), timeout_s=0.05, poll_s=0.01) is None


# ------------------------------------------------------------------ the API


@pytest.fixture
def client():
    return TestClient(create_app())       # no `with`: the lifespan is not started


def _bind(client, *, session=None, daemon=None, shell="Starting: Intent {}"):
    ctx = client.app.state.ctx
    ctx.serial = "R5C"
    ctx.adb.shell = AsyncMock(return_value=shell)
    ctx.window_manager.get_session = MagicMock(return_value=session)
    ctx.window_manager.get_session_by_package = MagicMock(return_value=session)
    ctx.page_links = PageLinkReader(lambda: daemon)
    return ctx


def _window(package="com.brave.browser", display="219", handoff=False):
    return SimpleNamespace(closing=False, state=SimpleNamespace(package=package, display_id=display, handoff_to_phone=handoff))


def test_the_page_of_a_window_is_offered_with_its_site(client):
    daemon = _daemon(YOUTUBE_REPLY)
    _bind(client, session=_window("com.google.android.youtube"), daemon=daemon)
    body = client.get("/api/windows/w1/page-link").json()
    assert body["available"] is True and body["host"] == "youtube.com" and body["video"] is True
    assert body["url"].endswith("&t=399s") and body["position_ms"] == 399_700
    daemon.find_task.assert_awaited_once_with("com.google.android.youtube", "219")


def test_a_window_whose_app_is_on_the_phone_is_asked_on_the_phones_display(client):
    daemon = _daemon()
    _bind(client, session=_window(handoff=True), daemon=daemon)
    assert client.get("/api/windows/w1/page-link").json()["available"] is True
    daemon.find_task.assert_awaited_once_with("com.brave.browser", "0")


def test_no_page_is_an_answer_not_an_error(client):
    _bind(client, session=_window("com.reddit.frontpage"), daemon=_daemon(NO_PAGE_REPLY))
    assert client.get("/api/windows/w1/page-link").json() == {
        "window_id": "w1", "package": None, "available": False, "url": None, "host": None, "position_ms": None, "video": False,
        "reason": "no_page"}


def test_the_page_of_an_app_is_asked_wherever_the_app_is(client):
    daemon = _daemon(YOUTUBE_REPLY)
    _bind(client, daemon=daemon)
    body = client.get("/api/links/page", params={"package": "com.google.android.youtube"}).json()
    assert body["available"] is True and body["package"] == "com.google.android.youtube" and body["host"] == "youtube.com"
    daemon.find_task.assert_awaited_once_with("com.google.android.youtube", None)       # no display named: the app's task, wherever it is
    assert client.get("/api/links/page").status_code == 422


def test_the_player_of_an_app_can_be_paused_by_package(client):
    daemon = _daemon()
    daemon.refresh_media = AsyncMock(return_value={"sessions": [{"package": "com.google.android.youtube", "state": "PLAYING"}]})
    _bind(client, daemon=daemon)
    assert client.post("/api/links/pause-phone", json={"package": "com.google.android.youtube"}).json() == {"paused": True}
    assert client.post("/api/links/pause-phone", json={}).status_code == 422


def test_an_unknown_window_is_404(client):
    _bind(client, session=None, daemon=_daemon())
    assert client.get("/api/windows/nope/page-link").status_code == 404
    assert client.post("/api/links/pause-phone", json={"window_id": "nope"}).status_code == 404


def test_the_phone_player_of_a_window_can_be_paused(client):
    daemon = _daemon()
    daemon.refresh_media = AsyncMock(return_value={"sessions": [{"package": "com.google.android.youtube", "state": "PLAYING"}]})
    _bind(client, session=_window("com.google.android.youtube"), daemon=daemon)
    assert client.post("/api/links/pause-phone", json={"window_id": "w1"}).json() == {"paused": True}


def test_the_app_for_a_link_is_named(client):
    ctx = _bind(client, daemon=_daemon())
    ctx.adb.shell = AsyncMock(return_value=QUERY_YOUTUBE)
    reply = client.post("/api/links/viewer", json={"url": "https://www.youtube.com/watch?v=1"})
    assert reply.json() == {"package": "com.google.android.youtube"}


def test_a_link_nothing_can_open_says_so(client):
    ctx = _bind(client, daemon=_daemon())
    ctx.adb.shell = AsyncMock(return_value=CHOOSER_ONLY)
    reply = client.post("/api/links/viewer", json={"url": WIKI})
    assert reply.status_code == 409 and reply.json()["code"] == "no_viewer"


@pytest.mark.parametrize("path", ["/api/links/viewer", "/api/links/open-on-phone"])
def test_only_https_goes_to_the_phone(client, path):
    ctx = _bind(client, daemon=_daemon())
    for url in ["http://example.com/", "javascript:alert(1)", "file:///sdcard/a", "https://u:p@example.com/"]:
        reply = client.post(path, json={"url": url, "package": "com.android.chrome"})
        assert reply.status_code == 422 and reply.json()["code"] == "bad_url", url
    ctx.adb.shell.assert_not_awaited()


def test_a_link_opens_in_the_window_of_the_app(client):
    ctx = _bind(client, session=_window("com.android.chrome", display="219"), daemon=_daemon())
    reply = client.post("/api/links/open-on-phone", json={"url": WIKI, "target": "window", "package": "com.android.chrome"})
    assert reply.json() == {"ok": True, "host": "en.wikipedia.org", "target": "window", "package": "com.android.chrome"}
    assert ctx.adb.shell.await_args.args[0].startswith("am start --display 219 -a android.intent.action.VIEW")
    assert ctx.adb.shell.await_args.args[0].endswith("-p com.android.chrome")


def test_a_link_to_a_window_needs_the_app(client):
    _bind(client, session=_window(), daemon=_daemon())
    assert client.post("/api/links/open-on-phone", json={"url": WIKI, "target": "window"}).status_code == 422


def test_a_window_that_never_comes_is_a_conflict(client, monkeypatch):
    monkeypatch.setattr(page_links, "WINDOW_WAIT_S", 0.05)
    monkeypatch.setattr(page_links, "WINDOW_POLL_S", 0.01)
    _bind(client, session=None, daemon=_daemon())
    reply = client.post("/api/links/open-on-phone", json={"url": WIKI, "target": "window", "package": "com.android.chrome"})
    assert reply.status_code == 409 and reply.json()["code"] == "window_not_ready"


def test_a_link_on_the_phones_own_screen_names_the_app_android_would_pick(client):
    ctx = _bind(client, daemon=_daemon())
    outputs = iter([QUERY_YOUTUBE, "Starting: Intent {}"])
    ctx.adb.shell = AsyncMock(side_effect=lambda *a, **k: next(outputs))
    reply = client.post("/api/links/open-on-phone", json={"url": "https://www.youtube.com/watch?v=1", "target": "phone"})
    assert reply.json()["package"] == "com.google.android.youtube"
    assert ctx.adb.shell.await_args.args[0].startswith("am start --display 0 ")


def test_a_phone_that_refuses_the_link_is_a_502(client):
    _bind(client, session=_window("com.android.chrome"), daemon=_daemon(), shell="Error: Activity not started, unable to resolve Intent")
    reply = client.post("/api/links/open-on-phone", json={"url": WIKI, "target": "window", "package": "com.android.chrome"})
    assert reply.status_code == 502 and reply.json()["code"] == "link_not_accepted"


def test_no_phone_is_said_plainly(client):
    ctx = _bind(client, daemon=_daemon())
    ctx.serial = None
    assert client.post("/api/links/open-on-phone", json={"url": WIKI, "target": "phone"}).status_code in (409, 503)


# ------------------------------------------------------------------ the link on the PC clipboard


def test_the_link_on_the_pc_clipboard_is_read_on_request_and_cleaned(client):
    ctx = _bind(client, daemon=_daemon())
    ctx.clipboard.pc_line = AsyncMock(return_value="https://www.youtube.com/watch?v=jNQXAC9IVRw")
    assert client.post("/api/clipboard/link").json() == {"url": "https://www.youtube.com/watch?v=jNQXAC9IVRw", "host": "youtube.com"}


@pytest.mark.parametrize("line", ["http://example.com/", "javascript:alert(1)", "https://u:p@example.com/", "just words"])
def test_a_clipboard_line_that_is_not_a_safe_link_is_refused(client, line):
    ctx = _bind(client, daemon=_daemon())
    ctx.clipboard.pc_line = AsyncMock(return_value=line)
    reply = client.post("/api/clipboard/link")
    assert reply.status_code == 409 and reply.json()["code"] == "clipboard_no_link"


def test_an_empty_or_private_clipboard_is_said_so(client):
    from app.clipboard.sync import ClipboardError

    ctx = _bind(client, daemon=_daemon())
    ctx.clipboard.pc_line = AsyncMock(side_effect=ClipboardError("pc_empty"))
    assert client.post("/api/clipboard/link").json()["code"] == "clipboard_pc_empty"
    ctx.clipboard.pc_line = AsyncMock(side_effect=ClipboardError("no_link"))
    assert client.post("/api/clipboard/link").json()["code"] == "clipboard_no_link"


def test_the_link_on_the_phone_clipboard_is_read_on_request_for_open_on_pc(client):
    from app.clipboard.sync import ClipboardError

    ctx = _bind(client, daemon=_daemon())
    ctx.clipboard.phone_line = AsyncMock(return_value="www.reddit.com/r/foss")
    assert client.post("/api/clipboard/phone-link").json() == {"url": "https://www.reddit.com/r/foss", "host": "reddit.com"}
    ctx.clipboard.phone_line = AsyncMock(return_value="http://example.com/")
    assert client.post("/api/clipboard/phone-link").json()["code"] == "clipboard_no_link"
    ctx.clipboard.phone_line = AsyncMock(side_effect=ClipboardError("phone_empty"))
    assert client.post("/api/clipboard/phone-link").json()["code"] == "clipboard_phone_empty"


# ------------------------------------------------------------------ a browser that names no page to the assistant: its own tab list


async def test_a_browser_that_names_no_page_is_asked_for_the_tab_in_front():
    daemon = _daemon(NO_PAGE_REPLY)
    asked = []

    async def tabs(package):
        asked.append(package)
        return "https://www.reddit.com/r/android/comments/abc/some_post/"

    lookup = await PageLinkReader(lambda: daemon, devtools_url=tabs).read("com.android.chrome", "239")
    assert asked == ["com.android.chrome"]
    assert lookup.link.url == "https://www.reddit.com/r/android/comments/abc/some_post/"
    assert (lookup.link.host, lookup.link.video, lookup.link.position_ms, lookup.link.source) == ("reddit.com", False, None, "devtools")


@pytest.mark.parametrize("answer, reason", [
    (None, "no_page"),                          # not a browser, or no tab answered
    ("", "no_page"),
    ("http://example.com/", "not_https"),       # the tab is open, but not on a page that may be passed on
])
async def test_what_the_tab_list_cannot_give_is_no_link(answer, reason):
    async def tabs(_package):
        return answer

    assert (await PageLinkReader(lambda: _daemon(NO_PAGE_REPLY), devtools_url=tabs).read("com.android.chrome", "239")).reason == reason


async def test_a_failing_or_slow_browser_is_no_page_and_never_an_error(monkeypatch):
    async def broken(_package):
        raise OSError("socket closed")

    assert (await PageLinkReader(lambda: _daemon(NO_PAGE_REPLY), devtools_url=broken).read("com.android.chrome", "239")).reason == "no_page"
    monkeypatch.setattr(page_links, "DEVTOOLS_TIMEOUT_S", 0.05)

    async def frozen(_package):
        await asyncio.sleep(5)

    assert (await PageLinkReader(lambda: _daemon(NO_PAGE_REPLY), devtools_url=frozen).read("com.android.chrome", "239")).reason == "no_page"


async def test_the_tab_list_is_not_asked_when_the_assistant_already_answered_or_there_is_no_task():
    asked = []

    async def tabs(package):
        asked.append(package)
        return "https://example.com/"

    assert (await PageLinkReader(lambda: _daemon(BRAVE_REPLY), devtools_url=tabs).read("com.brave.browser", "239")).link.source == "assist"
    assert (await PageLinkReader(lambda: _daemon(task=None), devtools_url=tabs).read("com.android.chrome", "239")).reason == "no_task"
    assert (await PageLinkReader(lambda: None, devtools_url=tabs).read("com.android.chrome", "239")).reason == "no_daemon"
    assert asked == []


async def test_only_a_browser_with_its_own_devtools_socket_gives_a_tab(monkeypatch):
    profiles = {
        "com.android.chrome": SimpleNamespace(is_browser_cdp=True, cdp_socket="chrome_devtools_remote_28333"),
        "com.reddit.frontpage": SimpleNamespace(is_browser_cdp=False, cdp_socket=None),
    }
    seen = []

    async def inspect(_adb, _serial, package):
        return profiles[package]

    async def active(_adb, _serial, socket_name):
        seen.append(socket_name)
        return "https://batmanga.org/"

    monkeypatch.setattr(page_links, "inspect_app_runtime", inspect)
    monkeypatch.setattr(page_links, "active_page_url", active)
    assert await page_links.devtools_page_url(object(), "R5C", "com.android.chrome") == "https://batmanga.org/"
    assert seen == ["chrome_devtools_remote_28333"]
    assert await page_links.devtools_page_url(object(), "R5C", "com.reddit.frontpage") is None
    assert await page_links.devtools_page_url(object(), None, "com.android.chrome") is None            # no phone
    assert await page_links.devtools_page_url(object(), "R5C", "com.opendex.files") is None            # OpenDeX's own window: nothing to ask
    assert seen == ["chrome_devtools_remote_28333"]


async def test_the_tab_in_front_is_read_without_touching_the_page(monkeypatch):
    import contextlib

    from app.windows.cdp_refresh import tab_ops

    events = []

    @contextlib.asynccontextmanager
    async def session(_adb, _serial, socket_name, *, timeout_s):
        events.append(("open", socket_name))
        yield 58510
        events.append(("closed",))

    async def pages(port):
        return [{"url": "https://a.example/", "webSocketDebuggerUrl": "ws://x/1"}, {"url": "https://b.example/", "webSocketDebuggerUrl": "ws://x/2"}]

    async def in_front(port, valid, timeout_s):
        return valid[1]

    monkeypatch.setattr(tab_ops, "open_cdp_session", session)
    monkeypatch.setattr(tab_ops, "_web_pages", pages)
    monkeypatch.setattr(tab_ops, "_find_active_page_target", in_front)
    assert await tab_ops.active_page_url(object(), "R5C", "chrome_devtools_remote_1") == "https://b.example/"
    assert events == [("open", "chrome_devtools_remote_1"), ("closed",)]          # the forward is always given back

    async def none(port):
        return []

    monkeypatch.setattr(tab_ops, "_web_pages", none)
    assert await tab_ops.active_page_url(object(), "R5C", "chrome_devtools_remote_1") is None

    async def broken(port):
        raise TimeoutError()

    monkeypatch.setattr(tab_ops, "_web_pages", broken)
    assert await tab_ops.active_page_url(object(), "R5C", "chrome_devtools_remote_1") is None
