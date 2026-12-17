"""Values on the daemon's wire: the shell request line, a shell reply's bytes, ids and flags."""
from __future__ import annotations

import base64
import zlib
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    pass

from .constants import (
    _SHELL_MAX_COMMAND_BYTES, _SHELL_MAX_OUTPUT_BYTES,
)


def _payload(data: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in data.items() if k != "type"}


def _flag(value: bool) -> str:
    return "true" if value else "false"


def shell_request(command: str, timeout_s: float, binary: bool) -> str | None:
    """The daemon's ``shell <timeout_ms> <t|b> <base64(command)>`` line (without the "#<id> " prefix), or None when the
    command cannot be carried (empty, not encodable, over the daemon's size limit) and must go to adb. The command is
    base64: it is an arbitrary shell line (quotes, ``;``, newlines, a passphrase) on a line-based protocol."""
    try:
        raw = command.encode("utf-8")
    except UnicodeEncodeError:
        return None
    if not raw or len(raw) > _SHELL_MAX_COMMAND_BYTES:
        return None
    return f"shell {max(1, int(timeout_s * 1000))} {'b' if binary else 't'} {base64.b64encode(raw).decode('ascii')}"


def _decode_shell_output(enc: object, out: object) -> bytes:
    """The bytes a `shell_result` carries: ``plain`` (UTF-8 text), ``b64`` (bytes) or ``gz`` (gzip of the bytes, base64).
    Inflation is bounded — a reply may not expand beyond what the daemon itself is allowed to produce."""
    if not isinstance(out, str):
        raise ValueError("output is not text")
    if enc == "plain":
        return out.encode("utf-8")
    if enc == "b64":
        return base64.b64decode(out, validate=True)
    if enc == "gz":
        data = zlib.decompressobj(wbits=31).decompress(base64.b64decode(out, validate=True), _SHELL_MAX_OUTPUT_BYTES + 1)
        if len(data) > _SHELL_MAX_OUTPUT_BYTES:
            raise ValueError("output over the cap")
        return data
    raise ValueError(f"unknown encoding {enc!r}")


class UnverifiedDaemonError(ConnectionError):
    """The peer on the daemon's port did not prove that it holds the daemon key (see daemon_auth). Whatever it is — a
    program that got to the port first, a daemon of an incompatible jar — nothing is sent to it."""


def _numeric_id(value: Any) -> int | None:
    """A task / display id as a number, None for anything else. Never filtered down to its digits: "7;exec" is not task 7."""
    text = str(value).strip()
    return int(text) if text.isdigit() else None
