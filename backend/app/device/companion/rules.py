"""What there is to know about the phone app and what follows from it: constants, the job, and the decisions. Nothing here asks a phone."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal


from ...apps.dropped_files import classify
from ...companion_key import CERT_SHA256
from ...schemas.companion import CompanionAction, CompanionJob

log = logging.getLogger("app.device.companion")

APK_ON_PHONE = "/data/local/tmp/opendex-mobile.apk"
RELEASE_APP = "com.opendex.phone"
PICKER = "com.opendex.phone.files.PickActivity"
DISCONNECT_TAG = "opendex.disconnect"     # LiveNotice.java
NEEDED_BYTES = 250_000_000
OLDEST_ANDROID = 29
INSTALL_TIMEOUT_S = 300.0      # some phones scan the app, or wait for a press on their own screen
GREETING_TIMEOUT_S = 15.0
LISTENER_TIMEOUT_S = 5.0
TUNNEL_TIMEOUT_S = 12.0
WAIT_LIMIT_S = 600.0           # for the user to unlock the phone, or for a file that the app is sending
LATER_S = 24 * 3600
CHUNK = 256 * 1024
APP_COMES_S = 12.0             # an app in the background hears the call at once; a sleeping phone takes its time
TELL_EVERY_S = 40.0            # the app takes its notice about the session away after 100 s without a word (LiveNotice.java)
NOTICE_LASTS_S = 100.0
# These refuse an installation from a PC until a switch in the developer options is on, and then ask on their own screen,
# which they cannot do while it is locked.
ASKS_ON_ITS_SCREEN = frozenset({"xiaomi", "redmi", "poco"})
# An app of this OpenDeX, or a newer one that it understands: nothing to install.
FITS = frozenset({"same", "newer_ok"})
# What the user can put right and try again; the copy on the phone waits for that.
LIFTABLE = frozenset({"user_restricted", "confirm_closed", "verification", "no_space"})


class NotNow(Exception):
    """The request cannot be done, and nothing was started: `no_device`, `not_allowed`, `need_adb`, `not_installed`."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class _Stop(Exception):
    """Ends a job. `blocked`: the user has to do something first."""

    def __init__(self, code: str, *, blocked: bool = False) -> None:
        super().__init__(code)
        self.code, self.blocked = code, blocked


@dataclass(frozen=True)
class Package:
    """The app that came with this OpenDeX: vendor/opendex-mobile.json, and the .apk beside it."""

    version_code: int
    version_name: str
    protocol: int
    sha256: str
    cert_sha256: str
    path: Path


@dataclass
class Job:
    action: CompanionAction
    android_id: str
    serial: str
    by: Literal["pc", "phone"]
    again: bool = False                 # the one automatic repetition after a lost line
    step: str = "checking"
    waiting: bool = False
    percent: int | None = None
    code: str | None = None
    need_bytes: int | None = None
    free_bytes: int | None = None
    id: str = field(default_factory=lambda: secrets.token_hex(4))
    task: asyncio.Task | None = None

    @property
    def running(self) -> bool:
        return self.task is not None and not self.task.done()

    def view(self) -> dict[str, Any]:
        return {name: getattr(self, name) for name in CompanionJob.model_fields}


# ---------------------------------------------------------------- decisions (pure)


def decide(facts: dict[str, Any] | None, package: Package | None, paired: bool, line: dict[str, Any] | None = None) -> str | None:
    """What stands between this OpenDeX and the app on the phone. ``facts``: what the phone's daemon says; without adb only
    ``line`` is known, the version the app named when it connected. None: nothing is known.

    Message formats one apart still understand each other; further apart, the older side has to be updated."""
    if facts is not None and not facts["installed"]:
        return "removed" if paired else "not_installed"
    if facts is not None:
        version, spoken = facts["version_code"], facts["protocol"]
        if package is not None and facts["cert_sha256"] != package.cert_sha256:
            return "foreign"
    elif line is not None and line.get("app") and line.get("proto"):
        version, spoken = line["app"], line["proto"]
    else:
        return None
    if package is None:
        return "same"
    if spoken < package.protocol - 1:
        return "old_broken"
    if spoken > package.protocol + 1:
        return "pc_old"
    if version != package.version_code:
        return "old_ok" if version < package.version_code else "newer_ok"
    return "same"


def allowed(state: str | None, paired: bool) -> CompanionAction | None:
    """The one action that a state admits. An app that needs no update is only paired, or opened if it knows this PC."""
    if state in FITS:
        return "open" if paired else "install"
    if state in ("not_installed", "removed"):
        return "install"
    return {"old_ok": "update", "old_broken": "update", "foreign": "replace"}.get(state or "")


def obstacle(facts: dict[str, Any] | None, package: Package | None, sending: bool = False) -> str | None:
    """What keeps an installation from starting; the first one that applies."""
    if facts is None:
        return "need_adb"
    if facts["sdk"] < OLDEST_ANDROID or "arm64-v8a" not in facts["abis"]:
        return "unsupported"
    if package is None:
        return "package_missing"
    if sending:
        return "busy"
    if facts.get("free_bytes", NEEDED_BYTES) < NEEDED_BYTES:
        return "no_space"
    if facts.get("locked") and facts["brand"].lower() in ASKS_ON_ITS_SCREEN:
        return "locked"
    return None


def refusal(output: str, seconds: float, brand: str) -> str:
    """`pm install`'s verdict as one of the panel's names, or Android's own name for the rest. The same refusal comes at once
    when the switch is off, and later when the user closed the question on the phone."""
    code, _, name = classify(output)
    if code == "user_restricted":
        asked = seconds >= 3 and brand.lower() in ASKS_ON_ITS_SCREEN
        return "confirm_closed" if asked else "user_restricted"
    return {"verification_failure": "verification", "insufficient_storage": "no_space"}.get(code) or name or "other"


def _is_unlocked(payload: dict[str, Any]) -> bool:
    return payload.get("states", {}).get("phone_locked") is False


def _read_package(apk: Path) -> Package | None:
    try:
        about = json.loads(apk.with_suffix(".json").read_text("utf-8"))
        with apk.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if not CERT_SHA256 or about["cert_sha256"] != CERT_SHA256:
            log.error("[Companion] opendex-mobile.json names a signer that is not ours")
            return None
        if digest != about["sha256"]:
            log.error("[Companion] opendex-mobile.apk is not the one that opendex-mobile.json describes")
            return None
        return Package(
            about["version_code"], about["version_name"], about["protocol"], digest, about["cert_sha256"], apk)
    except (OSError, ValueError, KeyError) as exc:
        log.error("[Companion] opendex-mobile.json is not readable: %s", type(exc).__name__)
        return None
