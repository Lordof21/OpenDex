"""Talking to a browser's DevTools socket: port forward, commands, finding the tab in front."""
from __future__ import annotations

import asyncio
import contextlib
import json
import re
import urllib.request
from typing import TYPE_CHECKING, Any

import websockets


if TYPE_CHECKING:
    from ...device.adb import Adb
from .common import (
    _TAB_OPEN_TIMEOUT_S,
)


def _local_ws(url: str, port: int) -> str:
    """A DevTools socket address as the phone reports it, pointed at the forwarded local ``port``."""
    return re.sub(r"ws://[^/]+/", f"ws://127.0.0.1:{port}/", url)


def _value(reply: dict[str, Any] | None) -> Any:
    """What a ``Runtime.evaluate`` reply carries (None: no reply, or no value in it)."""
    return ((reply or {}).get("result") or {}).get("result", {}).get("value")


def _json_value(reply: dict[str, Any] | None) -> Any:
    """``_value`` of a script that answers with ``JSON.stringify``, parsed; None when it did not."""
    raw = _value(reply)
    try:
        return json.loads(raw) if isinstance(raw, str) else None
    except ValueError:
        return None


async def get_json(port: int, path: str, timeout_s: float) -> Any:
    """One of the DevTools HTTP endpoints (``/json/list``, ``/json/version``) behind the forwarded ``port``; raises on a dead one."""
    url = urllib.request.Request(f"http://127.0.0.1:{port}{path}")  # noqa: S310
    loop = asyncio.get_running_loop()
    return json.loads(await loop.run_in_executor(None, lambda: urllib.request.urlopen(url, timeout=timeout_s).read().decode()))  # noqa: S310


_cdp_locks: dict[str, asyncio.Lock] = {}


def _get_cdp_lock(serial: str) -> asyncio.Lock:
    if serial not in _cdp_locks:
        _cdp_locks[serial] = asyncio.Lock()
    return _cdp_locks[serial]


@contextlib.asynccontextmanager
async def open_cdp_session(
    adb: Adb,
    serial: str,
    socket_name: str,
    *,
    timeout_s: float = 2.0,
):
    """Allocates an isolated, ephemeral localhost port forwarded to the device abstract socket.

    Guarantees:
    1. Zero port collisions across concurrent tasks or multiple apps.
    2. Strict async lock sequence per device serial.
    3. Unconditional forward removal in finally block.
    """
    clean_socket = socket_name.lstrip("@")
    port = await adb.forward(0, f"localabstract:{clean_socket}", serial=serial)
    if not port or port <= 0:
        port = 9224
        await adb.forward(port, f"localabstract:{clean_socket}", serial=serial)
    try:
        yield port
    finally:
        await _remove_forward_safe(adb, serial, port)


async def _send_cdp(
    ws: Any,
    method: str,
    params: dict[str, Any] | None = None,
    *,
    req_id: int = 1,
    timeout_s: float = 1.0,
) -> dict[str, Any] | None:
    """Sends a CDP command and waits for the matching response id, demuxing async notifications."""
    payload: dict[str, Any] = {"id": req_id, "method": method}
    if params is not None:
        payload["params"] = params
    await ws.send(json.dumps(payload))
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_s
    while loop.time() < deadline:
        try:
            remaining = max(0.05, deadline - loop.time())
            raw = await asyncio.wait_for(ws.recv(), timeout=remaining)
            msg = json.loads(raw)
            if msg.get("id") == req_id:
                return msg
        except (TimeoutError, Exception):
            break
    return None




async def _probe_tab_state(port: int, page: dict[str, Any]) -> bool | None:
    """Is the page's document visible right now? True / False when the tab answered, None when it did not (frozen, discarded,
    no socket). One short websocket, never raises."""
    ws_url_raw = page.get("webSocketDebuggerUrl")
    if not ws_url_raw:
        return None
    ws_url = _local_ws(ws_url_raw, port)
    try:
        async with websockets.connect(ws_url, open_timeout=_TAB_OPEN_TIMEOUT_S, close_timeout=0.1) as ws:
            check_js = "JSON.stringify({visible: document.visibilityState === 'visible', focus: document.hasFocus ? document.hasFocus() : false})"
            res = await _send_cdp(ws, "Runtime.evaluate", {"expression": check_js}, req_id=1, timeout_s=0.25)
            state = _json_value(res)
            return None if state is None else bool(state.get("visible"))
    except Exception:
        return None


async def _web_pages(port: int) -> list[dict[str, Any]]:
    """The open http(s) page tabs of the browser behind the forwarded DevTools ``port`` (raises on a dead socket)."""
    return [
        t for t in await get_json(port, "/json/list", 0.5)
        if t.get("type") == "page" and t.get("url", "").startswith(("http://", "https://")) and t.get("webSocketDebuggerUrl")
    ]


async def _find_active_page_target(port: int, valid_pages: list[dict[str, Any]], timeout_s: float = 0.5) -> dict[str, Any]:
    """Finds the foreground active/visible page tab among all open browser targets.

    With many tabs open (a browser can hold 16+, most of them frozen or discarded and never answering) the tabs are
    probed IN PARALLEL under one overall budget: the old one-by-one probe cost up to ~0.4 s per unresponsive tab, i.e.
    several seconds of a handoff that holds the window lifecycle lock. The first tab that says it is visible wins AT ONCE —
    the frozen ones are not waited for (they cost the whole budget on every capture: 0.4 s with one frozen tab open, and a
    capture now also runs before every resize of a browser window); no answer in time falls back to the first page."""
    if len(valid_pages) <= 1:
        return valid_pages[0] if valid_pages else {}

    loop = asyncio.get_running_loop()
    deadline = loop.time() + max(timeout_s, 0.3)
    candidates = list(valid_pages)
    # The browser lags a moment behind an app's task move: right after it, every tab can still say "hidden". Tabs that ANSWERED hidden are
    # asked again a couple of times inside the same budget (frozen tabs, which never answer, are not waited for again).
    for round_no in range(3):
        probes = [asyncio.ensure_future(_probe_tab_state(port, page)) for page in candidates]
        try:
            def answer(probe: asyncio.Future) -> bool | None:
                return probe.result() if probe.done() and not probe.cancelled() and probe.exception() is None else None

            waiting = set(probes)
            while waiting:
                done, waiting = await asyncio.wait(waiting, timeout=max(0.05, deadline - loop.time()), return_when=asyncio.FIRST_COMPLETED)
                if not done:
                    break                  # the budget is spent
                visible = [page for page, probe in zip(candidates, probes, strict=True) if probe in done and answer(probe)]
                if visible:
                    return visible[0]      # in browser order among the ones that answered together
            answered_hidden = [page for page, probe in zip(candidates, probes, strict=True) if answer(probe) is False]
        finally:
            for probe in probes:
                if not probe.done():
                    probe.cancel()
            await asyncio.gather(*probes, return_exceptions=True)
        if round_no == 2 or not answered_hidden or loop.time() + 0.1 >= deadline:
            break
        candidates = answered_hidden
        await asyncio.sleep(0.08)

    # Fallback to the first page (the browser lists the most recently active tab first) if none explicitly reported visible
    return valid_pages[0]


async def _remove_forward_safe(adb: Adb, serial: str, port: int) -> None:
    try:
        if hasattr(adb, "forward_remove"):
            await adb.forward_remove(port, serial=serial)
        else:
            await adb._run_cmd(["forward", "--remove", f"tcp:{port}"], serial=serial, timeout_s=1.0)
    except Exception:
        pass
