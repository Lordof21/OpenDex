"""Chrome handoff / reclaim: does the tab in front need a reload at all, and does its scroll survive one?

Measured on a phone (2026-10-21, Chrome 155): claude.ai scrolls an INNER container (window.scrollY is 0), so a plain reload sent it from 30% to
the bottom; the same address fetched under a mobile and a desktop user agent came back as the same page (a responsive site needs no reload);
YouTube (m. / www) is a real variant and keeps its video second and play state across the reload. These tests pin the decision and the
page-side scripts the cdp_refresh builds.
"""
from __future__ import annotations

import time
import asyncio
import json
import shutil
import subprocess
from unittest.mock import MagicMock, patch

import pytest

from app.windows import cdp_refresh as cr
from app.windows.cdp_refresh import capture_browser_scroll_state, soft_reload_active_tab, start_browser_auto_attach_watcher, stop_browser_auto_attach_watcher
from app.windows.cdp_refresh.scripts import _build_nudge_script, _probe_js, _restore_script, _tab_state_js
from app.windows.cdp_refresh.client import _find_active_page_target
from app.windows.cdp_refresh.variants import _probe_verdict, _variants_differ
from app.windows.cdp_refresh.identity import _retime_url

from test_cdp_layout_integration import FakeCdpAdb, FakeWebSocket, document_ready

NATIVE = 513 / 160
KEY = "reload-decision-pkg"


# --------------------------------------------------------------------------------------------------------------- fingerprints


def _fp(**over):
    base = {
        "s": 200, "h": "a.example", "u": "/watch", "v": "User-Agent", "n": 50_000,
        "vp": '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "tags": {"div": 300, "a": 120, "script": 10, "p": 40, "span": 90},
        "words": {"video": 30, "home": 12, "search": 9, "subscribe": 7, "channel": 6},
    }
    base.update(over)
    return base


def test_the_same_page_under_both_identities_is_not_a_variant():
    # claude.ai: one extra injected <script> and 1% more bytes, Vary: User-Agent — still the same page
    other = _fp(tags={"div": 300, "a": 120, "script": 11, "p": 40, "span": 90}, n=50_500)
    differs, why = _variants_differ(_fp(), other)
    assert differs is False and "yapı farkı" in why


@pytest.mark.parametrize("name, other", [
    ("a different structure", _fp(tags={"div": 90, "a": 20, "script": 4, "p": 10, "span": 15}, n=21_000)),
    ("a redirect to the other host", _fp(h="m.a.example")),
    ("a redirect to another path", _fp(u="/m/watch")),
    ("another viewport tag", _fp(vp='<meta name="viewport" content="width=1024">')),
    ("the same tags and other text", _fp(words={"mobile": 30, "menu": 12, "open": 9, "app": 7, "install": 6})),
])
def test_what_really_differs_between_identities_is_a_variant(name, other):
    differs, _ = _variants_differ(_fp(), other)
    assert differs is True, name


def test_the_list_of_loaded_scripts_and_styles_tells_two_variants_apart():
    """Measured on trendyol / hepsiburada / twitch / wikipedia: the two variants of a site load different bundles (noise there: 0%)."""
    bundles = ["/a.js", "/b.js", "/c.js", "/d.css", "/e.css"]
    assert _variants_differ(_fp(res=bundles), _fp(res=bundles))[0] is False
    differs, why = _variants_differ(_fp(res=bundles), _fp(res=["/m-a.js", "/m-b.js", "/c.js", "/m.css", "/e.css"]))
    assert differs is True and "kaynak farkı" in why
    # fewer than three addresses say nothing (a bare page): the other measurements decide
    assert _variants_differ(_fp(res=["/a.js"]), _fp(res=["/b.js"]))[0] is False
    assert _variants_differ(_fp(), _fp(res=bundles))[0] is False                       # absent on one side: not compared


@pytest.mark.parametrize("a, b", [
    (None, _fp()), (_fp(), None), (_fp(s=403), _fp()), (_fp(), _fp(s=500)), (_fp(tags={}), _fp(tags={})),
])
def test_a_measurement_that_cannot_be_trusted_says_cannot_tell(a, b):
    assert _variants_differ(a, b)[0] is None


def test_the_verdict_reloads_unless_the_page_is_proven_the_same_and_fits():
    same = {"fp": _fp(), "lay": {"iw": 380, "sw": 380}}
    assert _probe_verdict(_fp(), same, check_layout=True) == (False, _variants_differ(_fp(), _fp())[1])
    assert _probe_verdict(_fp(), {**same, "lay": {"iw": 380, "sw": 900}}, check_layout=True)[0] is True       # does not fit the phone
    assert _probe_verdict(_fp(), {**same, "lay": {"iw": 380, "sw": 900}}, check_layout=False)[0] is False     # a window does not check
    assert _probe_verdict(_fp(), {"err": "identity-not-applied"}, check_layout=True)[0] is True
    assert _probe_verdict(_fp(), None, check_layout=True)[0] is True
    assert _probe_verdict(None, same, check_layout=True)[0] is True


# --------------------------------------------------------------------------------------------------------------- page-side scripts


def _node():
    return shutil.which("node")


def _capture_expression(**kw) -> str:
    """The script capture_browser_scroll_state sends (it is put together inside the function), as a tab receives it."""
    tabs_json = json.dumps([{"id": "t", "title": "T", "type": "page", "url": "https://a.example/",
                             "webSocketDebuggerUrl": "ws://127.0.0.1:9222/devtools/page/t"}])
    ws = FakeWebSocket("t", is_visible=True, custom_eval_response=json.dumps({"scrollY": 0}))
    with patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: tabs_json.encode())), patch("websockets.connect", return_value=ws):
        asyncio.run(capture_browser_scroll_state(FakeCdpAdb(), "SER", "chrome_devtools_remote", **kw))
    return [m["params"]["expression"] for m in ws.sent_messages if m.get("method") == "Runtime.evaluate"][-1]


@pytest.mark.skipif(_node() is None, reason="node is needed to compile the generated page scripts")
def test_every_generated_page_script_compiles():
    """The scripts are built in Python strings (f-strings, escaped braces) and only run on the phone: a typo fails silently there."""
    scripts = {
        "state": _tab_state_js(True, with_fp=True),
        "state_waiting": _tab_state_js(False, wait_ms=350, with_fp=True),
        "probe_phone": _probe_js(True),
        "probe_window": _probe_js(False),
        "nudge": _build_nudge_script({"isTop": False, "scrollX": 0, "scrollY": 5, "ratio": 0.3, "anchorPath": "div#a > p",
                                      "containers": [{"p": "main > div:nth-of-type(2)", "r": 0.3}]}),
        "nudge_empty": _build_nudge_script(None),
        "restore": _restore_script({"t": 12.5, "playing": True, "y": 3, "url": "https://a.example/watch?v=1", "c": [{"p": None, "r": 0.3}]}),
        "restore_held": _restore_script({"t": None, "y": 3, "url": "https://a.example/", "c": [], "sr": "auto"}),
        "hold": cr.scripts._HOLD_SCROLL_RESTORATION_JS,
        "probe_layout_only": _probe_js(True, fetch=False),
        "state_known_same": _tab_state_js(True, with_fp=True, fetch=False),
        "capture": _capture_expression(baseline_for=True),
    }
    check = "const vm=require('vm');const s=JSON.parse(require('fs').readFileSync(0,'utf8'));for(const v of Object.values(s)){new vm.Script(v);}"
    done = subprocess.run([_node(), "-e", check], input=json.dumps(scripts), capture_output=True, text=True, timeout=30)
    assert done.returncode == 0, done.stderr


def test_the_nudge_leaves_a_freshly_loaded_page_alone_and_relocks_containers_on_an_old_one():
    script = _build_nudge_script({"isTop": False, "scrollX": 0, "scrollY": 0, "containers": [{"p": "main", "r": 0.3}]})
    assert "const fresh = performance.now() < 8000;" in script
    assert "if (fresh) {" in script and "freshCalls" not in script
    assert 'const savedContainers = [{"p": "main", "r": 0.3}];' in script
    assert "odxApplyOnce({ c: savedContainers })" in script
    assert "const savedContainers = [];" in _build_nudge_script(None)


def test_the_restore_after_a_reload_has_one_writer_and_does_not_wait_for_a_video_that_never_comes():
    script = _restore_script({"t": None, "playing": None, "y": 0, "url": "https://a.example/chat/1", "c": [{"p": "main", "r": 0.3}]})
    assert "odxRestoreAll(saved)" in script and "Promise.all([video(),scroll()])" in script
    assert "if(!v&&i>=12&&saved.t==null)return;" in script                      # no video after ~3 s AND none before: stop looking
    # a page that HAD a video keeps waiting for it (a slow YouTube on a busy phone brings its player up late)
    assert "if(!v&&i>=12)return;" not in script
    assert '"c": [{"p": "main", "r": 0.3}]' in script
    assert "if(saved.y)window.scrollTo(0,saved.y);" not in script               # the container-aware restore owns the window scroll too


@pytest.mark.asyncio
async def test_the_scroll_capture_reads_inner_containers_too():
    fake_adb = FakeCdpAdb()
    tabs_json = json.dumps([{"id": "t", "title": "Chat", "type": "page", "url": "https://claude.ai/chat/1",
                             "webSocketDebuggerUrl": "ws://127.0.0.1:9222/devtools/page/t"}])
    ws = FakeWebSocket("t", is_visible=True, custom_eval_response=json.dumps({"scrollY": 0, "isTop": True, "containers": [{"r": 0.3}]}))
    with patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: tabs_json.encode())), patch("websockets.connect", return_value=ws):
        state = await capture_browser_scroll_state(fake_adb, "SER", "chrome_devtools_remote")
    assert state["containers"] == [{"r": 0.3}]
    sent = [m["params"]["expression"] for m in ws.sent_messages if m.get("method") == "Runtime.evaluate"][-1]
    assert "containers: odxCapture()" in sent and "const odxScrollers" in sent


