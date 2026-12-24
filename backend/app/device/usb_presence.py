"""Does the PC itself see the phone on USB, whatever adb says? Tells "the cable is out" from "adb lost it" (or its driver is
missing). The serial adb shows is the USB serial number, so the operating system's own device list answers it."""
from __future__ import annotations

import sys
from pathlib import Path


def phone_on_usb(serial: str) -> bool | None:
    """True / False: plugged in or not. None: this system cannot tell."""
    try:
        if sys.platform == "win32":
            return _windows(serial)
        if sys.platform.startswith("linux"):
            return any(p.read_text().strip() == serial for p in Path("/sys/bus/usb/devices").glob("*/serial"))
    except Exception:  # noqa: BLE001 — a question of convenience, never an error
        return None
    return None


def _windows(serial: str) -> bool:
    """The registry remembers every phone ever plugged in; the configuration manager locates only the ones present now."""
    import ctypes
    import winreg

    root = r"SYSTEM\CurrentControlSet\Enum\USB"
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, root) as usb:
        for i in range(winreg.QueryInfoKey(usb)[0]):
            model = winreg.EnumKey(usb, i)
            try:
                winreg.CloseKey(winreg.OpenKey(usb, f"{model}\\{serial}"))
            except OSError:
                continue
            node = ctypes.c_uint32()
            if ctypes.windll.cfgmgr32.CM_Locate_DevNodeW(ctypes.byref(node), f"USB\\{model}\\{serial}", 0) == 0:
                return True
    return False
