"""Automatic app discovery.

Primary path: run the scrcpy server one-shot with ``list_apps=true`` — the exact
mechanism behind ``scrcpy --list-apps``. The server resolves REAL localized app
labels through PackageManager and prints lines like::

     - Chrome                          [com.android.chrome]
     * Ayarlar                         [com.android.settings]

(``*`` marks system apps.) No APK download, no aapt, no Play Store scraping.

Fallback path (server jar missing/failed): ``cmd package query-activities
--brief`` gives LAUNCHER components only, so names degrade to a prettified
package tail — functional, just less pretty.
"""
from __future__ import annotations

import logging
import re
import secrets
import time
from collections.abc import Callable

from ..config import Settings
from ..device.adb import Adb
from ..schemas import AppInfo, AppLayoutEntry, RegistryDiff
from ..storage import settings_db
from ..windows.mirror_packages import PHONE_APP_PACKAGES
from ..windows.scrcpy_launcher import device_copy, push_server_file

log = logging.getLogger(__name__)


def is_desktop_only_item(package: str) -> bool:
    """A desktop icon that is not a package on the phone: OpenDeX's built-in apps (``com.opendex.*``) and the user's folders (``custom-*``).
    OpenDeX's app on the phone is a package like any other."""
    if package in PHONE_APP_PACKAGES:
        return False
    return package.startswith(("com.opendex.", "custom-")) or package == "com.android.internal.mirror"

# A scrcpy --list-apps row. Two formats seen in the wild:
#   upstream scrcpy wraps the package in brackets:
#     " - Chrome                 [com.android.chrome]"
#   the OpenDeX scrcpy v4 fork prints it BARE (no brackets):
#     " - Chrome                 com.android.chrome"
# Accept both: brackets optional, and the package is the trailing DOTTED token
# (>=1 dot, starts with a letter). Requiring the dot is what lets a label that
# itself contains brackets/words — e.g. "Some App [beta]" — parse correctly, since
# only the final "com.example.beta" looks like a package.
_SCRCPY_APP_LINE = re.compile(
    r"^\s*[-*]\s+(?P<label>.*?)\s+\[?(?P<package>[A-Za-z][\w]*(?:\.[\w]+)+)\]?\s*$"
)

# --brief output line: "  com.package/com.package.MainActivity"
_BRIEF_COMPONENT = re.compile(r"^\s*(?P<package>[A-Za-z][\w.]*)/\S+$")


KNOWN_PACKAGE_NAMES: dict[str, str] = {
    "com.instagram.android": "Instagram",
    "com.zhiliaoapp.musically": "TikTok",
    "com.ss.android.ugc.trill": "TikTok",
    "com.tencent.ig": "PUBG Mobile",
    "com.pubg.krmobile": "PUBG Mobile (KR)",
    "com.pubg.imobile": "BGMI",
    "com.dts.freefireth": "Free Fire",
    "com.dts.freefiremax": "Free Fire MAX",
    "com.activision.callofduty.shooter": "Call of Duty",
    "com.supercell.clashofclans": "Clash of Clans",
    "com.supercell.clashroyale": "Clash Royale",
    "com.supercell.brawlstars": "Brawl Stars",
    "com.mojang.minecraftpe": "Minecraft",
    "com.spotify.music": "Spotify",
    "com.netflix.mediaclient": "Netflix",
    "com.android.vending": "Play Store",
    "com.android.settings": "Ayarlar",
    "com.android.camera": "Kamera",
}

GENERIC_TAILS = {"android", "app", "mobile", "lite", "main", "ui", "activity", "release", "gps", "global", "row", "client", "go"}


def prettify_package(package: str) -> str:
    if package in KNOWN_PACKAGE_NAMES:
        return KNOWN_PACKAGE_NAMES[package]
    
    parts = [p for p in package.split(".") if p]
    if not parts:
        return package
    
    chosen = parts[-1]
    if len(parts) > 1 and chosen.lower() in GENERIC_TAILS:
        chosen = parts[-2]
        if len(parts) > 2 and chosen.lower() in {"android", "google", "apps", "ugc", "sec"}:
            chosen = parts[-3]
            
    return chosen.replace("_", " ").replace("-", " ").capitalize()


def sanitize_app_label(label: str, package: str) -> str:
    label = label.strip()
    if not label or label.startswith("@") or label.startswith("0x") or label.startswith("res/"):
        return prettify_package(package)
    return label


def parse_scrcpy_app_list(output: str) -> list[AppInfo]:
    apps: dict[str, str] = {}
    for line in output.splitlines():
        m = _SCRCPY_APP_LINE.match(line)
        if m:
            pkg = m.group("package")
            lbl = sanitize_app_label(m.group("label"), pkg)
            apps.setdefault(pkg, lbl)
    return [
        AppInfo(package=pkg, display_name=name)
        for pkg, name in sorted(apps.items(), key=lambda kv: kv[1].lower())
    ]


def parse_brief_query(output: str) -> list[AppInfo]:
    packages: set[str] = set()
    for line in output.splitlines():
        m = _BRIEF_COMPONENT.match(line)
        if m:
            packages.add(m.group("package"))
    return [
        AppInfo(package=pkg, display_name=prettify_package(pkg))
        for pkg in sorted(packages)
    ]