# --------------------------------------------------------------------------------------------------------------- front tab


class _BlinkingWebSocket(FakeWebSocket):
    """Reports hidden for its first `hidden_for` answers, then visible (the browser lags a moment behind an app's task move)."""

    def __init__(self, tab_id, hidden_for):
        super().__init__(tab_id, is_visible=False)
        self.hidden_for = hidden_for
        self.asked = 0

    async def recv(self):
        if self.sent_messages and "document.visibilityState" in self.sent_messages[-1].get("params", {}).get("expression", ""):
            self.asked += 1
            self.is_visible = self.asked > self.hidden_for
        return await super().recv()


def _pages(count):
    return [{"id": f"tab_{i}", "title": f"T{i}", "type": "page", "url": f"https://s{i}.example/",
             "webSocketDebuggerUrl": f"ws://127.0.0.1:9222/devtools/page/tab_{i}"} for i in range(count)]


@pytest.mark.asyncio
async def test_a_tab_that_turns_visible_a_moment_late_is_still_found_as_the_one_in_front():
    sockets = {"tab_0": FakeWebSocket("tab_0", is_visible=False), "tab_1": _BlinkingWebSocket("tab_1", hidden_for=1)}
    with patch("websockets.connect", side_effect=lambda url, *a, **kw: sockets[url.rsplit("/", 1)[-1]]):
        found = await _find_active_page_target(9222, _pages(2), timeout_s=0.8)
    assert found["id"] == "tab_1"                                              # not the first-in-list fallback


# --------------------------------------------------------------------------------------------------------------- soft reload


class _ReloadingWebSocket:
    """A tab that answers the scroll capture and, after Page.reload, announces its new document being ready."""

    def __init__(self, capture):
        self.capture = capture
        self.sent_messages: list[dict] = []
        self.queue: asyncio.Queue = asyncio.Queue()

    async def send(self, data):
        msg = json.loads(data)
        self.sent_messages.append(msg)
        expression = msg.get("params", {}).get("expression", "")
        if msg["method"] == "Runtime.evaluate" and "JSON.stringify({ y:" in expression:
            self.queue.put_nowait({"id": msg["id"], "result": {"result": {"value": json.dumps(self.capture)}}})
        else:
            self.queue.put_nowait({"id": msg["id"], "result": {}})
        if msg["method"] == "Page.reload":
            for event in document_ready():
                self.queue.put_nowait(event)

    async def recv(self):
        return json.dumps(await self.queue.get())

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


@pytest.mark.asyncio
async def test_the_users_reload_button_puts_the_scroll_back_where_it_was():
    capture = {"y": 0, "url": "https://claude.ai/chat/1", "c": [{"p": "main > div", "r": 0.3, "t": 8000, "h": 27000, "c": 685}]}
    tabs = json.dumps([{"id": "fg", "title": "Claude", "type": "page", "url": "https://claude.ai/chat/1",
                        "webSocketDebuggerUrl": "ws://127.0.0.1:9222/devtools/page/fg"}])
    ws = _ReloadingWebSocket(capture)
    with patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: tabs.encode())), patch("websockets.connect", return_value=ws):
        reloaded = await soft_reload_active_tab(FakeCdpAdb(), "SER", "chrome_devtools_remote")
    assert reloaded == {"title": "Claude", "url": "https://claude.ai/chat/1"}
    methods = [m.get("method") for m in ws.sent_messages]
    assert methods.index("Page.enable") < methods.index("Page.reload")
    restore = [m for m in ws.sent_messages if m.get("method") == "Runtime.evaluate" and "odxRestoreAll(saved)" in m["params"].get("expression", "")]
    assert len(restore) == 1 and '"r": 0.3' in restore[0]["params"]["expression"]


# --------------------------------------------------------------------------------------------------------------- the watcher's decision


class _ReactiveBrowser:
    """A browser that answers like the real one: tabs, their state questions (the first, and the second that waits for visibility) and the
    measurement. `probe=None`: the measurement never answers."""

    def __init__(self, tabs, probe=None, dpr_factor=None):
        self.tabs = tabs                  # targetId -> {"session", "url", "state", "state2"?}
        self.probe = probe
        self.dpr_factor = dpr_factor      # what Chrome multiplies a device-scale override by (None: the page does not answer the dpr question)
        self.last_scale: dict[str, float] = {}
        self.sent: list[dict] = []
        self.queue: asyncio.Queue = asyncio.Queue()

    def _answer(self, message_id, value=None):
        result = {} if value is None else {"result": {"value": json.dumps(value)}}
        self.queue.put_nowait({"id": message_id, "result": result})

    def _answer_number(self, message_id, number):
        self.queue.put_nowait({"id": message_id, "result": {"result": {"value": number}}})

    async def send(self, data):
        msg = json.loads(data)
        self.sent.append(msg)
        mid, method, sid, params = msg.get("id"), msg.get("method"), msg.get("sessionId"), msg.get("params", {})
        if method == "Emulation.setDeviceMetricsOverride" and sid:
            self.last_scale[sid] = params["deviceScaleFactor"]
        if method == "Target.getTargets":
            self.queue.put_nowait({"id": mid, "result": {"targetInfos": [
                {"targetId": t, "type": "page", "url": tab["url"]} for t, tab in self.tabs.items()]}})
        elif method == "Target.attachToTarget":
            tab = self.tabs[params["targetId"]]
            self.queue.put_nowait({"id": mid, "result": {}})
            self.queue.put_nowait({"method": "Target.attachedToTarget", "params": {
                "sessionId": tab["session"], "waitingForDebugger": False,
                "targetInfo": {"targetId": params["targetId"], "type": "page", "url": tab["url"]}}})
        elif method == "Runtime.evaluate" and sid:
            expression = params.get("expression", "")
            tab = next(t for t in self.tabs.values() if t["session"] == sid)
            if "ok:ok()" in expression:                                         # the fit check (_FIT_JS): its layout against its screen
                self._answer(mid, tab.get("fit", {"iw": 380, "sw": 380, "ok": True}))
            elif "window.devicePixelRatio" in expression:
                if self.dpr_factor is not None:
                    self._answer_number(mid, self.last_scale.get(sid, 1.0) * self.dpr_factor)
            elif "identity-not-applied" in expression and "const [fp, base]" not in expression:     # the layout only (a known site)
                if self.probe is not None:
                    self._answer(mid, {"lay": self.probe.get("lay", {"iw": 380, "sw": 380})})
            elif "identity-not-applied" in expression:
                if self.probe is not None:
                    self._answer(mid, self.probe)
            elif expression == cr.scripts._HOLD_SCROLL_RESTORATION_JS:                  # the page's own setting, as it is held off
                self.queue.put_nowait({"id": mid, "result": {"result": {"value": "auto"}}})
            elif "const vis = " in expression:
                state = tab.get("state2") if f"setTimeout(r, {cr.common._FRONT_WAIT_MS})" in expression else tab["state"]
                if state is not None:
                    self._answer(mid, state)
            elif expression == cr.scripts._STALE_WIDTH_PROBE_JS:                        # "are you still sized for the old width?": one answer per look
                looks = tab.get("stale")
                if looks:
                    self._answer(mid, looks.pop(0) if len(looks) > 1 else looks[0])
            elif expression == "document.visibilityState":                      # "are you the tab in front?" (after a resize)
                if tab.get("front") is not None:
                    self.queue.put_nowait({"id": mid, "result": {"result": {"value": tab["front"]}}})
        else:
            self.queue.put_nowait({"id": mid, "result": {}})

    async def recv(self):
        item = await self.queue.get()
        if isinstance(item, Exception):                      # the link dropped under it
            raise item
        return json.dumps(item)

    async def close(self):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    def methods(self, session):
        return [m["method"] for m in self.sent if m.get("sessionId") == session]

    def evaluates(self, session, needle):
        return [m for m in self.sent if m.get("sessionId") == session and m.get("method") == "Runtime.evaluate"
                and needle in m["params"].get("expression", "")]


_VERSION = json.dumps({
    "Browser": "Chrome/155.0.8059.39",
    "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Mobile Safari/537.36",
    "webSocketDebuggerUrl": "ws://127.0.0.1:9222/devtools/browser",
})
_STATE = {"mobile": False, "visible": True, "t": None, "playing": None, "y": 0, "url": "https://a.example/watch", "host": "a.example",
          "c": [{"p": "main", "r": 0.3, "t": 800, "h": 3000, "c": 700}], "fp": _fp()}
_SAME = {"lay": {"iw": 380, "sw": 380}, "fp": _fp()}


async def _watch(browser, *, settle_s=2.0, mode="mobile", phone_dpr=NATIVE, window_dpr=None, place="phone", resume=None):
    with patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: _VERSION.encode())), patch("websockets.connect", return_value=browser):
        watcher = start_browser_auto_attach_watcher(
            FakeCdpAdb(), "SERIAL_123", "chrome_devtools_remote", KEY, phone_dpr if mode == "mobile" and place == "phone" else window_dpr, mode, place,
            resume,
        )
        assert await watcher.wait_ready()
        settled = await watcher.wait_settled(settle_s)
        await asyncio.sleep(0.05)
    return watcher, settled


