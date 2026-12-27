"""Android Notification Service.

Two sources, one pipeline (``_apply``: new / updated / cleared events, dismissed-content memory, intent cache):

  * PUSH (normal): the on-device daemon is a system notification listener and pushes every post/removal
    (``notification_posted`` / ``notification_removed`` / ``notifications_update``). Nothing is polled and no `adb
    logcat` runs on the phone while it is live.
  * FALLBACK (no v1.2 daemon, or its listener was refused): `adb logcat` notification events trigger a debounced
    ``dumpsys notification --noredact`` refresh, plus a slow safety heartbeat.

The supervisor switches between them by itself when the daemon is gone for good — not for a moment (see ``push_live``).
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import time
from typing import Any
from collections.abc import Awaitable, Callable

from ..device.adb import Adb
from ..events import EventBus, cancel_and_wait
from ..schemas.notifications import NotificationCategory, RichNotificationItem
from . import notification_invoker
from .notification_parser import notifications_from_daemon, parse_dumpsys_notifications, post_time_label

log = logging.getLogger(__name__)


def _content_shape(item: Any) -> str:
    """What a log line may say about a notification: its SHAPE, never its words. Titles and texts carry message
    bodies and one-time codes, and the log files persist on disk (10 MB × 5)."""
    return f"başlık={len(item.title or '')} metin={len(item.text or '')} karakter"

# `adb logcat` filters: notification lifecycle events (trigger a debounced dumpsys refresh) and activity starts / shade
# taps (log what a notification click actually opened).
_NOTIFICATION_EVENTS_LOGCAT = (
    "-T", "1", "-b", "events", "-v", "tag",
    "notification_enqueue:I", "notification_canceled:I", "notification_cancel_all:I", "*:S",
)
_ACTIVITY_LOGCAT = ("-T", "1", "-s", "ActivityTaskManager:I", "StatusBar:I")


def _phone_dismissed(reply: str) -> bool:
    """Whether the helper's answer to `clear` says the notification is gone. `ok` only says the helper ran: what was done
    is in `cleared` (the listener, which looks) or `sbCleared` (the status-bar call, made without a listener)."""
    try:
        data = json.loads(reply)
    except ValueError:
        return False
    if not isinstance(data, dict) or not data.get("ok"):
        return False
    return data.get("cleared", data.get("sbCleared", True)) is not False


async def _kill(proc: asyncio.subprocess.Process | None) -> None:
    if proc is not None:
        with contextlib.suppress(Exception):
            proc.kill()
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(proc.wait(), timeout=0.8)


class NotificationSupervisor:
    """Notification mirror: daemon push when live, debounced logcat + dumpsys otherwise (see module docstring)."""

    DEBOUNCE_INTERVAL_S = 0.180  # 180ms sliding window prevents dumpsys storms
    # Fallback only. logcat events already trigger a refresh within ~0.2 s; this merely catches a dropped stream.
    HEARTBEAT_S = 10.0
    PUSH_RECHECK_S = 60.0  # safety net only: an idle loop waits for a wake-up (_wake_idle), not for a short timer
    # How long a daemon that VANISHED is waited for before dumpsys takes over. The phone's adbd restarts on a screen
    # lock / USB cable change and takes the daemon with it; the client has a new one up in ~2 s.
    PUSH_GRACE_S = 20.0
    ECHO_S = 5.0    # how long a reply waits for the messaging app to show it

    def __init__(self, adb: Adb, event_bus: EventBus, poll_interval_s: float = 10.0) -> None:
        self._adb = adb
        self._events = event_bus
        self._poll_interval_s = poll_interval_s
        self._daemon: Any = None
        self._raw: dict[str, dict[str, Any]] = {}  # push mode: the listener's items by Android key
        self._apply_lock = asyncio.Lock()
        self._mode_logged: str | None = None  # "push" / "fallback": each switch is logged once
        self._push_lost_at: float | None = None  # when the daemon was first seen gone (None while it is live)
        self._notifications: dict[str, RichNotificationItem] = {}
        self._serial: str | None = None
        self._task: asyncio.Task[None] | None = None
        self._poll_task: asyncio.Task[None] | None = None
        self._logcat_proc: asyncio.subprocess.Process | None = None
        self._activity_task: asyncio.Task[None] | None = None
        self._activity_logcat_proc: asyncio.subprocess.Process | None = None
        self._window_manager = None
        self._dismissed_signatures: dict[str, str] = {}  # notification_id -> content_signature hash
        self._initial_sync_done = False  # the first refresh doesn't log every existing notification as "new"
        # The source ("push" / "dumpsys") whose full list has been applied for this phone. What that source reports afterwards
        # is new (`fresh` on the events); anything before it, and the first list of another source, was already in the shade.
        self._baseline: str | None = None
        # What the loops that idle while the daemon pushes wait on. Replaced by a fresh one at every wake-up so that several
        # waiters all see it. Set when a snapshot arrives, the daemon is lost, or a phone is bound.
        self._mode_wake = asyncio.Event()
        self._echoes: set[tuple[str, asyncio.Event]] = set()    # (Android key, set at its next post or removal), one per reply on its way

        # Debounce control
        self._refresh_task: asyncio.Task[None] | None = None
        self._has_pending_refresh: bool = False

        # Package the user most recently navigated to via a notification
        # click — lets the activity logcat stream promote its log lines
        # about it from DEBUG to INFO.
        self._last_nav_target_pkg: str | None = None

    def set_window_manager(self, window_manager: Any) -> None:
        """Injects WindowManager reference for active window correlation."""
        self._window_manager = window_manager

    def attach_daemon(self, daemon: Any) -> None:
        """Subscribes to the daemon's notification pushes (see DeviceDaemonClient.subscribe)."""
        self._daemon = daemon
        daemon.subscribe("notifications_update", self._on_daemon_snapshot)
        daemon.subscribe("notification_posted", self._on_daemon_posted)
        daemon.subscribe("notification_removed", self._on_daemon_removed)
        daemon.subscribe("daemon_lost", lambda _data: self._wake_idle())

    @property
    def push_live(self) -> bool:
        """The daemon's listener is delivering notifications: no logcat stream, no heartbeat, no dumpsys.

        A daemon that was our source and VANISHES still counts as live for PUSH_GRACE_S. Switching to dumpsys for those
        seconds re-lists the whole shade under keys of its own (a dumpsys item and the daemon's item of the same
        notification do not share a key), and the UI shows every notification as a new message — once going, once coming
        back. The new daemon's greeting carries a full snapshot in the old key space, which reconciles without a sound."""
        if self._daemon is None:
            return False
        if getattr(self._daemon, "notification_push", False):
            self._push_lost_at = None
            return True
        if self._mode_logged != "push":
            return False
        now = time.monotonic()
        if self._push_lost_at is None:
            self._push_lost_at = now
        return now - self._push_lost_at < self.PUSH_GRACE_S

    def _daemon_pushing(self) -> bool:
        """The daemon is connected with its listener open right now (``push_live`` is also true while it is on its way back)."""
        return self._daemon is not None and bool(getattr(self._daemon, "notification_push", False))

    @property
    def source(self) -> str:
        return "daemon" if self.push_live else "dumpsys"

    def _wake_idle(self) -> None:
        woken, self._mode_wake = self._mode_wake, asyncio.Event()
        woken.set()

    async def _idle_until_mode_change(self) -> None:
        """Sleeps while the daemon pushes: until the push state changes (a snapshot, the daemon lost, a phone bound), or — for
        a daemon that vanished — until its grace runs out; PUSH_RECHECK_S is only the safety net. No short timer wakes this."""
        timeout = self.PUSH_RECHECK_S
        if self._push_lost_at is not None:
            timeout = min(timeout, max(0.05, self.PUSH_GRACE_S - (time.monotonic() - self._push_lost_at) + 0.05))
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(self._mode_wake.wait(), timeout)

    def start(self, serial: str) -> None:
        self._serial = serial
        self._wake_idle()
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._logcat_stream_loop())
        if self._poll_task is None or self._poll_task.done():
            self._poll_task = asyncio.create_task(self._poll_heartbeat_loop())
        if self._activity_task is None or self._activity_task.done():
            self._activity_task = asyncio.create_task(self._activity_logcat_stream_loop())

    async def stop(self, clear_cache: bool = True) -> None:
        """Bildirim dinleme süreçlerini durdurur.

        Args:
            clear_cache: True ise tüm hafızayı temizler (cihaz tamamen koptuğunda).
                         False ise bildirim önbelleğini korur (Wi-Fi <-> USB handover).
        """
        for task in (self._task, self._poll_task, self._activity_task):
            await cancel_and_wait(task)
        self._task = self._poll_task = self._activity_task = None
        await self._stop_logcat_streams()

        self._push_lost_at = None
        if clear_cache:
            self._notifications.clear()
            self._dismissed_signatures.clear()
            self._raw.clear()
            self._baseline = None
            self._mode_logged = None  # a new device is nothing to wait for: its first source is chosen afresh
            log.debug("[NotificationService] Bildirim onbellegi temizlendi.")
        else:
            log.info("[NotificationService] Handover: Bildirim onbellegi korundu (Duplicate Toast onlendi).")

    @staticmethod
    def _content_signature(item: RichNotificationItem) -> str:
        """What the user dismissed: the notification's CONTENT. Deliberately no time field — `post_time` is a relative
        label re-computed on every parse ("şimdi" → "1 dk önce"), so a dismissed ongoing notification (or one whose
        phone-side clear failed) came back as "new message" a minute later. A genuinely new message under the same
        key changes the text and is still delivered."""
        return hashlib.md5(f"{item.title}\x1f{item.text}\x1f{item.big_text or ''}".encode(), usedforsecurity=False).hexdigest()[:12]

    def _open_window_ids(self) -> dict[str, str]:
        """package -> window_id of every open DeX window."""
        if not self._window_manager:
            return {}
        return {win.package: win.window_id for win in self._window_manager.list_windows()}

    def get_notification(self, nid: str) -> RichNotificationItem | None:
        return self._notifications.get(nid)

    def find_by_android_key(self, android_key: str) -> RichNotificationItem | None:
        """Looks up a live notification by its Android system key rather
        than our own id — used when a click only carries the OS-level key."""
        for item in self._notifications.values():
            if item.android_key == android_key:
                return item
        return None

    def find_by_package(self, package: str) -> RichNotificationItem | None:
        """First live notification for a package — a last-resort match when
        neither an id nor an android_key is available."""
        for item in self._notifications.values():
            if item.package == package:
                return item
        return None

    def set_nav_target_package(self, package: str) -> None:
        """Records the package the user just navigated to via a notification
        click (see ``_last_nav_target_pkg``'s use in the activity logcat stream)."""
        self._last_nav_target_pkg = package

    def get_notifications(self) -> list[dict[str, Any]]:
        """Returns all active notifications, annotating them with open window IDs."""
        open_windows = self._open_window_ids()
        result = []
        for n in self._notifications.values():
            if n.timestamp:
                n.post_time = post_time_label(n.timestamp)
            item_dict = n.to_dict()
            item_dict["active_window_id"] = open_windows.get(n.package)
            result.append(item_dict)
        return result

    async def mark_read(self, notification_id: str) -> bool:
        """Marks an individual notification as read in OpenDeX without removing it from history."""
        item = self._notifications.get(notification_id)
        if item:
            item.read = True
            log.info("📖 [BİLDİRİM OKUNDU İŞARETLENDİ ✅] [%s] id=%s", item.app_name, notification_id)
            await self._events.emit("notification_updated", **item.to_dict())
            return True
        return False

    async def dismiss_notification(self, notification_id: str) -> bool:
        """Dismisses an individual notification on OpenDeX UI and native Android status bar."""
        item = self._notifications.pop(notification_id, None)
        if not item:
            for k, it in list(self._notifications.items()):
                if it.android_key == notification_id:
                    item = self._notifications.pop(k)
                    notification_id = k
                    break

        if item:
            # Store exact content signature so this specific message stays dismissed,
            # but any new incoming message or text update under the same key will be delivered!
            self._dismissed_signatures[notification_id] = self._content_signature(item)
            log.info("🗑️ [BİLDİRİM KAPATILDI ❌] [%s] id=%s key=%s", item.app_name, notification_id, item.android_key)

            # Dismiss natively on Android phone via IStatusBarService & INotificationManager
            if self._serial and item.android_key:
                try:
                    out = await notification_invoker.clear(self._adb, self._serial, item.android_key, item.package)
                    if _phone_dismissed(out):
                        log.info("📱 [TELEFONDA SİLİNDİ 🗑️] [%s] key=%s result=%s", item.app_name, item.android_key, out)
                    else:
                        log.warning("📱 [TELEFON BİLDİRİMİ SİLMEDİ ⚠️] [%s] key=%s result=%s", item.app_name, item.android_key, out)
                except Exception as exc:
                    log.warning("📱 [TELEFONDA SİLME BAŞARISIZ ⚠️] [%s] id=%s hata: %s", item.app_name, notification_id, exc)

            await self._events.emit("notification_cleared", id=notification_id)
            return True
        return False

    async def reply(self, item: RichNotificationItem, text: str, number: str) -> str:
        """Answers in writing: "sent" once the messaging app has renewed or removed its notification, "handed" when it has the
        text but showed nothing yet, "unknown" when the result was lost, else why it was not sent.

        Any renewal counts. That it is another message of the same chat cannot be told apart, and does no harm."""
        echo = item.android_key, asyncio.Event()
        self._echoes.add(echo)
        try:
            problem = await notification_invoker.reply(item.android_key, item.shortcut or "", item.conversation, text, number)
            if problem is None:
                with contextlib.suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(echo[1].wait(), self.ECHO_S)
            result = problem or ("sent" if echo[1].is_set() else "handed")
        finally:
            self._echoes.discard(echo)
        log.info("💬 [YANIT] [%s] %d karakter: %s", item.app_name, len(text), result)
        return result

    def _heard(self, android_key: str) -> None:
        for key, echo in self._echoes:
            if key == android_key:
                echo.set()

    async def clear_all(self) -> None:
        """Clears all clearable notifications on OpenDeX UI and native Android status bar."""
        items = list(self._notifications.values())
        keys = list(self._notifications.keys())
        for it in items:
            self._dismissed_signatures[it.id] = self._content_signature(it)
        self._notifications.clear()

        # Clear natively on Android phone via IStatusBarService & INotificationManager
        if self._serial:
            try:
                out = await notification_invoker.clear_all(self._adb, self._serial, (it.package for it in items))
                log.info("📱 [TÜMÜ TELEFONDA TEMİZLENDİ 🧹] result=%s", out)
            except Exception as exc:
                log.warning("📱 [TÜMÜ TELEFONDA TEMİZLEME BAŞARISIZ ⚠️] hata: %s", exc)

        for nid in keys:
            await self._events.emit("notification_cleared", id=nid)
        log.info("🧹 [TÜM BİLDİRİMLER TEMİZLENDİ] Toplam %d bildirim kaldırıldı.", len(keys))

    # ------------------------------------------------------------------ live streams

    def _trigger_debounced_refresh(self) -> None:
        """Trailing-edge debouncer: aggregates bursts into clean dumpsys calls."""
        if self._refresh_task and not self._refresh_task.done():
            self._has_pending_refresh = True
            return
        self._has_pending_refresh = False
        self._refresh_task = asyncio.create_task(self._do_debounced_refresh())

    async def _do_debounced_refresh(self) -> None:
        while True:
            self._has_pending_refresh = False
            await asyncio.sleep(self.DEBOUNCE_INTERVAL_S)
            await self._refresh_notifications()
            if not self._has_pending_refresh:
                break

    async def _follow_logcat(
        self, proc_attr: str, logcat_args: tuple[str, ...], on_line: Callable[[str], Awaitable[None] | None],
    ) -> None:
        """Runs `adb logcat <logcat_args>` for the bound device and hands every line to `on_line`; restarts the stream
        whenever it ends or breaks (device replug, adb restart) until the task is cancelled. The process is kept on
        `self.<proc_attr>` so stop() can kill it."""
        while True:
            try:
                if not self._serial or self.push_live:
                    # No device, or the daemon pushes: no `logcat` process on the phone at all.
                    await self._idle_until_mode_change()
                    continue
                if self._mode_logged != "fallback":
                    self._mode_logged = "fallback"
                    log.info("[NotificationService] daemon bildirim dinleyicisi yok — logcat + dumpsys yedek yolu")
                proc = await self._adb.spawn_logcat(*logcat_args, serial=self._serial)
                setattr(self, proc_attr, proc)
                log.debug("logcat stream %s started for %s", proc_attr, self._serial)
                assert proc.stdout is not None
                while True:
                    try:
                        line_bytes = await proc.stdout.readline()
                    except Exception:
                        break
                    if not line_bytes:
                        break
                    result = on_line(line_bytes.decode("utf-8", errors="replace").strip())
                    if result is not None:
                        await result
                # The stream ended: don't respawn `adb logcat` in a tight loop while the device is gone.
                await asyncio.sleep(1)
            except asyncio.CancelledError:
                break
            except Exception as err:
                log.debug("logcat stream %s error: %s", proc_attr, err)
                await asyncio.sleep(3)

    def _on_notification_event(self, line: str) -> None:
        if line and not line.startswith("---"):
            self._trigger_debounced_refresh()

    def _on_activity_event(self, line: str) -> None:
        if "START u0 {" in line:
            content = line[line.index("START u0 {"):]
            # Only OpenDeX windows and the last notification target at INFO; unrelated background starts at DEBUG.
            open_pkgs = set(self._open_window_ids())
            recent_target = self._last_nav_target_pkg
            if any(p in content for p in open_pkgs) or (recent_target and recent_target in content):
                log.info("📱 [TELEFONDA ETKİNLİK BAŞLATILDI 🚀] %s", content)
            else:
                log.debug("📱 [TELEFONDA ETKİNLİK BAŞLATILDI] %s", content)
        elif "onNotificationClick" in line:
            log.info("📱 [TELEFONDA BİLDİRİME DOKUNULDU 👆] %s", line)

    async def _stop_logcat_streams(self) -> None:
        for proc in (self._logcat_proc, self._activity_logcat_proc):
            await _kill(proc)
        self._logcat_proc = self._activity_logcat_proc = None

    async def _daemon_settled(self) -> None:
        """The daemon's push replaces dumpsys and logcat, so those start only after the daemon had its chance (the startup
        window of DeviceDaemonClient). Polling first made the phone work twice, and the second source's rendering of the
        same notification differs a little from the first's, which the UI showed as new messages."""
        if self._daemon is not None and self._serial:
            await self._daemon.wait_ready(self._serial)

    async def _logcat_stream_loop(self) -> None:
        """Fallback notification events: every enqueue/cancel triggers a debounced dumpsys refresh."""
        await self._daemon_settled()
        try:
            if self._serial:
                await self._refresh_notifications()
        except Exception as err:
            log.debug("initial notification refresh error: %s", err)
        await self._follow_logcat("_logcat_proc", _NOTIFICATION_EVENTS_LOGCAT, self._on_notification_event)

    async def _activity_logcat_stream_loop(self) -> None:
        """Tracks what opens when notifications are tapped (ActivityTaskManager & StatusBar) — a diagnostic of the
        fallback mode only; with the daemon live, task focus changes arrive as its events instead."""
        await self._daemon_settled()
        await self._follow_logcat("_activity_logcat_proc", _ACTIVITY_LOGCAT, self._on_activity_event)

    async def _poll_heartbeat_loop(self) -> None:
        """Safety net: a full `dumpsys notification` every ``poll_interval_s`` catches whatever the logcat stream
        dropped. Idle while the daemon's push listener is live."""
        await self._daemon_settled()
        while True:
            try:
                if self.push_live:
                    await self._idle_until_mode_change()    # nothing to catch: the push is the source
                else:
                    await asyncio.sleep(self._poll_interval_s)
                if self._serial and not self.push_live:
                    await self._refresh_notifications()
            except asyncio.CancelledError:
                break
            except Exception as err:
                log.debug("notification poll heartbeat error: %s", err)
                await asyncio.sleep(3)

    # ------------------------------------------------------------------ daemon push

    async def _on_daemon_snapshot(self, data: dict[str, Any]) -> None:
        """notifications_update: the listener's whole list (on connect, and on request)."""
        self._wake_idle()
        if not self._serial or not data.get("ok"):
            if not data.get("ok"):
                log.warning("[NotificationService] daemon bildirim dinleyicisi yok (%s) — dumpsys yoluna geçildi",
                            data.get("error"))
            return
        items = [it for it in data.get("items") or [] if isinstance(it, dict) and it.get("key")]
        self._raw = {it["key"]: it for it in items}
        self._push_lost_at = None
        # Push is live from now on: the fallback's `logcat` processes on the phone are no longer needed.
        await self._stop_logcat_streams()
        if self._mode_logged != "push":
            self._mode_logged = "push"
            log.info("[NotificationService] bildirimler daemon'dan anlık alınıyor (%d aktif) — dumpsys/logcat yoklaması "
                     "kapalı", len(items))
        await self._apply(notifications_from_daemon(self._raw.values()), full="push")

    async def _on_daemon_posted(self, data: dict[str, Any]) -> None:
        item = data.get("item")
        if not self._serial or not isinstance(item, dict) or not item.get("key"):
            return
        self._raw[item["key"]] = item
        self._heard(item["key"])
        await self._apply(notifications_from_daemon(self._raw.values()), source="push")

    async def _on_daemon_removed(self, data: dict[str, Any]) -> None:
        key = data.get("key")
        if not self._serial or not key or self._raw.pop(key, None) is None:
            return
        self._heard(key)
        await self._apply(notifications_from_daemon(self._raw.values()), source="push")

    # ------------------------------------------------------------------ one pipeline for both sources

    async def _refresh_notifications(self) -> None:
        """A full re-sync: the daemon's list when its listener is live, `dumpsys notification` otherwise."""
        if not self._serial:
            return
        if self.push_live:
            if not self._daemon_pushing():
                return  # the daemon is on its way back: its greeting re-lists everything (see push_live)
            resp = await self._daemon.notifications_list()
            if resp is not None:
                items = [it for it in resp.get("items") or [] if isinstance(it, dict) and it.get("key")]
                self._raw = {it["key"]: it for it in items}
                await self._apply(notifications_from_daemon(self._raw.values()), full="push")
                return
        out = await self._adb.shell("dumpsys notification --noredact", serial=self._serial)
        # An empty answer is a read that failed, not an empty shade: it must not become the baseline.
        await self._apply(parse_dumpsys_notifications(out), full="dumpsys" if out and out.strip() else None, source="dumpsys")

    async def _apply(self, parsed: dict[str, RichNotificationItem], *, full: str | None = None, source: str | None = None) -> None:
        """`full`: `parsed` is a whole list read from this source. `source`: where a single change came from."""
        async with self._apply_lock:
            fresh = self._baseline is not None and self._baseline == (full or source)
            await self._apply_locked(parsed, fresh)
            if full:
                self._baseline = full

    @staticmethod
    def _face(item: RichNotificationItem) -> tuple[Any, ...]:
        """What the page shows of a notification: a change of any of it is an update."""
        return (item.title, item.text, item.kind, item.progress, item.can_reply, item.conversation)

    async def _apply_locked(self, parsed: dict[str, RichNotificationItem], fresh: bool) -> None:
        open_windows = self._open_window_ids()
        existing_keys = set(self._notifications.keys())

        # New or updated notifications (Strict LIFO ordering: emitted as they arrive/update)
        for key, new_item in parsed.items():
            # Check if user dismissed this exact notification content
            if key in self._dismissed_signatures:
                if self._dismissed_signatures[key] == self._content_signature(new_item):
                    continue  # same content the user already dismissed
                # New message arrived under the same notification key! Unmask it!
                self._dismissed_signatures.pop(key, None)
                log.info("📩 [YENİ MESAJ GELDİ 🌟] [%s] Yeni içerik algılandı (%d karakter)", new_item.app_name, len(new_item.text or ""))

            new_item.active_window_id = open_windows.get(new_item.package)
            existing = self._notifications.get(key)
            if existing is not None and (existing.title, existing.text) == (new_item.title, new_item.text):
                new_item.read = existing.read      # the same notification parsed again stays read
            self._notifications[key] = new_item  # also refreshes the age label of an unchanged item
            if existing is None:
                if self._initial_sync_done:
                    log.info("✨ [BİLDİRİM 🔔] [%s] %s", new_item.app_name, _content_shape(new_item))
                await self._events.emit("notification_received", **new_item.to_dict(), fresh=fresh)
            elif self._face(existing) != self._face(new_item):
                if new_item.category == NotificationCategory.MEDIA:
                    log.info("🎵 [MEDYA DURUMU GÜNCELLENDİ] [%s] %s", new_item.app_name, _content_shape(new_item))
                elif new_item.progress and (existing.title, existing.text) == (new_item.title, new_item.text):
                    log.debug("[BİLDİRİM İLERLEME] [%s] %s", new_item.app_name, new_item.progress)
                else:
                    log.info(
                        "🔄 [BİLDİRİM GÜNCELLENDİ 💬] [%s] %s (Zaman: %s)",
                        new_item.app_name, _content_shape(new_item), new_item.post_time,
                    )
                await self._events.emit("notification_updated", **new_item.to_dict(), fresh=fresh)

        self._initial_sync_done = True

        # Removed notifications (Bidirectional sync: dismissed on phone -> cleared on PC)
        for key in existing_keys - set(parsed.keys()):
            self._dismissed_signatures.pop(key, None)
            old_item = self._notifications.pop(key, None)
            log.info("🗑️ [BİLDİRİM TELEFONDA SİLİNDİ] [%s] id=%s", old_item.app_name if old_item else key, key)
            await self._events.emit("notification_cleared", id=key)

