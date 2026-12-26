"""Shared identity check for the phone-mirror pseudo-app.

Its package identifier has had an alias historically, plus one legacy
internal-only name (``phone_screen``, never sent by the frontend). Every
place needing to special-case "this window IS the phone screen, not a real
Android app" had reimplemented this check independently and drifted (exact
membership vs. ``.startswith``).

``com.opendex.phone`` was once an alias too. It is now the package of OpenDeX's
own app on the phone: a real app with a task, an icon and a window like any other.
"""
from __future__ import annotations

_MIRROR_PACKAGE_PREFIXES = ("com.opendex.screen_mirror", "phone_screen", "com.android.internal.mirror")

# OpenDeX's app on the phone, the released one and the development edition.
PHONE_APP_PACKAGES = frozenset({"com.opendex.phone", "com.opendex.phone.dev"})

# Home-screen apps: one showing on the phone's display is "the user went home", never "this app moved to the phone".
_LAUNCHER_PACKAGE_PREFIXES = (
    "com.miui.home",                          # Xiaomi / HyperOS
    "com.mi.android.globallauncher",          # POCO / Xiaomi global ROM (the device's Home in the 2026-10-16 logs)
    "com.google.android.apps.nexuslauncher",  # Pixel
    "com.sec.android.app.launcher",           # Samsung One UI
    "net.oneplus.launcher",                   # OnePlus
    "com.oppo.launcher",                      # OPPO / realme
    "com.huawei.android.launcher",            # Huawei
    "com.android.launcher",                   # AOSP Launcher3
)


def holds_the_line(package: str) -> bool:
    """OpenDeX's app on the phone. The wireless session runs inside its process (opendex_remote/tunnel.py), so nothing here may end
    that process, not to renew its density either: every window would go with it. The app measures anew by itself
    (mobile/, DisplayFit.java)."""
    return package in PHONE_APP_PACKAGES


def is_mirror_package(package: str) -> bool:
    return package.startswith(_MIRROR_PACKAGE_PREFIXES)


def is_internal_package(package: str) -> bool:
    """OpenDeX's own pseudo-windows (phone mirror, Workspace anchor): no real Android app task behind them — never send
    them app keys, START_APP, or treat them as a handoff candidate."""
    if package in PHONE_APP_PACKAGES:
        return False
    return package.startswith("com.opendex") or is_mirror_package(package)


def is_launcher_package(package: str) -> bool:
    return package.startswith(_LAUNCHER_PACKAGE_PREFIXES)