def _ready(browser, session="S_A"):
    """The tab's reload has brought its new document and it is ready (frameNavigated, then DOMContentLoaded)."""
    for event in document_ready(session):
        browser.queue.put_nowait(event)


async def _stop():
    """Stops the watcher and lets its clean-up finish before the test's event loop goes away."""
    stop_browser_auto_attach_watcher(KEY)
    await asyncio.sleep(0.3)


def _tab(state=None, **kw):
    return {"session": "S_A", "url": "https://a.example/watch", "state": {**_STATE, **(state or {})}, **kw}


@pytest.mark.asyncio
async def test_a_page_that_is_the_same_under_both_identities_is_not_reloaded():
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe=_SAME)
    try:
        _, settled = await _watch(browser)
        methods = browser.methods("S_A")
        assert settled is True
        assert "Page.reload" not in methods and "Page.navigate" not in methods
        assert len(browser.evaluates("S_A", "identity-not-applied")) == 1       # it was measured, once
        by_method = {m["method"]: m["params"] for m in browser.sent if m.get("sessionId") == "S_A"}
        assert by_method["Emulation.setDeviceMetricsOverride"]["mobile"] is True      # identity and scale are set all the same
        assert "Emulation.setUserAgentOverride" in methods
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_page_that_differs_under_the_new_identity_is_reloaded_and_its_scroll_sent_back():
    different = {"lay": {"iw": 380, "sw": 380}, "fp": _fp(tags={"div": 90, "a": 20, "script": 4, "p": 10, "span": 15}, n=21_000)}
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe=different)
    try:
        await _watch(browser, settle_s=0.3)
        assert "Page.reload" in browser.methods("S_A")
        # once it has loaded, the container position goes back (the state the tab reported before the reload)
        _ready(browser)
        await asyncio.sleep(0.1)
        restore = browser.evaluates("S_A", "odxRestoreAll(saved)")
        assert len(restore) == 1 and '"r": 0.3' in restore[0]["params"]["expression"]
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_page_that_does_not_fit_the_phone_is_reloaded_even_if_it_is_the_same_page():
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe={"lay": {"iw": 380, "sw": 980}, "fp": _fp()})
    try:
        await _watch(browser, settle_s=0.3)
        assert "Page.reload" in browser.methods("S_A")
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_measurement_that_never_answers_ends_in_a_reload(monkeypatch):
    monkeypatch.setattr(cr.session_decisions, "_PROBE_TIMEOUT_S", 0.15)
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe=None)
    try:
        await _watch(browser, settle_s=0.05)
        assert "Page.reload" not in browser.methods("S_A")                      # still waiting
        await asyncio.sleep(0.3)
        assert "Page.reload" in browser.methods("S_A")
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_tab_without_a_baseline_is_reloaded_at_once_like_before():
    browser = _ReactiveBrowser({"TAB_A": _tab({"fp": None})}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3)
        assert "Page.reload" in browser.methods("S_A")
        assert browser.evaluates("S_A", "identity-not-applied") == []
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_with_the_measurement_switched_off_every_wrong_site_tab_is_reloaded(monkeypatch):
    for module in (cr.session_base, cr.session_decisions, cr.tab_ops):
        monkeypatch.setattr(module, "_SKIP_REDUNDANT_RELOAD", False)
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3)
        assert "Page.reload" in browser.methods("S_A")
        assert browser.evaluates("S_A", "identity-not-applied") == []
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_certain_reason_reloads_without_asking_the_page():
    """The mobile host in a window, or the desktop flag in the address (YouTube app=desktop): no measurement is needed or trusted."""
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True, "host": "m.a.example", "url": "https://m.a.example/watch"})}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="desktop")
        assert "Page.reload" in browser.methods("S_A") and browser.evaluates("S_A", "identity-not-applied") == []
    finally:
        await _stop()

    flagged = "https://www.youtube.com/watch?app=desktop&v=1"
    browser = _ReactiveBrowser({"TAB_A": _tab({"url": flagged, "host": "www.youtube.com"})}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3)
        nav = [m for m in browser.sent if m.get("sessionId") == "S_A" and m.get("method") == "Page.navigate"]
        assert [m["params"]["url"] for m in nav] == ["https://www.youtube.com/watch?v=1"]
        assert "Page.reload" not in browser.methods("S_A") and browser.evaluates("S_A", "identity-not-applied") == []
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_tab_that_says_hidden_is_asked_again_and_treated_as_the_front_tab_once_it_turns_visible():
    """Right after the app's task moved, the browser can still call its front tab hidden: the second question lets the page wait for its
    visibility instead of leaving the tab on the wrong site."""
    tab = _tab({"visible": False}, state2={**_STATE, "visible": True})
    browser = _ReactiveBrowser({"TAB_A": tab}, probe={"lay": {"iw": 380, "sw": 380}, "fp": _fp(h="m.a.example")})
    try:
        await _watch(browser, settle_s=0.3)
        assert len(browser.evaluates("S_A", f"setTimeout(r, {cr.common._FRONT_WAIT_MS})")) == 1
        assert "Page.reload" in browser.methods("S_A")
        metrics = [m["params"] for m in browser.sent if m.get("method") == "Emulation.setDeviceMetricsOverride"]
        assert metrics[0]["mobile"] is False and metrics[-1]["mobile"] is True       # hidden: as it was; in front: as the phone's site
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_hidden_tabs_stop_holding_the_settle_once_the_front_tab_is_known():
    hidden = {"session": "S_H", "url": "https://h.example/", "state": {**_STATE, "visible": False}}      # never answers its second question
    front = {"session": "S_F", "url": "https://f.example/", "state": {**_STATE, "mobile": True, "visible": True, "fp": None}}
    browser = _ReactiveBrowser({"TAB_H": hidden, "TAB_F": front}, probe=_SAME)
    try:
        _, settled = await _watch(browser, settle_s=1.0)
        assert settled is True
        assert "Page.reload" not in browser.methods("S_H") and "Page.reload" not in browser.methods("S_F")
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_tab_closed_while_it_reloads_does_not_keep_the_watcher_unsettled():
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe={"lay": {"iw": 380, "sw": 380}, "fp": _fp(h="m.a.example")})
    try:
        watcher, settled = await _watch(browser, settle_s=0.3)
        assert settled is False and "Page.reload" in browser.methods("S_A")     # its new document never arrives
        browser.queue.put_nowait({"method": "Target.detachedFromTarget", "params": {"sessionId": "S_A"}})
        assert await watcher.wait_settled(1.0) is True
    finally:
        await _stop()


# --------------------------------------------------------------------------------------------------------------- the video's second


@pytest.mark.parametrize("url, seconds, expected", [
    ("https://m.youtube.com/watch?v=X&t=21s&pp=1", 62.4, "https://m.youtube.com/watch?v=X&t=62s&pp=1"),
    ("https://a.example/v?start=10", 62, "https://a.example/v?start=62"),
    ("https://a.example/v?time_continue=5", 7.9, "https://a.example/v?time_continue=7"),
    ("https://a.example/v?t=1m2s", 130, "https://a.example/v?t=130s"),
    ("https://a.example/v?t=90", 12, "https://a.example/v?t=12"),
    ("https://a.example/v?v=1", 62, None),                    # no start-time parameter: nothing to rewrite
    ("https://a.example/v?v=1&t=62s", 62.9, None),           # already that second
    ("https://a.example/v?t=21s", None, None),
    ("https://a.example/v?t=21s", -3, None),
    ("https://a.example/v?t=21s", True, None),
])
def test_the_start_time_of_an_address_is_set_to_the_second_the_video_is_at(url, seconds, expected):
    assert _retime_url(url, seconds) == expected


@pytest.mark.asyncio
async def test_a_reload_starts_the_video_at_its_current_second_not_at_the_one_in_the_address():
    """Measured on YouTube: the restore put the video at 62 s, then the site applied the address' t=21s and sent it back."""
    state = {"mobile": True, "host": "m.youtube.com", "url": "https://m.youtube.com/watch?v=1&t=21s", "t": 62.4}
    browser = _ReactiveBrowser({"TAB_A": _tab(state)}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="desktop")
        nav = [m for m in browser.sent if m.get("sessionId") == "S_A" and m.get("method") == "Page.navigate"]
        assert [m["params"]["url"] for m in nav] == ["https://m.youtube.com/watch?v=1&t=62s"]
        assert "Page.reload" not in browser.methods("S_A")
    finally:
        await _stop()

    flagged = {"url": "https://www.youtube.com/watch?app=desktop&v=1&t=21s", "host": "www.youtube.com", "t": 62.4}
    browser = _ReactiveBrowser({"TAB_A": _tab(flagged)}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3)
        nav = [m for m in browser.sent if m.get("sessionId") == "S_A" and m.get("method") == "Page.navigate"]
        assert [m["params"]["url"] for m in nav] == ["https://www.youtube.com/watch?v=1&t=62s"]       # the flag is dropped AND the second set
    finally:
        await _stop()


def test_the_restore_keeps_watching_the_video_and_puts_it_back_when_the_site_sends_it_back():
    script = _restore_script({"t": 62.4, "playing": True, "y": 0, "url": "https://m.youtube.com/watch?v=1&t=21s", "c": []})
    assert "v.currentTime<saved.t-2" in script                                   # the safety net against a site's own start time
    assert "if(moved&&" not in script or "now-moved>12000" in script
    assert "if(now-moved>12000)break;" in script and "now-moved<4500" in script  # watched for 12 s, play state held for ~4 s


