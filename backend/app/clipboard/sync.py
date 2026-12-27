"""Clipboard between this PC and the phone.

"manual": nothing is read until the user presses a button. "auto": whatever was copied last on either side is put on the
other; content its owner marked private stays where it is. "links": what is copied on the phone is read, and kept ONLY when it is
one https address — which is then offered ("PC'de aç") in the window of the app it was copied in; this PC's clipboard is never
written. Nothing of the content is logged or stored.

An echo (our own write seen as a new copy) is stopped by comparing: a side that already holds the content is not written.

Ctrl+V in a DeX window (:meth:`ClipboardSync.paste`) pastes what was copied last on either side, in both modes. For that
both sides are watched by their change counters only; in "manual" no content is moved until the user asks.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import logging
import sys
import time
from dataclasses import dataclass

from ..input import keyboard_control
from ..web_address import link_from_copied, site_of
from . import pc as pc_clipboard
from .pc import Content

log = logging.getLogger(__name__)

LIMIT_BYTES = 10 * 1024 * 1024
#: One look a second at this PC's own clipboard counter (a free system call). The PHONE is not asked on that clock when its helper pushes
#: every change (`clip_changed`, listener armed while this watch runs). A helper that cannot push (an older jar) is asked in "auto" once a
#: second; in "manual" it is asked when this PC copied (to note where it was) and before a paste, never on a timer.
TICK_S = 1.0
#: With the push live, the phone is also asked once a minute: insurance against a listener that stops being called.
SAFETY_S = 60.0
#: scrcpy's largest SET_CLIPBOARD text; anything longer goes to the phone as a file.
CONTROL_TEXT_BYTES = (1 << 18) - 14
#: A change on the phone this soon after our own write there (a typed "ş", a paste) is that write, not a copy.
OWN_WRITE_S = 1.5
#: A link is one short line; anything longer is not offered (and not looked at further).
LINK_BYTES = 4096


class ClipboardError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code                    # pc_empty | phone_empty | too_large | unavailable | no_link | failed


@dataclass
class Synced:
    direction: str                          # "to_phone" | "to_pc" | "offered" (mode "links": a link on the phone was offered, nothing was copied across)
    kind: str                               # "text" | "image"
    at: float
    # Where it came from and what it is — only what is safe to say: the phone app that was in front when it was copied (not for a button press,
    # which can fetch something copied long ago), and the SITE of an address (never the address, never any other content).
    package: str | None = None
    host: str | None = None


def _digest(content: Content) -> str:
    data = content.data.replace(b"\r\n", b"\n") if content.kind == "text" else content.data
    return hashlib.sha256(content.kind.encode() + data).hexdigest()


class ClipboardSync:
    def __init__(self, phone, events, mode_getter, *, pc=pc_clipboard, clock=time.monotonic, window_showing=None) -> None:
        self._phone, self._events, self._mode_getter, self._pc = phone, events, mode_getter, pc
        self._window_showing = window_showing or (lambda package, display_id: None)   # (package, phone display) → the open window's id
        self._clock = clock
        self.last: Synced | None = None
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None
        self._pc_seen: int | None = None        # None: not watching yet — what is there now is old, not "just copied"
        self._phone_seen: int | None = None
        self._digest: str | None = None         # what both sides hold, as far as we know
        self._newest = "pc"                     # the side copied on last; what Ctrl+V pastes
        self._own_write_at: float | None = None
        self._live = False                      # the phone pushes its clipboard changes (listener armed, we are subscribed)
        self._unsubscribe = None
        self._hint: int | None = None           # the stamp the phone pushed last, not looked at yet
        self._wake = asyncio.Event()
        self._asked_at = 0.0                    # when the phone was last asked for its stamp
        self._unsubscribe_daemon = None
        self._unsubscribe_focus = None
        self._focus: tuple[object, str] | None = None        # (phone display, package) in front now — said by the daemon
        self._copied_in: tuple[object, str] | None = None    # …and at the moment the phone said its clipboard changed

    # ------------------------------------------------------------------ on a button

    async def send(self) -> Synced:
        """PC → phone."""
        async with self._lock:
            return await self._send(manual=True)

    async def fetch(self) -> Synced:
        """Phone → PC."""
        async with self._lock:
            return await self._fetch(manual=True)

    async def pc_line(self) -> str:
        """The one line of text this PC's clipboard holds — read because the user asked ("Telefonda aç"), in either mode, and handed to the
        caller, never stored or logged. `no_link`: it holds more than one word, or something its owner marked private (a password
        manager): not looked at any further."""
        return self._one_line(await asyncio.to_thread(self._pc.read), empty="pc_empty")

    async def phone_line(self) -> str:
        """The same for the phone's clipboard — "PC'de aç": read now, because the user asked, in every mode (the phone's clipboard is
        otherwise only looked at when it changes, and only in "Bağlantı öner")."""
        self._require_phone()
        return self._one_line(await self._phone.read(), empty="phone_empty")

    @staticmethod
    def _one_line(content: Content, *, empty: str) -> str:
        if content.kind == "none":
            raise ClipboardError(empty)
        if content.kind != "text" or content.private or len(content.data) > 4096:
            raise ClipboardError("no_link")
        text = content.data.decode("utf-8", "replace").strip()
        if not text or any(ch.isspace() for ch in text):
            raise ClipboardError("no_link")
        return text

    def _require_phone(self) -> None:
        if not self._phone.supported():
            raise ClipboardError("unavailable")

    async def _send(self, *, manual: bool) -> Synced | None:
        self._require_phone()
        content = await asyncio.to_thread(self._pc.read)
        if content.kind == "none":
            if manual:
                raise ClipboardError("pc_empty")
            return None
        if content.private and not manual:
            return None
        if len(content.data) > LIMIT_BYTES:
            raise ClipboardError("too_large")
        digest = _digest(content)
        if not manual and digest == self._digest:
            return None                                      # the phone holds it already (we put it on the PC)
        self._phone_seen = await self._phone.write(content)
        return await self._done("to_phone", content, digest)

    async def _fetch(self, *, manual: bool) -> Synced | None:
        self._require_phone()
        content = await self._phone.read()
        if content.kind == "too_large":
            raise ClipboardError("too_large")
        if content.kind == "none":
            if manual:
                raise ClipboardError("phone_empty")
            return None
        if content.private and not manual:
            return None
        # One letter outside ASCII is OpenDeX's own typing (the phone is handed "ğ" through its clipboard), not a copy.
        if not manual and content.kind == "text" and len(content.data.decode("utf-8", "replace")) == 1 and content.data[0] > 127:
            return None
        if not manual:
            await self._offer(content)
        package = None if manual or self._copied_in is None else (self._copied_in[1] or None)
        host = self._host_of(content)
        digest = _digest(content)
        current = await asyncio.to_thread(self._pc.read)
        if current.kind != "none" and _digest(current) == digest:
            self._digest = digest                            # the PC holds it already: rewriting would drop its formats
            return None if not manual else await self._done("to_pc", content, digest, host=host)
        if content.kind == "text":
            await asyncio.to_thread(self._pc.write_text, content.data.decode("utf-8", "replace"))
        else:
            await asyncio.to_thread(self._pc.write_image, content.data)
        self._pc_seen = await self._pc_now()
        return await self._done("to_pc", content, digest, package=package, host=host)

    async def _pc_now(self) -> int:
        """This PC's clipboard counter. Windows answers at once; elsewhere the shell is asked, and one that does not answer would hold up
        the picture and the sound."""
        return self._pc.sequence() if sys.platform == "win32" else await asyncio.to_thread(self._pc.sequence)

    async def _suggest(self) -> None:
        """Mode "links": the phone's clipboard changed. It is read, looked at, and dropped; this PC's clipboard is not touched."""
        self._require_phone()
        content = await self._phone.read()
        if content.kind == "text" and len(content.data.decode("utf-8", "replace")) == 1 and content.data[0] > 127:
            return    # OpenDeX's own typing, not a copy
        offered = await self._offer(content)
        if offered:
            self.last = Synced("offered", "text", time.time(), package=offered[1], host=site_of(offered[0]))

    @staticmethod
    def _link_in(content: Content) -> str | None:
        """The one address `content` is (see web_address.link_from_copied), or None: private, a picture, a long text, a sentence."""
        if content.kind != "text" or content.private or len(content.data) > LINK_BYTES:
            return None
        return link_from_copied(content.data.decode("utf-8", "replace"))

    def _host_of(self, content: Content) -> str | None:
        """The site of the address that was copied, for the line that says what was last copied across; None for anything else."""
        url = self._link_in(content)
        return site_of(url) if url else None

    async def _offer(self, content: Content) -> tuple[str, str | None] | None:
        """If what was copied on the phone is ONE address (https, or a site written without it — "chatgpt.com"), say so — with the window of the app it was copied in, when that app has
        one — and return (address, app). Anything else (private, a picture, a sentence, a long text, http) is forgotten here and now; the address is never logged."""
        url = self._link_in(content)
        if url is None:
            return None
        display_id, package = self._copied_in if self._copied_in is not None else (None, None)
        window_id = self._window_showing(package, display_id) if package else None
        await self._events.emit("clipboard_link_copied", web_url=url, host=site_of(url), window_id=window_id, package=package or None)
        return url, (package or None)

    async def _done(self, direction: str, content: Content, digest: str, *, package: str | None = None, host: str | None = None) -> Synced:
        self._digest = digest
        self.last = Synced(direction, content.kind, time.time(), package=package, host=host)
        await self._events.emit("clipboard_synced", direction=direction, kind=content.kind)
        return self.last

    # ------------------------------------------------------------------ from the keyboard

    def typed(self) -> None:
        """The keyboard put one letter on the phone's clipboard: it no longer holds what was copied there."""
        self._own_write_at = self._clock()
        self._newest = "pc"

    def copying(self) -> None:
        """Ctrl+C / Ctrl+X went to the phone: its next change is a copy, however soon after a write of ours."""
        self._own_write_at = None

    async def paste(self, control) -> None:
        """Ctrl+V: this PC's clipboard when it was copied on last, else the phone's own."""
        async with self._lock:
            if self._phone.supported():
                try:
                    await self._look(transfer=await self._mode_getter() == "auto")
                except Exception as exc:  # noqa: BLE001 — a paste must still happen
                    log.debug("[clipboard] look before paste failed: %s", type(exc).__name__)
            if self._newest == "pc" and await self._paste_from_pc(control):
                return
            await keyboard_control.inject_key_press(control, keyboard_control.KEYCODE_PASTE)

    async def _paste_from_pc(self, control) -> bool:
        """True once pasted. False: the paste key is still to be pressed."""
        try:
            content = await asyncio.to_thread(self._pc.read)
        except OSError as exc:
            log.info("[clipboard] PC clipboard not read: %s", type(exc).__name__)
            return False
        if content.kind == "text" and len(content.data) <= CONTROL_TEXT_BYTES:
            text = content.data.decode("utf-8", "replace").replace("\r\n", "\n")
            self._own_write_at = self._clock()
            await control.send(keyboard_control.serialize_set_clipboard(text, paste=True))
            return True
        if content.kind in ("text", "image") and len(content.data) <= LIMIT_BYTES and self._phone.supported():
            try:
                self._phone_seen = await self._phone.write(content)
            except Exception as exc:  # noqa: BLE001
                log.info("[clipboard] not put on the phone: %s", type(exc).__name__)
        return False

    # ------------------------------------------------------------------ watching

    async def tick(self) -> None:
        """One look. The first look only notes what is there."""
        if not self._phone.supported():
            self._pc_seen = self._phone_seen = None
            self._disarm_local()
            return
        await self._arm()
        mode = await self._mode_getter()
        transfer, suggest = mode == "auto", mode == "links"
        async with self._lock:
            await self._look(transfer=transfer, suggest=suggest, ask_phone=(transfer or suggest) and not self._live)

    async def _arm(self) -> None:
        """Ask the phone's helper to say when its clipboard changes. Idempotent; a daemon that restarted lost its listener and is re-armed here."""
        if self._live or not self._phone.supports_events():
            return
        unsubscribe = self._phone.subscribe(self._on_phone_changed)
        try:
            pushing = await self._phone.watch(True)
        except Exception as exc:  # noqa: BLE001 — without push the phone is simply asked, as before
            log.debug("[clipboard] could not arm the phone's clip listener: %s", type(exc).__name__)
            pushing = False
        if pushing:
            self._live, self._unsubscribe, self._asked_at = True, unsubscribe, self._clock()
        else:
            unsubscribe()

    def _disarm_local(self) -> None:
        self._live = False
        self._hint = None
        if self._unsubscribe is not None:
            self._unsubscribe()
            self._unsubscribe = None

    async def _on_phone_changed(self, data: dict) -> None:
        """The phone's clipboard changed: its new stamp came with the news, so nothing is asked."""
        stamp = data.get("stamp")
        if isinstance(stamp, (int, float)):
            self._hint = int(stamp)
            self._copied_in = self._focus     # the app in front NOW is the one that copied (looked at a moment later)
            self._wake.set()

    async def _on_focus(self, display_id: object = 0, package: str = "", **_payload) -> None:
        """The daemon says which app is in front on which phone display."""
        self._focus = (display_id, package) if package else None

    async def _phone_stamp(self) -> int:
        """The stamp the phone pushed, else one call."""
        if self._hint is not None:
            stamp, self._hint = self._hint, None
            return stamp
        self._asked_at = self._clock()
        stamp, _sensitive = await self._phone.stamp()
        return stamp

    async def _look(self, *, transfer: bool, ask_phone: bool = True, suggest: bool = False) -> None:
        """The phone is looked at when it pushed news, when `ask_phone`, on the first look, once a minute while the push is live (insurance) and
        when this PC's clipboard changed (to note where the phone's was at that moment, which is what lets a later Ctrl+V tell which side was
        copied last). A paste looks with `ask_phone`."""
        pc_now = await self._pc_now()
        first = self._pc_seen is None or self._phone_seen is None
        # The insurance is for the automatic mode, where a missed change would go unsent. Manual moves nothing by itself and a paste
        # looks with `ask_phone` anyway, so there the phone is asked on no timer at all.
        due = (transfer or suggest) and self._live and self._clock() - self._asked_at >= SAFETY_S
        if not (first or ask_phone or due or self._hint is not None or pc_now != self._pc_seen):
            return
        phone_now = await self._phone_stamp()
        if first:
            self._pc_seen, self._phone_seen = pc_now, phone_now
            return
        # The newest copy wins; both changed within one look: the PC's (the user is at the PC).
        if pc_now != self._pc_seen:
            self._pc_seen, self._phone_seen = pc_now, phone_now
            self._newest = "pc"
            if transfer:
                await self._send(manual=False)
        elif phone_now != self._phone_seen:
            self._phone_seen = phone_now
            if self._own_write_at is not None and self._clock() - self._own_write_at < OWN_WRITE_S:
                return
            self._newest = "phone"
            if transfer:
                await self._fetch(manual=False)
            elif suggest:
                await self._suggest()

    async def _run(self) -> None:
        while True:
            try:
                await self.tick()
            except ClipboardError as exc:
                log.info("[clipboard] not synced: %s", exc.code)
            except Exception as exc:  # noqa: BLE001 — a dropped link must not end the watch
                log.debug("[clipboard] tick failed: %s", type(exc).__name__)
            # Wakes at once for a change the phone pushed; otherwise it is only this PC's own counter that is looked at, once a second.
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self._wake.wait(), TICK_S)
            self._wake.clear()

    async def _on_daemon_connected(self, **_payload) -> None:
        """A daemon greeted us. One that restarted between two looks has no listener (it starts with the watch off) while `_live` still
        says armed: forget it, and the next look arms the new one."""
        self._disarm_local()
        self._wake.set()

    def start(self) -> None:
        if self._unsubscribe_daemon is None and hasattr(self._events, "on"):
            self._unsubscribe_daemon = self._events.on("device_daemon_connected", self._on_daemon_connected)
        if self._unsubscribe_focus is None and hasattr(self._events, "on"):
            self._unsubscribe_focus = self._events.on("device_task_focused", self._on_focus)
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run(), name="clipboard-sync")

    async def stop(self) -> None:
        if self._live:
            with contextlib.suppress(Exception):
                await self._phone.watch(False)
        self._disarm_local()
        if self._unsubscribe_daemon is not None:
            self._unsubscribe_daemon()
            self._unsubscribe_daemon = None
        if self._unsubscribe_focus is not None:
            self._unsubscribe_focus()
            self._unsubscribe_focus = None
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None
