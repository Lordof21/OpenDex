"""Small helpers shared by the parts of the composition root."""
from __future__ import annotations

import logging

from ..device.adb import is_wireless

log = logging.getLogger("app.main")  # one logger for the whole composition root (logging_config keys on this name)


# Android's own address as a Wi-Fi hotspot (tethering default) — tried last when the phone reports no Wi-Fi IP.
HOTSPOT_DEFAULT_IP = "192.168.43.1"


def _transport_of(serial: str) -> str:
    return "wireless" if is_wireless(serial) else "usb"


def _log_startup(**s) -> None:
    """One line per startup step — what a user's log shows when "it was slow to connect"."""
    log.info(
        "[STARTUP] adb=%s cihaz=%s(%s) daemon=%s %d/%d servisler=%s",
        s["adb"], s["device"], s["transport"] or "-", s["daemon"], s["daemon_attempt"], s["daemon_attempts"], s["services"],
    )