_NUDGE_HARNESS = r"""
const vm = require('vm');
const { script } = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const run = (now) => {
  const events = []; const timers = []; let scrolls = 0;
  const win = { dispatchEvent: (e) => events.push(e.type), scrollTo: () => { scrolls++; }, scrollX: 0, scrollY: 0, innerHeight: 600 };
  const doc = { documentElement: { style: {}, scrollHeight: 1000 }, body: { style: {} }, activeElement: null,
                querySelector: () => null, createTreeWalker: () => ({ nextNode: () => null }) };
  const ctx = { window: win, document: doc, performance: { now: () => now }, setTimeout: (f) => { timers.push(f); return 0; },
                Event: class { constructor(t) { this.type = t; } }, NodeFilter: { SHOW_ELEMENT: 1 }, getComputedStyle: () => ({ overflowY: 'visible' }),
                CSS: { escape: (s) => s } };
  vm.runInNewContext(script, ctx);
  timers.forEach((f) => f());
  return { events, scrolls };
};
console.log(JSON.stringify({ fresh: run(120), old: run(60000) }));
"""


@pytest.mark.skipif(_node() is None, reason="node is needed to run the generated nudge")
def test_the_nudge_tells_a_fresh_page_about_every_viewport_phase_but_never_moves_its_scroll():
    """Android settles a display / density change a few hundred ms late and a page lays out from the LAST resize it hears (a left-aligned
    layout with a gap on the right, a YouTube player of the wrong size). A page that was just reloaded still gets all four phases — only its
    scroll is left to the reload's own restore. A page that has been open for a while also gets its scroll locked."""
    script = _build_nudge_script({"isTop": False, "scrollX": 0, "scrollY": 500, "ratio": 0.4, "anchorPath": None})
    done = subprocess.run([_node(), "-e", _NUDGE_HARNESS], input=json.dumps({"script": script}), capture_output=True, text=True, timeout=30)
    assert done.returncode == 0, done.stderr
    result = json.loads(done.stdout)
    four_phases = ["resize", "orientationchange"] * 4                    # now, 80 ms, 250 ms, 600 ms
    assert result["fresh"] == {"events": four_phases, "scrolls": 0}
    assert result["old"]["events"] == four_phases and result["old"]["scrolls"] >= 4


# --------------------------------------------------------------------------------------------------------------- the window's real scale


def _metrics(browser, session):
    return [m["params"] for m in browser.sent if m.get("sessionId") == session and m.get("method") == "Emulation.setDeviceMetricsOverride"]


@pytest.mark.asyncio
async def test_a_window_runs_its_tabs_at_the_windows_real_scale_not_at_chromes_x1_2():
    """Measured: a 1920 px window at 160 dpi laid out at 1600 css px (dpr 1.2) because the Chrome process was in tablet mode."""
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="desktop", window_dpr=1.0, place="window")
        assert _metrics(browser, "S_A")[-1] == {"width": 0, "height": 0, "deviceScaleFactor": 1.0, "mobile": False}
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_without_a_window_density_a_window_tab_gets_no_scale():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="desktop", window_dpr=None)
        assert _metrics(browser, "S_A") == []
    finally:
        await _stop()


@pytest.mark.parametrize("width, height, dpi, expected", [
    (1920, 1080, 160, ("desktop", 1.0)),                    # DeX window: 1920 dp wide
    (1280, 800, 160, ("desktop", 1.0)),                     # tablet: 1280 dp
    (1220, 2712, 513, ("mobile", 513 / 160)),               # phone size: 380 dp
    (1080, 2400, 420, ("mobile", 420 / 160)),
    (700, 1200, 186, ("desktop", 186 / 160)),               # 602 dp wide: just desktop
    (400, 1500, 160, ("mobile", 1.0)),                      # a narrow, TALL window is a phone page however tall it is
    (360, 3000, 160, ("mobile", 1.0)),
    (1920, 300, 160, ("desktop", 1.0)),                     # a wide, SHORT strip is a desktop page (the page lays out 1920 dp wide)
    (1200, 400, 160, ("desktop", 1.0)),
    (None, 1080, 160, ("desktop", None)), (1920, 1080, None, ("desktop", None)),
])
def test_the_site_a_window_gets_follows_its_width_in_dp(width, height, dpi, expected):
    assert cr.window_place(width, height, dpi) == expected


def test_a_window_dragged_across_600_dp_does_not_flap():
    assert cr.window_place(620, 2000, 160, "mobile")[0] == "mobile"       # 620 dp: still the mobile site (it leaves from 640)
    assert cr.window_place(650, 2000, 160, "mobile")[0] == "desktop"
    assert cr.window_place(580, 2000, 160, "desktop")[0] == "desktop"     # 580 dp: still the desktop site (it leaves below 560)
    assert cr.window_place(540, 2000, 160, "desktop")[0] == "mobile"


def _with_browser(browser):
    return (patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: _VERSION.encode())), patch("websockets.connect", return_value=browser))


@pytest.mark.asyncio
async def test_a_window_that_keeps_its_size_class_only_hands_the_new_scale_to_its_tabs():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    try:
        watcher, _ = await _watch(browser, settle_s=0.3, mode="desktop", window_dpr=1.0, place="window")
        urlopen, connect = _with_browser(browser)
        with urlopen, connect:
            cr.update_window_place(KEY, 1920, 1080, 186)                           # still 929 dp: the same watcher, the new scale
            await asyncio.sleep(0.1)
            assert cr.get_browser_auto_attach_watcher(KEY) is watcher
            assert _metrics(browser, "S_A")[-1] == {"width": 0, "height": 0, "deviceScaleFactor": 186 / 160, "mobile": False}
            before = len(_metrics(browser, "S_A"))
            cr.update_window_place(KEY, 1920, 1080, 186)                           # unchanged: nothing is sent again
            cr.update_window_place("another-pkg", 800, 800, 320)                   # no watcher for it: ignored
            cr.update_window_place(KEY, None, 1080, 186)
            await asyncio.sleep(0.1)
            assert len(_metrics(browser, "S_A")) == before
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_window_that_becomes_phone_sized_gets_the_mobile_site_and_one_that_grows_the_desktop_site():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": False})}, probe={"lay": {"iw": 380, "sw": 380}, "fp": _fp(h="m.a.example")})
    try:
        watcher, _ = await _watch(browser, settle_s=0.3, mode="desktop", window_dpr=1.0, place="window")
        urlopen, connect = _with_browser(browser)
        with urlopen, connect:
            cr.update_window_place(KEY, 1220, 2712, 513)                           # DeX window -> phone-sized window
            await asyncio.sleep(0.4)
            now = cr.get_browser_auto_attach_watcher(KEY)
            assert now is not watcher and now.mode == "mobile" and now.place == "window"
            assert _metrics(browser, "S_A")[-1] == {"width": 0, "height": 0, "deviceScaleFactor": 513 / 160, "mobile": True}
            ua = [m["params"]["userAgent"] for m in browser.sent if m.get("method") == "Emulation.setUserAgentOverride"][-1]
            assert ua.endswith("Mobile Safari/537.36")                              # the phone's own mobile identity
            cr.update_window_place(KEY, 1920, 1080, 160)                           # ... and grown back
            await asyncio.sleep(0.4)
            assert cr.get_browser_auto_attach_watcher(KEY).mode == "desktop"
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_the_phones_own_watcher_is_not_touched_by_a_window_resize():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    try:
        watcher, _ = await _watch(browser, settle_s=0.3, mode="mobile")
        urlopen, connect = _with_browser(browser)
        with urlopen, connect:
            cr.update_window_place(KEY, 1920, 1080, 160)
            await asyncio.sleep(0.1)
        assert cr.get_browser_auto_attach_watcher(KEY) is watcher and watcher._phone_dpr == NATIVE
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_window_tab_gets_the_windows_real_density_and_is_never_divided_by_chromes_desktop_zoom():
    """Measured on the phone (2026-11-04, Chrome 155, a 1824 px DeX window at 182 dpi): Chrome shows a desktop-mode tab at 120% — a cold start
    with no override lays it out 1336 css px wide at dpr 1.365. Dividing the override by 1.2 made the page REPORT dpr 1.1375 but left the
    layout at 1336 px: it only drew the page at a lower resolution. The override is the window's density, set once, and the page is never asked
    for its dpr to "correct" it."""
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME, dpr_factor=1.2)
    try:
        await _watch(browser, settle_s=0.3, mode="desktop", window_dpr=182 / 160, place="window")
        await asyncio.sleep(0.4)
        assert [m["deviceScaleFactor"] for m in _metrics(browser, "S_A")] == [pytest.approx(182 / 160)]
        assert browser.evaluates("S_A", "window.devicePixelRatio") == []
        assert not hasattr(cr, "_dpr_gain")
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_frozen_background_tabs_do_not_hold_the_settle_once_the_tab_in_front_is_handled():
    """A browser can hold a dozen tabs, most frozen and never answering (measured on Samsung Internet and Chrome): the handoff waited the whole
    settle timeout for them although the tab the user looks at was done in a fraction of a second."""
    frozen = {f"TAB_Z{i}": {"session": f"S_Z{i}", "url": f"https://z{i}.example/", "state": None} for i in range(4)}     # never answer
    front = {"TAB_F": {"session": "S_F", "url": "https://f.example/", "state": {**_STATE, "mobile": True, "visible": True, "fp": None}}}
    browser = _ReactiveBrowser({**frozen, **front}, probe=_SAME)
    try:
        started = asyncio.get_running_loop().time()
        _, settled = await _watch(browser, settle_s=3.0)
        assert settled is True
        assert asyncio.get_running_loop().time() - started < 1.5          # not the 3 s timeout
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_with_no_tab_in_front_the_settle_still_waits_for_every_open_tab():
    only_hidden = {"TAB_H": {"session": "S_H", "url": "https://h.example/", "state": {**_STATE, "visible": False}, "state2": None}}
    browser = _ReactiveBrowser(only_hidden, probe=_SAME)
    try:
        _, settled = await _watch(browser, settle_s=0.4)
        assert settled is False                                           # nobody is known to be in front: as before
    finally:
        await _stop()