class AppRegistry:
    # The list is a JVM start on the phone that reads every app: a cache nothing can invalidate is asked again after a minute.
    # While the daemon pushes package changes (capability `package_events`) those invalidate it instead, and this is only the net.
    CACHE_TTL_S = 60.0
    CACHE_TTL_PUSHED_S = 30 * 60.0

    def __init__(self, adb: Adb, settings: Settings, *, packages_pushed: Callable[[], bool] | None = None) -> None:
        self._adb = adb
        self._settings = settings
        self._packages_pushed = packages_pushed
        self._cache: dict[str, list[AppInfo]] = {}
        self._cache_time: dict[str, float] = {}

    async def _list_via_scrcpy(self, serial: str) -> list[AppInfo]:
        server = device_copy(self._settings.SCRCPY_DEVICE_SERVER_PATH, f"list{secrets.randbits(31):08x}")   # it deletes its file at once
        await push_server_file(self._adb, self._settings, serial, server)
        out = await self._adb.shell(
            f"CLASSPATH={server} "
            f"app_process / com.genymobile.scrcpy.Server "
            f"{self._settings.SCRCPY_CLIENT_VERSION} list_apps=true log_level=info",
            serial=serial,
            timeout_s=30.0,
        )
        apps = parse_scrcpy_app_list(out)
        if not apps:
            raise RuntimeError("scrcpy list_apps returned no parseable lines")
        return apps

    async def _list_via_pm(self, serial: str) -> list[AppInfo]:
        out = await self._adb.shell(
            "cmd package query-activities --brief -a android.intent.action.MAIN "
            "-c android.intent.category.LAUNCHER",
            serial=serial,
            timeout_s=30.0,
        )
        return parse_brief_query(out)

    def invalidate(self, serial: str | None = None) -> None:
        """The phone's app list changed (or may have): the next list_launcher_apps reads it again."""
        if serial is None:
            self._cache.clear()
            self._cache_time.clear()
        else:
            self._cache.pop(serial, None)
            self._cache_time.pop(serial, None)

    def _cache_ttl(self) -> float:
        pushed = self._packages_pushed is not None and self._packages_pushed()
        return self.CACHE_TTL_PUSHED_S if pushed else self.CACHE_TTL_S

    async def list_launcher_apps(self, serial: str, force: bool = False) -> list[AppInfo]:
        now = time.monotonic()
        if not force and serial in self._cache and (now - self._cache_time.get(serial, 0.0)) < self._cache_ttl():
            return self._cache[serial]

        raw_apps: list[AppInfo] = []
        try:
            from . import icon_service
            labels = await icon_service.batch_extract_icons(self._adb, serial, size=128)
            if labels:
                raw_apps = [
                    AppInfo(package=pkg, display_name=sanitize_app_label(lbl, pkg))
                    for pkg, lbl in sorted(labels.items(), key=lambda kv: kv[1].lower())
                ]
        except Exception as exc:
            log.warning("batch icon extraction failed (%s); trying scrcpy list_apps", exc)

        if not raw_apps:
            try:
                raw_apps = await self._list_via_scrcpy(serial)
            except Exception as exc:
                log.warning("scrcpy list_apps failed (%s); falling back to pm query", exc)
                raw_apps = await self._list_via_pm(serial)

        # Prepend the dedicated Phone Screen Mirror item
        mirror_entry = AppInfo(package="com.opendex.screen_mirror", display_name="Telefon Ekranını Yansıt")
        filtered_apps = [a for a in raw_apps if a.package != "com.opendex.screen_mirror"]
        result = [mirror_entry] + filtered_apps
        self._cache[serial] = result
        self._cache_time[serial] = now
        return result

    async def _installed(self, serial: str) -> set[str] | None:
        """Every package that is on the phone, with or without an icon; None when it did not say."""
        try:
            out = await self._adb.shell("cmd package list packages --user 0", serial=serial, timeout_s=15.0)
        except Exception as exc:  # noqa: BLE001
            log.warning("package list not read (%s): the desktop keeps every app", exc)
            return None
        return {line[8:].strip() for line in out.splitlines() if line.startswith("package:")} or None

    async def refresh_registry(self, serial: str, android_id: str) -> RegistryDiff:
        """"Yenile" button: re-queries the launcher list AND catches
        uninstalled apps in the same pass — no separate mechanism needed."""
        self._cache.pop(serial, None)
        current = await self.list_launcher_apps(serial, force=True)
        current_packages = {a.package for a in current}

        saved_layout = await settings_db.get_app_layout(android_id)
        known_packages = {e.package for e in saved_layout}

        # Only phone packages can be "uninstalled". OpenDeX's own items (Settings, Files, the mirror) and the user's folders are on the
        # desktop but never in the phone's launcher list: pruning them wiped them from the saved layout at every refresh.
        added = [a for a in current if a.package not in known_packages]
        # Missing from the launcher list is not uninstalled: an app that is being updated, is suspended, or whose name could not be read is
        # missing there too, and its place on the desktop would be gone for good. The phone's package list decides.
        missing = {p for p in known_packages - current_packages if not is_desktop_only_item(p)}
        installed = await self._installed(serial) if missing else None
        removed = sorted(missing - installed) if installed is not None else []

        # One save of the kept entries plus the new ones (two saves from the same stale list brought the pruned apps back).
        kept = [e for e in saved_layout if e.package not in removed]
        if removed or (added and saved_layout):
            base = max((e.position for e in kept), default=-1) + 1
            fresh = [AppLayoutEntry(package=a.package, position=base + i) for i, a in enumerate(added)] if saved_layout else []
            await settings_db.save_app_layout(android_id, kept + fresh)

        return RegistryDiff(added=added, removed=removed, all_apps=current)
