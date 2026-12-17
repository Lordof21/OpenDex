"""DeviceDaemonClient, the device shell (Adb's first stop) and the file-system RPC."""
from __future__ import annotations

import asyncio
import binascii
import zlib
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    pass

from ..adb import ShellOutcome
from .constants import (
    _SHELL_REPLY_GRACE_S, _SHELL_SUSPEND_MAX_S,
    _SHELL_SUSPEND_S, _shell_log_limiter, log,
)
from .wire import _decode_shell_output, shell_request


class ShellMixin:
    # ------------------------------------------------------------------ device shell: Adb's first stop

    def serves(self, serial: str) -> bool:
        """The daemon is connected and bound to `serial` (it only ever speaks for the one device it runs on)."""
        return self._serial == serial and self.is_connected

    def serves_shell(self, serial: str) -> bool:
        """True when a shell command for `serial` can go through the daemon now: it is bound to that device, greeted
        us, offers `shell` (a token-started daemon of a current jar), and has not just lost a reply."""
        return self.serves(serial) and self.supports("shell") and self._clock() >= self._shell_suspended_until

    def coming_for(self, serial: str) -> bool:
        """Started for `serial` but not connected (yet / again): the start-up spawn or the supervisor's reconnect is
        under way. Shell commands for that phone wait for it (wait_shell) instead of starting adb processes."""
        return self._running and self._serial == serial and not self.is_connected

    async def wait_shell(self, serial: str, timeout_s: float) -> bool:
        """True once a shell command for `serial` can go through the daemon — waiting at most `timeout_s`, and only
        while the daemon is coming for that phone. False at once when it is not (no session, another phone, a daemon
        that just lost a reply: that one is known to be silent, adb answers now)."""
        deadline = self._clock() + max(0.0, timeout_s)
        while not self.serves_shell(serial):
            if not self.coming_for(serial) or self._clock() >= deadline:
                return False
            await asyncio.sleep(0.05)
        return True

    async def run_shell(self, command: str, *, timeout_s: float, binary: bool = False) -> ShellOutcome | None:
        """Runs `command` on the phone through the daemon (``sh -c``, stdin closed, stdout and stderr apart), the way
        `adb shell` would, and returns what happened — or None when the daemon did not take it, in which case NOTHING is
        known to have run and the caller uses adb: not connected / no `shell`, the command too large to carry, the
        daemon saturated ("busy"), its output too large for one reply, or the answer lost (daemon crashed mid-command,
        link gone, daemon not answering). A command that runs at all but fails or times out is NOT None: that is the
        command's verdict, and rerunning it through adb would only repeat it.

        A lost answer means the command may or may not have run, so the adb rerun is at-least-once: acceptable because
        it only happens when the daemon died or hung, and the same caller would otherwise be left with nothing.

        Neither the command (it may hold a secret) nor the output is ever logged — see `_send_rpc_full(quiet=True)`."""
        body = shell_request(command, timeout_s, binary)
        if body is None or not self.supports("shell"):
            return None
        resp = await self._send_rpc_full(
            body, "shell", timeout=timeout_s + _SHELL_REPLY_GRACE_S, quiet=True, metered=False,
        )
        if resp is None:
            # Still connected but this reply did not come: is the daemon silent, or was only this command slow? A ping
            # tells (it does not queue behind a shell command). Only a silent daemon sends the next commands to adb —
            # one slow command used to divert EVERY command for 5 s (2026-10-27 19:24: settings and pkill over adb).
            if self.is_connected and await self.ping() is None:
                self._suspend_shell()
            return None
        self._shell_losses = 0
        self._shell_suspended_until = 0.0
        return self._shell_outcome(resp)

    def _suspend_shell(self) -> None:
        self._shell_losses += 1
        pause = min(_SHELL_SUSPEND_S * 2 ** (self._shell_losses - 1), _SHELL_SUSPEND_MAX_S)
        self._shell_suspended_until = self._clock() + pause
        if _shell_log_limiter.should_log("shell_suspended"):
            log.warning("⚠️ [OpenDexDaemon] A shell reply was lost — shell commands use adb for the next %.0f s.", pause)

    def _shell_outcome(self, resp: dict[str, Any]) -> ShellOutcome | None:
        if resp.get("type") != "shell_result":
            if _shell_log_limiter.should_log("shell_unexpected"):
                log.warning("[OpenDexDaemon] Unexpected answer to a shell command: %r", resp.get("type"))
            return None
        if not resp.get("ok"):
            reason = resp.get("error", "unknown")
            # busy / too_large are the daemon doing its job (the command goes to adb); the others are not expected.
            if reason in ("busy", "too_large"):
                log.debug("[OpenDexDaemon:SHELL] not taken: %s", reason)
            elif _shell_log_limiter.should_log(f"shell_refused_{reason}"):
                log.warning("[OpenDexDaemon] The daemon refused a shell command: %s (%s)", reason, resp.get("detail", ""))
            return None
        try:
            return ShellOutcome(
                exit_code=int(resp["exit"]),
                stdout=_decode_shell_output(resp.get("enc"), resp.get("out", "")),
                stderr=str(resp.get("err", "")).encode("utf-8"),
                timed_out=bool(resp.get("timed_out")),
            )
        except (KeyError, TypeError, ValueError, binascii.Error, zlib.error) as exc:
            if _shell_log_limiter.should_log("shell_malformed"):
                log.warning("[OpenDexDaemon] Malformed shell answer (%s: %s) — using adb", type(exc).__name__, exc)
            return None

    async def fs_rpc(self, line: str, *, timeout: float = 8.0) -> dict[str, Any] | None:
        """One `fs_*` request line (built and validated by app/fs/daemon_wire.py: every path is base64) and the daemon's
        reply; None when the daemon cannot take it (not connected, no `fs` capability, no answer) — the caller then uses
        the slower path that always works. Neither the request (it holds paths) nor the reply is ever logged."""
        if not self.supports("fs"):
            return None
        return await self._send_rpc_full(line, "fs", timeout=timeout, quiet=True)