# ---- a browser that reloads its pages BY ITSELF on a density change (Samsung Internet, measured 2026-10-24) -------------------
# Wikipedia scrolled to 4000 px, Samsung Internet on a handoff: the page came back reloaded (marker lost, scrollY 0) and no restore ran,
# because the nudge leaves a fresh document to "its own restore" and there was none. What was read before the change goes back.


def test_resume_state_advances_a_playing_video_by_the_time_that_passed():
    saved = {"url": "https://m.youtube.com/watch?v=1", "t": 90.0, "playing": True, "scrollY": 120, "containers": [{"p": None, "r": 0.3}],
             "captured_at": 1000.0}
    with patch.object(time, "time", return_value=1004.5):
        state = cr.identity._resume_state(saved)
    assert state == {"t": 94.5, "playing": True, "y": 120, "url": "https://m.youtube.com/watch?v=1", "c": [{"p": None, "r": 0.3}],
                     "l": None, "vw": None, "dirty": False, "media": False, "stale": None}


def test_resume_state_leaves_a_paused_video_where_it_was():
    saved = {"url": "https://a.example/v?v=1", "t": 12.0, "playing": False, "scrollY": 0, "captured_at": 1000.0}
    with patch.object(time, "time", return_value=1100.0):
        assert cr.identity._resume_state(saved)["t"] == 12.0


def test_resume_state_without_a_capture_is_none():
    assert cr.identity._resume_state(None) is None
    assert cr.identity._resume_state({}) is None
    assert cr.identity._resume_state({"scrollY": 5}) is None


def test_same_page_ignores_the_host_variant_and_the_start_time():
    assert cr.variants._same_page("https://www.youtube.com/watch?v=abc&t=21s", "https://m.youtube.com/watch?v=abc")
    assert not cr.variants._same_page("https://www.youtube.com/watch?v=abc", "https://www.youtube.com/watch?v=xyz")
    assert not cr.variants._same_page("https://tr.wikipedia.org/wiki/A", "https://tr.wikipedia.org/wiki/B")
    assert cr.variants._same_page("https://tr.wikipedia.org/wiki/A", "https://tr.m.wikipedia.org/wiki/A")


def test_a_restore_marks_its_document_so_it_is_never_restored_twice():
    script = _restore_script({"t": None, "playing": None, "y": 5, "url": "https://a.example/x", "c": []})
    assert "window.__odxRestored=true" in script
    assert "__odxRestored" in cr.scripts._ADOPT_PROBE_JS and "owned" in cr.scripts._ADOPT_PROBE_JS


def _watcher_with(resume):
    return cr.BrowserTabAutoAttachWatcher(MagicMock(), "SER", "Terrace_devtools_remote", "pkg", 3.2, "desktop", "window", resume)


def test_a_tab_the_app_re_created_gets_its_state_back_only_soon_after_the_watcher_started():
    saved = {"url": "https://tr.wikipedia.org/wiki/T", "scrollY": 4000, "containers": [], "t": None, "playing": None}
    w = _watcher_with(saved)
    got = w._resume_for("https://tr.m.wikipedia.org/wiki/T")
    assert got is not None and got["y"] == 4000
    assert w._resume_for("https://tr.wikipedia.org/wiki/OTHER") is None          # another page is not put back
    with patch.object(time, "monotonic", return_value=w._started + cr.common._RESUME_WINDOW_S + 1):
        assert w._resume_for("https://tr.wikipedia.org/wiki/T") is None            # a tab the user opens later is not the app's rebuild
    assert _watcher_with(None)._resume_for("https://tr.wikipedia.org/wiki/T") is None


# ---- 2026-11-04: what a page is LOADED as, whether it fits its place, and one watcher at a time ---------------------------------------
# Measured on the phone (Chrome 155): a desktop page carried to the phone was KEPT (the same HTML under both identities) and stayed 972 css px
# wide on a 380 px screen; a mobile page brought back into DeX was kept because it read "desktop" once the phone's watcher had let go, and was
# drawn 2302 px wide at 0.58 zoom. Both were "fixed by a reload" — which the watcher now does itself, and only for such a page.


def test_a_page_wider_than_its_screen_is_reloaded_in_a_window_too():
    same = {"fp": _fp(), "lay": {"iw": 2302, "sw": 2302, "scr": 1604}}
    reload, why = _probe_verdict(_fp(), same, check_layout=False)
    assert reload is True and "ekrandan geniş" in why
    fits = {"fp": _fp(), "lay": {"iw": 1336, "sw": 1336, "scr": 1604}}           # DeX: Chrome's own 120% zoom, narrower than the screen
    assert _probe_verdict(_fp(), fits, check_layout=False)[0] is False
    phone = {"fp": _fp(), "lay": {"iw": 382, "sw": 382, "scr": 380}}             # a rounding pixel is not "wider"
    assert _probe_verdict(_fp(), phone, check_layout=True)[0] is False


def test_the_tab_state_says_what_the_document_was_loaded_as_when_it_was_stamped():
    script = _tab_state_js(True)
    assert "window.__odxLoadedAs" in script and "loadedAs ? loadedAs === 'mobile'" in script
    assert "__odxLoadedAs" in cr.common._LOADED_AS_JS and "navigator.userAgentData" in cr.common._LOADED_AS_JS


@pytest.mark.asyncio
async def test_every_tab_records_what_its_next_documents_are_loaded_as():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.5)
        stamps = [m for m in browser.sent if m.get("sessionId") == "S_A" and m.get("method") == "Page.addScriptToEvaluateOnNewDocument"]
        assert len(stamps) == 1 and stamps[0]["params"]["source"] == cr.common._LOADED_AS_JS
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_front_tab_that_reads_as_this_places_site_but_does_not_fit_it_is_reloaded():
    kept_desktop_page = _tab({"mobile": True}, fit={"iw": 972, "sw": 380, "ok": False})     # it SAYS mobile; its layout says otherwise
    browser = _ReactiveBrowser({"TAB_A": kept_desktop_page}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.5)                                       # settles once the reload has loaded (not sent here)
        assert "Page.reload" in browser.methods("S_A")
        assert len(browser.evaluates("S_A", "ok:ok()")) == 1
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_front_tab_that_fits_its_place_is_kept_with_everything_in_it():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)       # fits (the fake's default answer)
    try:
        _, settled = await _watch(browser, settle_s=1.0)
        assert settled is True
        assert "Page.reload" not in browser.methods("S_A") and "Page.navigate" not in browser.methods("S_A")
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_fit_check_that_never_answers_does_not_hold_the_settle_for_ever(monkeypatch):
    monkeypatch.setattr(cr.session_decisions, "_FIT_TIMEOUT_S", 0.2)
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True}, fit=None)}, probe=_SAME)
    try:
        original_send = browser.send

        async def silent_fit(data):
            msg = json.loads(data)
            if msg.get("method") == "Runtime.evaluate" and "ok:ok()" in msg.get("params", {}).get("expression", ""):
                browser.sent.append(msg)                                   # recorded, never answered (a frozen renderer)
                return
            await original_send(data)

        browser.send = silent_fit
        _, settled = await _watch(browser, settle_s=1.0)
        assert settled is True and "Page.reload" not in browser.methods("S_A")
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_reload_during_the_move_puts_back_what_the_user_saw_before_the_move():
    """The state read after the move comes from the page in the OTHER place's layout; what the user saw is the capture made before it."""
    before_move = {"url": "https://a.example/watch", "scrollY": 2803, "containers": [],
                   "locator": {"v": 1, "prog": 0.6, "probes": [{"y": 0.0, "f": 0.58, "t": "his contemporary sheykhi wrote verses"}]}}
    different = {"lay": {"iw": 380, "sw": 380, "scr": 380}, "fp": _fp(h="m.a.example")}
    browser = _ReactiveBrowser({"TAB_A": _tab({"y": 1241, "l": {"v": 1, "prog": 0.3, "probes": [{"y": 0.0, "f": 0.7, "t": "battle of vienna"}]}})},
                               probe=different)
    with patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: _VERSION.encode())), patch("websockets.connect", return_value=browser):
        watcher = start_browser_auto_attach_watcher(FakeCdpAdb(), "SERIAL_123", "chrome_devtools_remote", KEY, NATIVE, "mobile", "phone",
                                                    resume=before_move)
        try:
            assert await watcher.wait_ready()
            await asyncio.sleep(0.4)
            assert "Page.reload" in browser.methods("S_A")
            _ready(browser)
            await asyncio.sleep(0.1)
            restore = browser.evaluates("S_A", "odxRestoreAll(saved)")[-1]["params"]["expression"]
            assert "his contemporary sheykhi" in restore and '"y": 2803' in restore
            assert "battle of vienna" not in restore
        finally:
            await _stop()


