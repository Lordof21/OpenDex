"""What a log file may say about the user's own content.

A log is kept on the disk for days and gets pasted into bug reports. The phone carries other people's messages, the user's music and
the pages they read: none of that belongs in it. The logs say THAT something happened (a notification arrived, from which app, how
long it was; a track changed; a page was reloaded, on which site) — never WHAT it said. Everything that writes user content toward a
log goes through here:

* `hidden()` / `redact_private()` — values under the keys below become "<N karakter>" (events.truncate_payload applies it to every
  event payload and daemon reply that is logged);
* `host_only()` — a page address shrinks to its site (the path and query are a reading history);
* `mask_user_paths()` — a file name or a search word inside a shell command line (the file manager's `find`, `tail`, `cat`).

And who it is: a log that somebody pastes into a public bug report must not name them or their phone. `scrub()` runs over every line
on its way to the file and the terminal (logging_config._Formatter), tracebacks included, so no single log call can forget it:

* the account name in a home folder (`C:\\Users\\<name>`), the phone's serial (told by `note_serial()`; the first is "telefon-1", so two
  phones stay apart), its ANDROID_ID, a MAC address, and an address on the internet. An address inside the home (192.168.…) stays:
  it says nothing outside it, and half of the connection problems are read from it.
"""
from __future__ import annotations

import ipaddress
import re
from typing import Any
from urllib.parse import urlsplit

# Keys whose VALUES are somebody's words: a notification (title, text, expanded text, lines, sub-text, reply hint, ticker, action
# labels), a track (title, artist, album), a page. Matched exactly; nested payloads are walked.
PRIVATE_KEYS = frozenset({
    "title", "text", "big_text", "sub_text", "lines", "reply_placeholder", "ticker", "summary", "info_text",
    "artist", "album", "album_artist", "subtitle", "description", "content_description", "page_title",
    "message", "reply_text", "reply", "reply_hint", "reply_choices",     # an answer, and what the messaging app offers for one
    "chat", "conversation", "shortcut",     # whom one talks to: a name, or a number that holds the phone number
    "paths",        # what the user chose on the phone: names of their files
    "web_url",      # the page a notification or a copied link stands for: a reading history
})


def hidden(value: Any) -> str:
    """The stand-in for a private value: its size, not its words."""
    if isinstance(value, str):
        return f"<{len(value)} karakter>"
    if isinstance(value, (list, tuple, set, dict)):
        return f"<{len(value)} öğe>"
    return "<gizli>"


def redact_private(obj: Any, _depth: int = 0) -> Any:
    """`obj` with every value under a PRIVATE_KEY replaced by `hidden()`; empty values stay as they are (an empty field is not a secret)."""
    if _depth > 6:
        return obj
    if isinstance(obj, dict):
        return {
            key: hidden(value) if key in PRIVATE_KEYS and value not in (None, "", [], {}) else redact_private(value, _depth + 1)
            for key, value in obj.items()
        }
    if isinstance(obj, list):
        return [redact_private(item, _depth + 1) for item in obj]
    return obj


def host_only(url: Any) -> str:
    """`https://site.example/…` for a page address — the site, never the path or the query. Anything unreadable becomes "<adres>"."""
    text = str(url or "").strip()
    if not text:
        return ""
    try:
        parts = urlsplit(text)
    except ValueError:
        return "<adres>"
    if not parts.netloc:
        return "<adres>"
    host = parts.hostname or parts.netloc
    return f"{parts.scheme}://{host}" + ("/…" if parts.path.strip("/") or parts.query else "")


# `/sdcard/DCIM/Camera/summer.jpg` → `/sdcard/…`; a `find -iname` pattern is what the user typed into the file manager's search box.
_USER_PATH = re.compile(r"(?P<root>/(?:sdcard|storage/[^/\s'\"]+|data/media/\d+))(?:/[^\s'\"]*)?")
_SEARCH_WORD = re.compile(r"(-i?name\s+)('[^']*'|\"[^\"]*\"|\S+)")


def mask_user_paths(command: str) -> str:
    """A shell command line for a log: file names under the phone's shared storage and `find` patterns are masked."""
    masked = _SEARCH_WORD.sub(r"\1***", command)
    return _USER_PATH.sub(lambda m: m.group("root") + "/…", masked)


# ---------------------------------------------------------------- who it is: the user and their phone

_serials: dict[str, str] = {}
_serial_pattern: re.Pattern | None = None

_HOME = re.compile(r"(?P<root>[A-Za-z]:(?:\\+|/)Users(?:\\+|/)|/(?:home|Users)/)(?P<name>[^\\/\r\n\"'<>|:]+)(?=[\\/])")
_SHARED_HOMES = frozenset({"public", "default", "all users", "runner", "runneradmin"})
_ANDROID_ID = re.compile(r"(?<![0-9A-Za-z])(?=[0-9a-f]*[a-f])(?=[0-9a-f]*[0-9])[0-9a-f]{16}(?![0-9A-Za-z])")
_MAC = re.compile(r"(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}(?![0-9A-Fa-f:])")
_IPV4 = re.compile(r"(?<![A-Za-z]/)(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")


def note_serial(serial: str | None) -> None:
    """A phone's hardware serial, seen for the first time: from now on the logs call it "telefon-N"."""
    global _serial_pattern
    if serial and serial.startswith("adb-"):            # an mDNS name carries it: adb-<serial>-<random>._adb-tls-connect._tcp
        serial = serial[4:].split("._", 1)[0].rsplit("-", 1)[0]
    if not serial or ":" in serial or len(serial) < 6 or serial in _serials:
        return                                           # ip:port is an address, not a serial
    _serials[serial] = f"telefon-{len(_serials) + 1}"
    _serial_pattern = re.compile("|".join(re.escape(s) for s in sorted(_serials, key=len, reverse=True)))


def _hide_public_address(m: re.Match) -> str:
    try:
        return "<internet adresi>" if ipaddress.ip_address(m.group()).is_global else m.group()
    except ValueError:                                   # 300.1.2.3: a version, not an address
        return m.group()


def scrub(text: str) -> str:
    """One finished log line without the names of the user and their phone."""
    if _serial_pattern is not None:
        text = _serial_pattern.sub(lambda m: _serials[m.group()], text)
    if "sers" in text or "/home/" in text:
        text = _HOME.sub(lambda m: m.group() if m.group("name").lower() in _SHARED_HOMES else m.group("root") + "…", text)
    text = _ANDROID_ID.sub("<android-id>", text)
    text = _MAC.sub("<mac>", text)
    return _IPV4.sub(_hide_public_address, text)
