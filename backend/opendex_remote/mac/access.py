"""What the user has to allow in System Settings > Privacy & Security, once for each. macOS keeps the
answer for "OpenDeX Remote", which is why this process is an app of its own."""
from __future__ import annotations

import time

from ..system import INPUT, SCREEN

_LOOK_S = 1.0

_looked = -_LOOK_S
_missing: tuple[str, ...] = ()
_asked: set[str] = set()


def needs() -> tuple[str, ...]:
    """Asked ten times a second, and answered from the last look."""
    global _looked, _missing
    if time.monotonic() - _looked > _LOOK_S:
        from ApplicationServices import AXIsProcessTrusted
        from Quartz import CGPreflightScreenCaptureAccess

        _looked = time.monotonic()
        _missing = tuple(name for name, is_allowed in (
            (INPUT, AXIsProcessTrusted()), (SCREEN, CGPreflightScreenCaptureAccess()),
        ) if not is_allowed)
    return _missing


def ask(name: str) -> None:
    """Shows the system's own question, once in the life of this process."""
    if name in _asked or name not in needs():
        return
    _asked.add(name)
    if name == INPUT:
        from ApplicationServices import AXIsProcessTrustedWithOptions

        AXIsProcessTrustedWithOptions({"AXTrustedCheckOptionPrompt": True})
    else:
        from Quartz import CGRequestScreenCaptureAccess

        CGRequestScreenCaptureAccess()