@pytest.mark.asyncio
async def test_a_new_watcher_reads_the_tabs_only_after_the_previous_one_has_let_go():
    """Measured: the phone's watcher stopped 90 ms AFTER the window's started; the tab was read while the phone's identity was still on it."""
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.5)
        await _watch(browser, settle_s=0.5, mode="desktop", window_dpr=1.0, place="window")
        top_level = [i for i, m in enumerate(browser.sent) if m.get("method") == "Target.setAutoAttach" and "sessionId" not in m]
        clears = [i for i, m in enumerate(browser.sent) if m.get("method") == "Emulation.clearDeviceMetricsOverride"]
        assert len(top_level) == 2 and clears and max(clears) < top_level[1]
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_resize_resets_the_pages_zoom_with_its_new_scale():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="desktop", window_dpr=1.0, place="window")
        urlopen, connect = _with_browser(browser)
        with urlopen, connect:
            cr.update_window_place(KEY, 1920, 1080, 186)
            await asyncio.sleep(0.1)
        methods = browser.methods("S_A")
        last_scale = len(methods) - 1 - methods[::-1].index("Emulation.setDeviceMetricsOverride")
        assert methods[last_scale + 1] == "Emulation.resetPageScaleFactor"
    finally:
        await _stop()



# ---- a dropped connection (adb link, the browser restarted): the watcher comes back by itself ------------------------------------------
# Measured on the phone (2026-11-05): `adb kill-server` ended the watcher's task within 3 s; it stayed REGISTERED and dead, and 12 s after the
# link was back nothing had started it again — every tab was left on the browser's own identity and scale.


async def _reconnecting_watcher(browsers, **kw):
    """A watcher over a series of connections: each `websockets.connect` hands out the next browser (the last one stays)."""
    def next_browser(*_a, **_k):
        return browsers.pop(0) if len(browsers) > 1 else browsers[0]
    patches = (patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: _VERSION.encode())),
               patch("websockets.connect", side_effect=next_browser))
    for each in patches:
        each.start()
    watcher = start_browser_auto_attach_watcher(FakeCdpAdb(), "SERIAL_123", "chrome_devtools_remote", KEY, kw.get("dpr", NATIVE),
                                                kw.get("mode", "mobile"), kw.get("place", "phone"))
    return watcher, patches


@pytest.mark.asyncio
async def test_a_watcher_whose_connection_drops_comes_back_and_puts_its_overrides_on_the_tabs_again(monkeypatch):
    monkeypatch.setattr(cr.watcher, "_RECONNECT_BACKOFF_S", (0.05,))
    first = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    second = _ReactiveBrowser({"TAB_A": _tab({"mobile": True, "loadedAs": "mobile"})}, probe=_SAME)
    watcher, patches = await _reconnecting_watcher([first, second])
    try:
        assert await watcher.wait_ready()
        await asyncio.sleep(0.2)
        assert _metrics(first, "S_A") and watcher._connects == 1
        first.queue.put_nowait(ConnectionResetError("the adb link dropped"))
        await asyncio.sleep(0.6)
        assert watcher._task is not None and not watcher._task.done()                    # alive, not dead-and-registered
        assert cr.get_browser_auto_attach_watcher(KEY) is watcher and watcher._connects == 2
        assert _metrics(second, "S_A")[-1] == {"width": 0, "height": 0, "deviceScaleFactor": NATIVE, "mobile": True}    # scale back on the tab
        assert "Emulation.setUserAgentOverride" in second.methods("S_A")
        assert "Page.reload" not in second.methods("S_A")                                # nothing is reloaded for a reconnect alone
    finally:
        for each in patches:
            each.stop()
        await _stop()


@pytest.mark.asyncio
async def test_a_tab_opened_while_the_link_was_down_gets_the_identity_it_should_have_had(monkeypatch):
    monkeypatch.setattr(cr.watcher, "_RECONNECT_BACKOFF_S", (0.05,))
    first = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    second = _ReactiveBrowser({"TAB_A": _tab({"mobile": True}), "TAB_B": {"session": "S_B", "url": "https://b.example/", "state": {**_STATE, "mobile": False, "visible": False}}}, probe=_SAME)
    watcher, patches = await _reconnecting_watcher([first, second])
    try:
        assert await watcher.wait_ready()
        first.queue.put_nowait(ConnectionResetError("the adb link dropped"))
        await asyncio.sleep(0.6)
        assert "Emulation.setUserAgentOverride" in second.methods("S_B") and _metrics(second, "S_B")        # the tab that came meanwhile too
    finally:
        for each in patches:
            each.stop()
        await _stop()


@pytest.mark.asyncio
async def test_a_watcher_that_cannot_reach_the_browser_for_long_gives_up_and_unregisters(monkeypatch):
    monkeypatch.setattr(cr.watcher, "_RECONNECT_BACKOFF_S", (0.05,))
    monkeypatch.setattr(cr.watcher, "_RECONNECT_GIVE_UP_S", 0.3)
    first = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    patches = (patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: _VERSION.encode())),
               patch("websockets.connect", side_effect=[first] + [ConnectionRefusedError("no DevTools socket")] * 100))
    for each in patches:
        each.start()
    try:
        watcher = start_browser_auto_attach_watcher(FakeCdpAdb(), "SERIAL_123", "chrome_devtools_remote", KEY, NATIVE, "mobile", "phone")
        assert await watcher.wait_ready()
        first.queue.put_nowait(ConnectionResetError("the browser is gone"))
        await asyncio.sleep(1.0)
        assert watcher._task is not None and watcher._task.done()
        assert cr.get_browser_auto_attach_watcher(KEY) is None                            # not left registered as if it were alive
    finally:
        for each in patches:
            each.stop()
        await _stop()


@pytest.mark.asyncio
async def test_stopping_a_watcher_that_is_waiting_to_reconnect_ends_it_at_once(monkeypatch):
    monkeypatch.setattr(cr.watcher, "_RECONNECT_BACKOFF_S", (30.0,))
    first = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    watcher, patches = await _reconnecting_watcher([first])
    try:
        assert await watcher.wait_ready()
        first.queue.put_nowait(ConnectionResetError("the adb link dropped"))
        await asyncio.sleep(0.3)                                                          # now in its 30 s wait
        assert not watcher._task.done()
        cr.stop_browser_auto_attach_watcher(KEY)
        await asyncio.sleep(0.3)
        assert watcher._task.done()
    finally:
        for each in patches:
            each.stop()


# ---- a browser WINDOW closes (or the user disconnects): the tabs end up on the phone's identity, nothing stands on with the window's ------


@pytest.mark.asyncio
async def test_a_window_watcher_is_replaced_by_the_phone_watcher_when_the_browser_is_parked_on_the_phone():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": False})}, probe=_SAME)
    watcher, patches = await _reconnecting_watcher([browser], mode="desktop", place="window")
    try:
        assert await watcher.wait_ready()
        assert await cr.land_window_watcher_on_phone(KEY, NATIVE)
        landed = cr.get_browser_auto_attach_watcher(KEY)
        assert landed is not watcher and landed.place == "phone" and landed.mode == "mobile"   # the window's identity is gone
    finally:
        for each in patches:
            each.stop()
        await _stop()


@pytest.mark.asyncio
async def test_a_watcher_that_is_already_the_phones_is_left_alone_by_the_landing():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    watcher, patches = await _reconnecting_watcher([browser])
    try:
        assert await watcher.wait_ready()
        assert await cr.land_window_watcher_on_phone(KEY, NATIVE) is False
        assert cr.get_browser_auto_attach_watcher(KEY) is watcher
    finally:
        for each in patches:
            each.stop()
        await _stop()


@pytest.mark.asyncio
async def test_releasing_every_watcher_detaches_them_and_leaves_none_registered(monkeypatch):
    monkeypatch.setattr(cr.watcher, "_RECONNECT_BACKOFF_S", (0.05,))
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True})}, probe=_SAME)
    watcher, patches = await _reconnecting_watcher([browser])
    try:
        assert await watcher.wait_ready()
        await cr.release_all_browser_watchers()
        assert watcher._task.done() and cr.get_browser_auto_attach_watcher(KEY) is None
    finally:
        for each in patches:
            each.stop()
        await _stop()


# ------------------------------------------------------------------ a change of width: the place of before, and sizes kept from the old width
_FULL = {"vw": 380, "gaps": 0, "over": 0, "slack": []}
_GAPPED = {"vw": 325, "c": {"vw": 325, "gaps": 0, "over": 0, "slack": [0.856, 0.856]}}      # 102 px under each drawn page: 610 of 713 filled
_FILLED = {"vw": 325, "c": {"vw": 325, "gaps": 0, "over": 0, "slack": []}}
_LOCATOR_30 = {"v": 1, "prog": 0.27, "probes": [{"y": 0.0, "f": 0.5, "k": 'div[aria-label="Sayfa 30"]'}]}


def _capture(**kw):
    """What the tab in front showed just before the change (capture_browser_scroll_state): a reader half way down its page 30, 380 css px wide."""
    return {"url": "https://a.example/watch", "vw": 380, "scrollY": 20648, "isTop": False, "containers": [], "locator": _LOCATOR_30,
            "stale": _FULL, "dirty": False, "hasMedia": False, "captured_at": time.time(), **kw}


def _looks(browser, session="S_A"):
    return len([m for m in browser.sent if m.get("sessionId") == session and m.get("params", {}).get("expression") == cr.scripts._STALE_WIDTH_PROBE_JS])


def _restores(browser, session="S_A"):
    return [m["params"]["expression"] for m in browser.sent if m.get("sessionId") == session and "odxRestoreAll" in m.get("params", {}).get("expression", "")
            and "__odxRestored=true" in m["params"]["expression"]]


