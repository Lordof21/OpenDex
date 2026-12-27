"""Files the user drops from the PC: an APK is installed (when the phone refuses for a reason the user can lift, it is left
in Download/OpenDeX instead), anything else dropped on a window is shared into that window's app."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import mimetypes
import os
import re
import shlex
import shutil
import tempfile
import zipfile
from dataclasses import dataclass

from ..device.adb import Adb

log = logging.getLogger(__name__)

MAX_BUNDLE_APKS = 512                  # one for each language, screen density and processor: a few dozen in practice
KEEP_FREE_BYTES = 1 << 30              # what unpacking a bundle leaves on the PC's disk

PHONE_INBOX = "/storage/emulated/0/Download/OpenDeX"
INSTALL_TIMEOUT_S = 300.0
PUSH_TIMEOUT_S = 600.0
#: Package files that are a zip of several APKs.
BUNDLE_SUFFIXES = (".apks", ".xapk", ".apkm")
#: adb's failure codes → what the interface says; True: the file is still worth leaving on the phone to install by hand.
_FAILURES: dict[str, tuple[str, bool]] = {
    "INSTALL_FAILED_USER_RESTRICTED": ("user_restricted", True),
    "INSTALL_FAILED_VERIFICATION_FAILURE": ("verification_failure", True),
    "INSTALL_FAILED_VERIFICATION_TIMEOUT": ("verification_failure", True),
    "INSTALL_FAILED_ABORTED": ("aborted", True),
    "INSTALL_FAILED_INSUFFICIENT_STORAGE": ("insufficient_storage", False),
    "INSTALL_FAILED_ALREADY_EXISTS": ("already_exists", False),
    "INSTALL_FAILED_VERSION_DOWNGRADE": ("version_downgrade", False),
    "INSTALL_FAILED_UPDATE_INCOMPATIBLE": ("update_incompatible", False),
    "INSTALL_FAILED_DEPRECATED_SDK_VERSION": ("deprecated_sdk", False),
    "INSTALL_FAILED_NO_MATCHING_ABIS": ("no_matching_abis", False),
    "INSTALL_FAILED_OLDER_SDK": ("older_sdk", False),
}


class UnreadableFile(Exception):
    """Not a file adb could be given (empty, not a package)."""


@dataclass
class InstallResult:
    ok: bool
    code: str                          # "installed" or a failure code
    detail: str | None = None          # adb's own failure name
    phone_path: str | None = None      # where the file was left instead


def classify(output: str) -> tuple[str, bool, str | None]:
    """(code, worth sending to the phone, adb's failure name) of a failed install."""
    found = re.search(r"INSTALL_[A-Z0-9_]+", output)
    name = found.group(0) if found else None
    code, fallback = _FAILURES.get(name or "", ("other", True))
    return code, fallback, name


def _is_zip(path: str) -> bool:
    with open(path, "rb") as stream:
        return stream.read(2) == b"PK"


def _unpack_bundle(path: str, folder: str) -> list[str]:
    """The APKs inside a bundle, under their own base names (a name in the archive never chooses a folder)."""
    out: list[str] = []
    with zipfile.ZipFile(path) as bundle:
        apks = [item for item in bundle.infolist() if not item.is_dir() and item.filename.lower().endswith(".apk")]
        # A small archive can unpack to anything; `file_size` is also where zipfile stops reading an entry.
        if len(apks) > MAX_BUNDLE_APKS or sum(item.file_size for item in apks) > shutil.disk_usage(folder).free - KEEP_FREE_BYTES:
            raise UnreadableFile(path)
        for index, item in enumerate(apks):
            target = os.path.join(folder, f"{index}.apk")
            with bundle.open(item) as source, open(target, "wb") as sink:
                shutil.copyfileobj(source, sink)
            out.append(target)
    return out


async def free_phone_path(adb: Adb, serial: str, name: str) -> str:
    """`Download/OpenDeX/name`, or `name (2)`… when it is taken: nothing on the phone is overwritten."""
    await adb.shell(f"mkdir -p {shlex.quote(PHONE_INBOX)}", serial=serial)
    stem, suffix = os.path.splitext(name.replace("/", "_"))
    path = f"{PHONE_INBOX}/{stem}{suffix}"
    for n in range(2, 100):
        answer = await adb.shell(f"[ -e {shlex.quote(path)} ] && echo yes || echo no", serial=serial)
        if answer.strip() != "yes":
            break
        path = f"{PHONE_INBOX}/{stem} ({n}){suffix}"
    return path


async def push_to_inbox(adb: Adb, serial: str, local: str) -> str:
    path = await free_phone_path(adb, serial, os.path.basename(local))
    await adb.run("push", local, path, serial=serial, timeout_s=PUSH_TIMEOUT_S)
    return path


async def install(adb: Adb, serial: str, local: str) -> InstallResult:
    try:
        if await asyncio.to_thread(os.path.getsize, local) == 0 or not await asyncio.to_thread(_is_zip, local):
            raise UnreadableFile(local)
    except OSError as exc:
        raise UnreadableFile(local) from exc
    folder: str | None = None
    try:
        if local.lower().endswith(BUNDLE_SUFFIXES):
            folder = tempfile.mkdtemp(prefix="opendex-apk-")
            try:
                parts = await asyncio.to_thread(_unpack_bundle, local, folder)
            except (zipfile.BadZipFile, OSError) as exc:
                raise UnreadableFile(local) from exc
            if not parts:
                raise UnreadableFile(local)
            command = ["install-multiple", "-r", *parts]
        else:
            command = ["install", "-r", local]
        try:
            output = await adb.run(*command, serial=serial, timeout_s=INSTALL_TIMEOUT_S)
        except Exception as exc:  # noqa: BLE001 — adb exits non-zero with its verdict in the message
            output = str(exc)
        if re.search(r"^Success\b", output, re.MULTILINE):
            return InstallResult(True, "installed")
        code, fallback, name = classify(output)
        log.info("[apk] install refused: %s", name or "unknown reason")
        if not fallback:
            return InstallResult(False, code, name)
        try:
            return InstallResult(False, code, name, await push_to_inbox(adb, serial, local))
        except Exception as exc:  # noqa: BLE001
            log.warning("[apk] the file did not reach the phone: %s", exc)
            return InstallResult(False, "not_sent", name)
    finally:
        if folder:
            shutil.rmtree(folder, ignore_errors=True)


async def media_uri(adb: Adb, serial: str, path: str) -> str | None:
    """The content:// address of a file on the phone (what another app can be given), after the phone has indexed it."""
    quoted = shlex.quote(path)
    with contextlib.suppress(Exception):
        await adb.shell(f"content call --uri content://media --method scan_file --arg {quoted}", serial=serial)
    where = shlex.quote("_data='" + path.replace("'", "''") + "'")
    for _ in range(5):
        rows = await adb.shell(
            f"content query --uri content://media/external/file --projection _id --where {where}", serial=serial)
        found = re.search(r"_id=(\d+)", rows)
        if found:
            return f"content://media/external/file/{found.group(1)}"
        await asyncio.sleep(0.4)
    return None


@dataclass
class ShareResult:
    ok: bool
    code: str                          # "shared" | "not_accepted"
    phone_path: str


async def share(adb: Adb, serial: str, local: str, package: str, display_id: str) -> ShareResult:
    """Sends the file to the phone and hands it to `package` with Android's own "share", on that window's display."""
    path = await push_to_inbox(adb, serial, local)
    uri = await media_uri(adb, serial, path)
    if uri is None:
        return ShareResult(False, "not_accepted", path)
    mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
    output = await adb.shell(
        f"am start --display {int(display_id)} -a android.intent.action.SEND -t {shlex.quote(mime)} "
        f"--eu android.intent.extra.STREAM {shlex.quote(uri)} --grant-read-uri-permission -p {shlex.quote(package)}",
        serial=serial,
    )
    if re.search(r"^Error|unable to resolve|Exception", output, re.MULTILINE):
        return ShareResult(False, "not_accepted", path)
    return ShareResult(True, "shared", path)
