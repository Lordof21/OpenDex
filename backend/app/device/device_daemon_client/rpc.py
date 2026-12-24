"""DeviceDaemonClient, request/response: correlated RPC and the helpers every command is built on."""
from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    pass

from ...events import truncate_payload
from ...telemetry.adb_meter import meter as adb_meter
from .constants import (
    _LINE_BREAK_RE, _SHARE_READ_S, log,
)


class RpcMixin:
    # =========================================================================
    # Fast RPC Command Dispatcher (< 1ms execution)
    # =========================================================================
    async def _send_rpc_full(
        self, cmd_body: str, req_prefix: str, timeout: float = 3.5, *, quiet: bool = False, metered: bool = True
    ) -> dict[str, Any] | None:
        """Sends ``cmd_body`` prefixed with a fresh "#<req_id> " and awaits the
        daemon's correlated response, matched on that echoed-back req_id (see
        _dispatch_event's "req_id" branch) — never "whichever future is pending".
        ``req_prefix`` is only a label for the debug log on failure.

        ``quiet``: for high-volume or sensitive traffic (shell commands, telemetry polls). Neither the request body nor
        the reply is ever logged — only the label and the id, at debug level.

        ``metered``: counted as a daemon RPC on the phone-load meter. A shell command carried here is not: Adb.shell
        already counted it under what it does (dumpsys, am, wm …) — counting the carrier too showed every command twice.
        """
        if not self.is_connected or not self._writer:
            (log.debug if quiet else log.warning)(
                "[OpenDexDaemon:NOT_CONNECTED] Cannot send '%s', daemon socket is not connected", req_prefix
            )
            return None
        if _LINE_BREAK_RE.search(cmd_body):
            # A line break here IS a second command on the device (the daemon runs `shell`). Every caller validates
            # its arguments; this is the protocol-level guarantee for the ones that don't yet.
            log.error("[OpenDexDaemon:REJECTED] '%s' carries a line break — command dropped", req_prefix)
            return None

        if metered:
            name = cmd_body.split(None, 1)[0] if cmd_body.strip() else req_prefix
            adb_meter.record_rpc(name)
            log.debug("[RPC] %s", name)    # the name only (never the arguments): one line per call, like the "exec:" line of an adb command
        self._next_req_id += 1
        req_id = str(self._next_req_id)
        fut: asyncio.Future[dict[str, Any]] = asyncio.get_event_loop().create_future()
        self._pending_responses[req_id] = fut

        try:
            line = f"#{req_id} {cmd_body}\n"
            if quiet:
                log.debug("[OpenDexDaemon:SEND_RPC 📤] req_id=%s %s", req_id, req_prefix)
            else:
                log.info("[OpenDexDaemon:SEND_RPC 📤] req_id=%s cmd='%s'", req_id, cmd_body)
            self._writer.write(line.encode("utf-8"))
            await self._writer.drain()
            resp = await asyncio.wait_for(fut, timeout=timeout)
            if quiet:
                log.debug("[OpenDexDaemon:RECV_RPC 📥] req_id=%s %s", req_id, req_prefix)
            else:
                log.info("[OpenDexDaemon:RECV_RPC 📥] req_id=%s resp=%s", req_id, truncate_payload(resp, long_strings=False))
            return resp
        except asyncio.TimeoutError:
            log.warning(
                "[OpenDexDaemon:RPC_TIMEOUT ⚠️] %s timed out after %.1fs (req_id=%s%s)",
                req_prefix, timeout, req_id, "" if quiet else f" cmd='{cmd_body}'",
            )
            return None
        except Exception as exc:
            log.warning("[OpenDexDaemon:RPC_ERROR ❌] %s error: %s", req_prefix, exc)
            return None
        finally:
            self._pending_responses.pop(req_id, None)

    async def _send_rpc(self, cmd_body: str, req_prefix: str, timeout: float = 3.5) -> bool:
        """Sends ``cmd_body`` and awaits its boolean 'ok' status."""
        resp = await self._send_rpc_full(cmd_body, req_prefix, timeout=timeout)
        return bool(resp and resp.get("ok", False))

    async def _shared_read(self, cmd: str, label: str, **options: Any) -> tuple[dict[str, Any] | None, bool]:
        """(reply, whether THIS call asked the phone). Whoever asks while the same read is on its way, or within _SHARE_READ_S of
        its answer, gets that answer. A failed read is not kept, and a setter forgets them all (_command)."""
        entry = self._shared_reads.get(cmd)
        if entry is not None:
            reply, answered_at = entry
            if not reply.done():
                return await asyncio.shield(reply), False
            if self._clock() - answered_at < _SHARE_READ_S:
                return reply.result(), False
        entry = [asyncio.get_running_loop().create_future(), 0.0]
        self._shared_reads[cmd] = entry
        res: dict[str, Any] | None = None
        try:
            res = await self._send_rpc_full(cmd, label, **options)
            return res, True
        finally:
            entry[0].set_result(res)
            entry[1] = self._clock()
            if not (res and res.get("ok")) and self._shared_reads.get(cmd) is entry:
                del self._shared_reads[cmd]

    async def _fetch_cached(self, cmd: str, label: str, attr: str) -> dict[str, Any]:
        """A snapshot RPC that refreshes cache attribute `attr` on success and falls back to it otherwise
        (disconnected → no RPC at all)."""
        if not self.is_connected:
            return getattr(self, attr)
        res, asked = await self._shared_read(cmd, label)
        if not (res and res.get("ok")):
            return res or getattr(self, attr)
        if asked:
            setattr(self, attr, res)
        return getattr(self, attr)                 # a shared answer: the phone may have pushed something newer since

    async def _command(self, cmd: str, label: str) -> bool:
        """A setter RPC; quietly False while disconnected (UI toggles call these freely)."""
        if not self.is_connected:
            return False
        self._shared_reads.clear()
        try:
            return await self._send_rpc(cmd, label)
        finally:
            self._shared_reads.clear()             # a read that began before the change took hold must not answer the next one

    # ------------------------------------------------------------------ v1.2 reads (what used to be dumpsys/logcat/ps)

    async def _read(self, capability: str, cmd: str, timeout: float = 3.0) -> dict[str, Any] | None:
        """A read-only RPC: the reply when the daemon has `capability` and answered ok, else None (caller falls back)."""
        if not self.supports(capability):
            return None
        resp = await self._send_rpc_full(cmd, capability, timeout=timeout)
        return resp if resp and resp.get("ok") else None

    def _unavailable(self, capability: str, **extra: Any) -> dict[str, Any] | None:
        """The answer when `capability` cannot be asked for (no connection, or a jar from before it); None when it can."""
        if not self.is_connected:
            return {"ok": False, "error": "daemon_not_connected", **extra}
        if capability not in self.daemon_capabilities:
            return {"ok": False, "error": "daemon_too_old", **extra}
        return None