@pytest.mark.asyncio
async def test_a_page_that_is_already_this_places_site_is_still_watched_for_sizes_of_the_old_width():
    """The phone and a phone-sized window are both the mobile site: nothing about the identity changes, the tab keeps its document — and its
    reader keeps the heights of the 380 px it had. Measured on the phone (2026-11-10): 102 px of nothing under every page drawn near the
    reader. Nothing looked at such a tab; now it is looked at, and reloaded to the place of BEFORE the move."""
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True}, fit={"iw": 325, "sw": 325, "ok": True}, stale=[_GAPPED])}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="mobile", window_dpr=1.375, place="window", resume=_capture())
        assert "Page.reload" not in browser.methods("S_A")                 # not for its identity
        await asyncio.sleep(1.5)                                             # the looks start 0.7 s after and come 0.5 s apart
        assert browser.methods("S_A").count("Page.reload") == 1
        assert _looks(browser) == 2                                          # the second look agreed; none after the reload
        _ready(browser)
        await asyncio.sleep(0.1)
        assert 'Sayfa 30' in _restores(browser)[-1]                          # back to where the reader was before the move
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_gap_seen_once_while_the_page_was_still_adjusting_itself_is_not_a_reason_to_reload():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True}, fit={"iw": 325, "sw": 325, "ok": True},
                                              stale=[_GAPPED, _FILLED, _GAPPED, _FILLED, _FILLED])}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="mobile", window_dpr=1.375, place="window", resume=_capture())
        await asyncio.sleep(2.9)
        assert _looks(browser) >= 4 and "Page.reload" not in browser.methods("S_A")
    finally:
        await _stop()


@pytest.mark.asyncio
@pytest.mark.parametrize("capture, state", [
    (_capture(dirty=True), {}),                       # text was typed into the page: a reload would lose it
    (_capture(hasMedia=True), {}),                    # something is playing
    (_capture(), {"playing": True}),
    (None, {}),                                       # no capture: a window that just opened, nothing changed for the page
])
async def test_a_page_that_a_reload_would_cost_something_or_that_did_not_move_is_not_watched(capture, state):
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True, **state}, fit={"iw": 325, "sw": 325, "ok": True}, stale=[_GAPPED])}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="mobile", window_dpr=1.375, place="window", resume=capture)
        await asyncio.sleep(1.0)
        assert _looks(browser) == 0 and "Page.reload" not in browser.methods("S_A")
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_window_that_only_changed_size_has_its_front_tab_watched_and_reloaded_to_the_place_of_before():
    """The watcher lives on (the same size class): the tab in front NOW is found by asking, and it is the capture taken before the resize
    that says where the reader was and what the boxes were like."""
    tabs = {
        "TAB_A": _tab({"mobile": True}, fit={"iw": 380, "sw": 380, "ok": True}, stale=[_GAPPED], front="visible"),
        "TAB_B": {"session": "S_B", "url": "https://b.example/", "state": {**_STATE, "mobile": True, "visible": False, "url": "https://b.example/"},
                  "stale": [_GAPPED], "front": "hidden"},
    }
    browser = _ReactiveBrowser(tabs, probe=_SAME)
    try:
        watcher, _ = await _watch(browser, settle_s=0.3, mode="mobile", window_dpr=513 / 160, place="window")
        assert _looks(browser) == 0                                          # a window that just opened: nothing to compare with
        urlopen, connect = _with_browser(browser)
        with urlopen, connect:
            cr.update_window_place(KEY, 1040, 2400, 513, resume=_capture())      # 325 css px wide now: still a phone-sized window
            await asyncio.sleep(1.5)
        assert cr.get_browser_auto_attach_watcher(KEY) is watcher
        assert browser.methods("S_A").count("Page.reload") == 1
        assert _looks(browser, "S_B") == 0 and "Page.reload" not in browser.methods("S_B")     # the tab behind is not woken for it
        _ready(browser)
        await asyncio.sleep(0.1)
        assert 'Sayfa 30' in _restores(browser)[-1]
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_resize_without_a_capture_asks_no_tab_anything():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": True}, fit={"iw": 380, "sw": 380, "ok": True}, stale=[_GAPPED], front="visible")}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="mobile", window_dpr=513 / 160, place="window")
        urlopen, connect = _with_browser(browser)
        with urlopen, connect:
            cr.update_window_place(KEY, 1040, 2400, 513)
            await asyncio.sleep(0.3)
        asked = [m for m in browser.sent if m.get("params", {}).get("expression") == "document.visibilityState"]
        assert not asked and _looks(browser) == 0
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_window_that_changes_its_size_class_hands_the_capture_to_the_watcher_that_takes_over():
    browser = _ReactiveBrowser({"TAB_A": _tab({"mobile": False})}, probe={"lay": {"iw": 380, "sw": 380}, "fp": _fp(h="m.a.example")})
    try:
        watcher, _ = await _watch(browser, settle_s=0.3, mode="desktop", window_dpr=1.0, place="window")
        capture = _capture(vw=1067)
        urlopen, connect = _with_browser(browser)
        with urlopen, connect:
            cr.update_window_place(KEY, 1220, 2712, 513, resume=capture)        # DeX window -> phone-sized window
            await asyncio.sleep(0.5)
            now = cr.get_browser_auto_attach_watcher(KEY)
            assert now is not watcher and now._resume is capture
            _ready(browser)
            await asyncio.sleep(0.1)
        assert 'Sayfa 30' in _restores(browser)[-1]                          # the reload as the mobile site goes back to the reader's place
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_stopped_watcher_does_not_wait_ten_seconds_for_its_socket_to_close():
    """Chrome drops the session when it hears the close but does not close the socket back (measured: the default 10 s were spent, and the
    next watcher of the browser waited its whole hand-over time for the old one, on every handoff, reclaim and change of size class)."""
    seen = {}

    def connect(url, **kw):
        seen.update(kw)
        return _ReactiveBrowser({"TAB_A": _tab()}, probe=_SAME)

    with patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: _VERSION.encode())), patch("websockets.connect", side_effect=connect):
        watcher = start_browser_auto_attach_watcher(FakeCdpAdb(), "SERIAL_123", "chrome_devtools_remote", KEY, NATIVE)
        assert await watcher.wait_ready()
    await _stop()
    assert seen.get("close_timeout") is not None and seen["close_timeout"] <= 0.5


@pytest.mark.asyncio
async def test_a_page_the_app_reloaded_by_itself_during_the_change_gets_the_place_of_before_back():
    """The document is younger than the change (the browser reloaded it while the window changed): it stands at its top. The capture
    of before goes back, once — and no width check runs on a page laid out for the width it has now."""
    fresh = {"mobile": True, "since": 900}                  # loaded 0.9 s ago, the capture was read 5 s ago
    browser = _ReactiveBrowser({"TAB_A": _tab(fresh, fit={"iw": 325, "sw": 325, "ok": True}, stale=[_GAPPED])}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="mobile", window_dpr=1.375, place="window",
                     resume=_capture(captured_at=time.time() - 5.0))
        await asyncio.sleep(0.2)
        restores = _restores(browser)
        assert len(restores) == 1 and "Sayfa 30" in restores[0]
        assert "(async (saved)=>{if(window.__odxRestored)return;" in restores[0]      # a restore that already ran is not run again
        await asyncio.sleep(1.0)
        assert _looks(browser) == 0 and "Page.reload" not in browser.methods("S_A")
    finally:
        await _stop()



@pytest.mark.asyncio
async def test_a_page_loaded_shortly_before_the_capture_is_the_document_the_user_saw_and_is_watched_for_old_sizes():
    """Measured on the phone (2026-11-10): a chapter opened a few seconds before the move was taken for one the app had reloaded during
    it — its width check was skipped and three pages kept 78-103 px of nothing under them."""
    young = {"mobile": True, "since": 6000}                 # 6 s old, the capture was read 2 s ago: loaded BEFORE it
    browser = _ReactiveBrowser({"TAB_A": _tab(young, fit={"iw": 325, "sw": 325, "ok": True}, stale=[_GAPPED])}, probe=_SAME)
    try:
        await _watch(browser, settle_s=0.3, mode="mobile", window_dpr=1.375, place="window",
                     resume=_capture(captured_at=time.time() - 2.0))
        await asyncio.sleep(1.5)
        assert browser.methods("S_A").count("Page.reload") == 1
    finally:
        await _stop()


# --------------------------------------------------------------------------------------------------------------- faster handoff (2026-11-11)

_DIFFERENT = {"lay": {"iw": 380, "sw": 380}, "fp": _fp(vp='<meta name="viewport" content="width=1024">')}


def test_two_fetches_under_one_identity_measure_nothing():
    """Measured on the phone: a baseline fetched after the old identity was gone said "0.0%" — the same request twice. Each fetch says which
    identity it went out with; two alike are "cannot tell" (reload), never "same page"."""
    assert _variants_differ(_fp(m=False), _fp(m=False))[0] is None
    assert _variants_differ(_fp(m=True), _fp(m=True))[0] is None
    assert _variants_differ(_fp(m=False), _fp(m=True))[0] is False
    assert _variants_differ(_fp(), _fp(m=True))[0] is False                          # one side unmarked: compared as before


def test_with_the_sites_answer_known_only_the_layout_is_judged():
    fits = {"lay": {"iw": 380, "sw": 380}}
    assert _probe_verdict(None, fits, check_layout=True, known=(False, "metin farkı %0.4")) == (False, "önbellek: metin farkı %0.4")
    assert _probe_verdict(None, fits, check_layout=True, known=(True, "viewport etiketi farklı"))[0] is True
    assert _probe_verdict(None, {"lay": {"iw": 380, "sw": 900}}, check_layout=True, known=(False, "x"))[0] is True   # does not fit
    assert _probe_verdict(None, {"err": "identity-not-applied"}, check_layout=True, known=(False, "x"))[0] is True


