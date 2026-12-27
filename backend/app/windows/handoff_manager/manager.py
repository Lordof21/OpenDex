"""HandoffManager: its collaborators, the holds that pause detection, and the density helpers. The flows come from the mixins."""
from __future__ import annotations

import asyncio
import contextlib
import time
from typing import TYPE_CHECKING, Any
from collections.abc import Awaitable, Callable

from ...config import Settings
from ...device import android_shell
from ...device.adb import Adb
from ...events import EventBus
from ..display_ids import is_virtual_display_id, known_display_id
from ..playback_continuity import PlaybackContinuity

if TYPE_CHECKING:
    from ..window_manager import WindowSession

from .common import log


from .monitor import MonitorMixin
from .prelanding import PrelandingMixin
from .reclaim import ReclaimMixin
from .to_phone import ToPhoneMixin


class HandoffManager(PrelandingMixin, ToPhoneMixin, ReclaimMixin, MonitorMixin):
    def __init__(
        self,
        adb: Adb,
        settings: Settings,
        events: EventBus,
        sessions: dict[str, WindowSession],
        *,
        serial_getter: Callable[[], str | None],
        unfreeze_locked: Callable[[str], Awaitable[None]],
        daemon_client_getter: Callable[[], Any] | None = None,
        on_eco_member_on_phone: Callable[[str], None] | None = None,
        lock: asyncio.Lock | None = None,
        density: Any = None,
        resize_display: Callable[..., Awaitable[bool]] | None = None,
    ) -> None:
        self._adb = adb
        self._settings = settings
        self._events = events
        # density_reconciler.DensityReconciler: decides (and verifies) whether the app's PROCESS has to be reborn after
        # the density it lives under changed. None in tests that don't care.
        self._density = density
        # async (window_id, width, height, dpi, *, in_place_only) -> bool: resizes the window's virtual display (size and
        # density in ONE step) under the lock the caller already holds. False: it could not be done (nothing changed).
        # None in tests that don't care: the pre-landing then settles the density only, as it always did.
        self._resize_display = resize_display
        # SAME dict WindowManager owns — never copied, so a session opened,
        # closed, frozen or unfrozen after construction is seen here too.
        self._sessions = sessions
        self._serial_getter = serial_getter
        self._unfreeze_locked = unfreeze_locked
        self._daemon_client_getter = daemon_client_getter or (lambda: None)
        # A video that was playing when the app crossed displays is resumed where it stopped (playback_continuity.py).
        self._playback = PlaybackContinuity(
            lambda: self._daemon_client_getter() if callable(self._daemon_client_getter) else None,
            enabled=settings.PLAYBACK_CONTINUITY,
            deep_link=settings.PLAYBACK_DEEP_LINK,
        )
        # Eco Workspace üyeleri bu sınıfın handoff↔reclaim döngüsüne GİRMEZ: task'ları
        # paylaşımlı VD'de yaşar, defter kaydı EcoWorkspaceManager'dadır. Telefonda
        # göründüklerinde (Display 0 odak olayı / watchdog) yapılacak tek şey WindowManager'ın
        # kilit altında `TaskTeleporter.workspace_to_phone(already_on_phone=True)` çalıştırmasıdır
        #. Sync, fire-and-forget çağrı.
        self._on_eco_member_on_phone = on_eco_member_on_phone
        # WindowManager's lifecycle lock: work started from events (focus / watchdog) runs under it, like every
        # request-driven operation — never interleaved with a close/resize/reclaim.
        self._lock = lock
        # owner -> monotonic deadline (None: until released). Held by WindowManager while it deliberately moves apps (a
        # transport switch, a link-drop heal): what the watchdog / focus events / pump ends see then is OUR move, not
        # the user handing an app off. Per-owner so one owner letting go never lifts another's hold.
        self._holds: dict[str, float | None] = {}
        # Pencere bazında aktif geçiş kilidi (art arda hızlı geçişlerde race-condition koruması)
        self._active_transitions: set[str] = set()
        self._events.on("device_task_focused", self._on_device_task_focused)

    def hold(self, owner: str, *, lease_s: float | None = None) -> None:
        """Suspends handoff detection for `owner`. A hold that depends on someone else to release it (a link drop, lifted
        by its heal) takes a lease: it lapses by itself, so a heal that never comes cannot leave detection off."""
        self._holds[owner] = None if lease_s is None else time.monotonic() + lease_s

    def release(self, owner: str) -> None:
        self._holds.pop(owner, None)

    @property
    def paused(self) -> bool:
        now = time.monotonic()
        for owner, deadline in list(self._holds.items()):
            if deadline is not None and deadline <= now:
                del self._holds[owner]
        return any(not owner.startswith("pkg_") for owner in self._holds)

    def is_package_held(self, package: str) -> bool:
        """True if handoff detection is paused globally or specifically for `package`."""
        now = time.monotonic()
        for owner, deadline in list(self._holds.items()):
            if deadline is not None and deadline <= now:
                del self._holds[owner]
                continue
            if not owner.startswith("pkg_") or owner == f"pkg_{package}":
                return True
        return False

    def _locked(self):
        return self._lock if self._lock is not None else contextlib.nullcontext()

    @staticmethod
    def _resolve_display_id(session: WindowSession) -> str | None:
        """The window's virtual display as reported by its own scrcpy server — never guessed (see display_ids.py)."""
        return known_display_id(session)

    async def _set_density(self, disp_id: str | int | None, density: int, serial: str) -> bool:
        """True = the display now carries `density` (callers that must not act on a write that failed read it)."""
        if not is_virtual_display_id(disp_id):
            log.warning("⚠️ [VD DENSITY] Geçersiz disp_id=%s, density=%d uygulanamadı!", disp_id, density)
            return False
        try:
            path = await android_shell.set_display_density(
                self._adb, serial, disp_id, density, daemon=self._daemon_client_getter(),
            )
            log.info("🎯 [VD DENSITY] disp=%s dpi=%d uygulandı (%s)", disp_id, density, path)
            return True
        except Exception as exc:
            log.error("❌ [VD DENSITY HATASI] disp=%s dpi=%d: %s", disp_id, density, exc, exc_info=True)
            return False

    @property
    def playback(self) -> PlaybackContinuity:
        """The playback continuity this manager resumes a crossed app with (shared: the window open uses it too)."""
        return self._playback

    async def _density_bracket_open(
        self, pkg: str, from_dpi: int | None, to_dpi: int | None, *, lookback_s: float = 0.0,
    ) -> tuple[Any, float | None]:
        """(process snapshot, device-clock mark) taken right BEFORE the step that moves the app from ``from_dpi`` to
        ``to_dpi`` — (None, None) when the density provably does not change or there is no reconciler
        (density_reconciler.py). An unknown side (None: the phone's density could not be read) counts as a change: the
        reconciler then verifies whether the app really adapted instead of the bracket assuming it did."""
        if self._density is None or (from_dpi and to_dpi and from_dpi == to_dpi):
            return None, None
        before = await self._density.snapshot(pkg)
        return before, await self._density.mark(lookback_s=lookback_s)