def test_a_sites_answer_is_kept_per_site_and_direction_and_forgotten_after_its_time(monkeypatch):
    cr.variants._learn_variants("https://www.a.example/x", True, True, "viewport etiketi farklı")
    assert cr.variants._known_variants("https://m.a.example/other/page", True) == (True, "viewport etiketi farklı")   # the site, not the page
    assert cr.variants._known_variants("https://a.example/", False) is None                   # the other direction is its own measurement
    cr.variants._learn_variants("https://b.example/", True, None, "ölçüm yok")                 # "cannot tell" is never kept
    assert cr.variants._known_variants("https://b.example/", True) is None
    now = time.monotonic()
    monkeypatch.setattr(time, "monotonic", lambda: now + cr.variants._VARIANTS_TTL_S + 1)
    assert cr.variants._known_variants("https://a.example/x", True) is None


@pytest.mark.asyncio
async def test_a_site_measured_as_another_page_is_reloaded_at_once_on_the_next_handoff():
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe=_DIFFERENT)
    try:
        await _watch(browser, settle_s=0.3)
        assert "Page.reload" in browser.methods("S_A")
    finally:
        await _stop()
    assert cr.variants._known_variants("https://a.example/watch", True) == (True, "viewport etiketi farklı")

    again = _ReactiveBrowser({"TAB_A": _tab({"fp": None})}, probe=_DIFFERENT)
    try:
        await _watch(again, settle_s=0.3)
        assert "Page.reload" in again.methods("S_A")
        assert again.evaluates("S_A", "identity-not-applied") == []                  # nothing measured while the user waits
        state_question = again.evaluates("S_A", "const vis = ")[0]["params"]["expression"]
        assert "if (false && vis()" in state_question                                  # and no baseline fetched either
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_site_measured_as_the_same_page_has_its_layout_judged_and_is_measured_again_behind_the_decision():
    cr.variants._learn_variants("https://a.example/", True, False, "metin farkı %0.4")
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe=_SAME)
    try:
        watcher, settled = await _watch(browser, settle_s=0.3)
        assert settled is True and "Page.reload" not in browser.methods("S_A")
        probes = [m["params"]["expression"] for m in browser.evaluates("S_A", "identity-not-applied")]
        assert len(probes) == 2
        assert "const [fp, base]" not in probes[0]                                   # the decision: the layout only
        assert "const [fp, base]" in probes[1]                                       # the recheck behind it
        assert watcher.reloaded_front is False
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_stored_same_page_answer_that_went_stale_is_corrected_in_the_same_handoff():
    cr.variants._learn_variants("https://a.example/", True, False, "metin farkı %0.4")
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe=_DIFFERENT)                  # the site serves another page now
    try:
        watcher, _ = await _watch(browser, settle_s=0.3)
        await asyncio.sleep(0.1)
        assert browser.methods("S_A").count("Page.reload") == 1
        assert watcher.reloaded_front is True
    finally:
        await _stop()
    assert cr.variants._known_variants("https://a.example/", True) == (True, "viewport etiketi farklı")


@pytest.mark.asyncio
async def test_the_baseline_the_capture_started_is_what_the_page_is_compared_with():
    """The capture before the handoff started the page's fetch under the identity it was loaded with; the state answer only says so (it
    does not wait for it) and the probe brings it back next to the new one."""
    probe = {"lay": {"iw": 380, "sw": 380}, "fp": _fp(m=True, vp='<meta name="viewport" content="width=device-width">'),
             "base": _fp(m=False, vp='<meta name="viewport" content="width=1024">')}
    browser = _ReactiveBrowser({"TAB_A": _tab({"fp": None, "base": True})}, probe=probe)
    try:
        await _watch(browser, settle_s=0.3)
        assert len(browser.evaluates("S_A", "identity-not-applied")) == 1
        assert "Page.reload" in browser.methods("S_A")
    finally:
        await _stop()
    assert cr.variants._known_variants("https://a.example/watch", True) == (True, "viewport etiketi farklı")


@pytest.mark.asyncio
async def test_a_reload_of_ours_is_restored_at_its_new_documents_dom_with_the_browsers_own_restoration_held_off():
    browser = _ReactiveBrowser({"TAB_A": _tab()}, probe=_DIFFERENT)
    try:
        watcher, settled = await _watch(browser, settle_s=0.2)
        hold = [i for i, m in enumerate(browser.sent) if m.get("sessionId") == "S_A"
                and m.get("params", {}).get("expression") == cr.scripts._HOLD_SCROLL_RESTORATION_JS]
        reload_at = next(i for i, m in enumerate(browser.sent) if m.get("method") == "Page.reload")
        assert len(hold) == 1 and hold[0] < reload_at                               # held off in the document being left
        assert settled is False and watcher.reloaded_front is True
        # the ready event of the document that was still there when the reload was sent: not ours
        browser.queue.put_nowait({"method": "Page.domContentEventFired", "sessionId": "S_A", "params": {}})
        await asyncio.sleep(0.05)
        assert _restores(browser) == []
        _ready(browser)
        assert await watcher.wait_settled(0.5) is True                              # settled at its DOM, not at its load event
        restores = _restores(browser)
        assert len(restores) == 1 and '"sr": "auto"' in restores[0]                  # the page's setting goes back at the end
    finally:
        await _stop()


@pytest.mark.asyncio
async def test_a_tab_the_app_re_created_is_restored_at_its_load_event_after_the_browsers_own_restoration():
    """A tab the browser rebuilt from its saved state restores its own scroll at the load event: ours goes after it, never under it."""
    browser = _ReactiveBrowser({}, probe=_SAME)
    try:
        watcher, _ = await _watch(browser, settle_s=0.2, resume=_capture())
        browser.queue.put_nowait({"method": "Target.attachedToTarget", "params": {
            "sessionId": "S_NEW", "waitingForDebugger": True,
            "targetInfo": {"targetId": "T_NEW", "type": "page", "url": "https://a.example/watch"}}})
        await asyncio.sleep(0.05)
        for event in document_ready("S_NEW"):
            browser.queue.put_nowait(event)
        await asyncio.sleep(0.05)
        assert _restores(browser, "S_NEW") == []                                     # its DOM is not the cue ...
        browser.queue.put_nowait({"method": "Page.loadEventFired", "sessionId": "S_NEW", "params": {}})
        await asyncio.sleep(0.05)
        restores = _restores(browser, "S_NEW")
        assert len(restores) == 1 and "Sayfa 30" in restores[0]                      # ... its load event is
        assert watcher.reloaded_front is False                                       # not a reload of ours
    finally:
        await _stop()


@pytest.mark.asyncio
@pytest.mark.parametrize("baseline_for, known, started", [
    (True, None, "odxStartBaseline(true)"),
    (False, None, "odxStartBaseline(false)"),
    (None, None, "odxStartBaseline(null)"),                                          # a capture before a resize of the same class
    (True, (True, "viewport etiketi farklı"), "odxStartBaseline(null)"),              # known to differ: it is reloaded, nothing to measure
    (True, (False, "metin farkı %0.4"), "odxStartBaseline(true)"),                    # known the same: measured again behind the decision
])
async def test_the_capture_starts_the_baseline_of_the_site_measurement_when_the_identity_is_going_to_change(baseline_for, known, started):
    if known is not None:
        cr.variants._learn_variants("https://claude.ai/chat/1", True, *known)
    tabs_json = json.dumps([{"id": "t", "title": "Chat", "type": "page", "url": "https://claude.ai/chat/1",
                             "webSocketDebuggerUrl": "ws://127.0.0.1:9222/devtools/page/t"}])
    ws = FakeWebSocket("t", is_visible=True, custom_eval_response=json.dumps({"scrollY": 0, "isTop": True, "containers": []}))
    with patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: tabs_json.encode())), patch("websockets.connect", return_value=ws):
        await capture_browser_scroll_state(FakeCdpAdb(), "SER", "chrome_devtools_remote", baseline_for=baseline_for)
    sent = [m["params"]["expression"] for m in ws.sent_messages if m.get("method") == "Runtime.evaluate"][-1]
    assert f"baseline: {started}" in sent


@pytest.mark.asyncio
async def test_a_watcher_that_cannot_reach_the_browser_does_not_hold_anyone_for_its_whole_timeout():
    """Measured 2026-11-11: a watcher that failed every connection attempt held a handoff 3.5 s before the move and 6 s after it (ready
    timed out, then settled waited anyway): 11.9 s. A failed attempt ends the wait at once; the watcher keeps retrying behind it."""
    def refuse(*_a, **_k):
        raise OSError("no DevTools socket")

    with patch("urllib.request.urlopen", return_value=MagicMock(read=lambda: _VERSION.encode())), patch("websockets.connect", side_effect=refuse):
        watcher = start_browser_auto_attach_watcher(FakeCdpAdb(), "SERIAL_123", "chrome_devtools_remote", KEY, NATIVE)
        started = asyncio.get_running_loop().time()
        assert await watcher.wait_ready(2.0) is False
        assert asyncio.get_running_loop().time() - started < 0.5
    await _stop()


@pytest.mark.asyncio
@pytest.mark.parametrize("state", [
    {"dirty": True}, {"url": "https://a.example/confirm?token=0123456789abcdef0123"},
], ids=["typed-text", "one-time-link"])
async def test_a_page_that_would_lose_something_is_not_loaded_again_by_itself(state):
    """Even for a certain reason (its address says desktop)."""
    browser = _ReactiveBrowser({"A": _tab({**state, "fp": None})})
    try:
        _watcher, settled = await _watch(browser)
        assert settled and not {"Page.reload", "Page.navigate"} & set(browser.methods("S_A"))
    finally:
        await _stop()
