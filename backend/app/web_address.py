"""A web address on its way from the phone to this PC's browser (or back): what may be passed on, and in what form.

No dependencies on the rest of the backend, so the notification parser, the clipboard and the page-link reader all use the one rule.
An address is REBUILT rather than checked: what comes out of `clean_https_url` is exactly what is used afterwards.
"""
from __future__ import annotations

import re
from typing import Any
from urllib.parse import quote, urlsplit, urlunsplit

MAX_URL_CHARS = 2048
# Characters kept as they are when an address is rebuilt (letters, digits and `_.-~` are always kept); everything else is %-encoded.
_KEEP = "/?#@!$&()*+,;=:%~"
# An http(s) address with nothing the shell could read as syntax once it sits in single quotes (no quote, backtick, space, backslash).
URL_RE = re.compile(r"https?://[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+")


def clean_https_url(raw: Any) -> str | None:
    """The address in the form it is passed on, or None when it must not be passed on at all (not https, a user name in it, too
    long, control characters, a host that is not one). Rebuilt rather than checked: what comes out is what is used."""
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text or len(text) > MAX_URL_CHARS or any(ord(ch) < 32 or ord(ch) == 127 for ch in text):
        return None
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme.lower() != "https" or not parts.hostname or parts.username is not None or parts.password is not None:
        return None
    try:
        host = parts.hostname.encode("idna").decode("ascii")
    except UnicodeError:
        return None
    if ":" in host:
        host = f"[{host}]"
    netloc = host + (f":{port}" if port else "")
    rebuilt = urlunsplit((
        "https", netloc, quote(parts.path, safe=_KEEP), quote(parts.query, safe=_KEEP), quote(parts.fragment, safe=_KEEP)))
    return rebuilt if len(rebuilt) <= MAX_URL_CHARS and URL_RE.fullmatch(rebuilt) else None


def site_of(url: str) -> str:
    """`youtube.com` for a page address — what the interface shows next to the action."""
    return (urlsplit(url).hostname or "").removeprefix("www.")


# ------------------------------------------------------------------ what a person copies

# A name a browser would take for a site when typed without "https://": dotted labels, the last one letters only. LOWER case only — what an
# address bar shows — which keeps "Mr.Smith" and "Hello.World" (a word, a sentence's end) from passing for sites.
_BARE = re.compile(
    r"(?P<host>(?:[^\W_A-Z](?:[\w-]{0,61}[^\W_A-Z])?\.)+(?P<tld>[^\W\d_A-Z]{2,24}))(?::\d{1,5})?(?:[/?#]\S*)?", re.UNICODE)
# The last label of a file name, not of a site: copying "notes.txt" or "main.py" is no wish to open a page. (A few of these are real country
# endings; nobody copies a bare "x.md" as an address.)
_FILE_ENDINGS = frozenset({
    "txt", "md", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "json", "xml", "yml", "yaml", "html", "htm", "css", "js", "ts",
    "jsx", "tsx", "py", "pyc", "java", "kt", "cpp", "exe", "apk", "zip", "rar", "png", "jpg", "jpeg", "gif", "webp", "svg", "mp3", "mp4",
    "mkv", "avi", "wav", "log", "sh", "bat", "ini", "cfg", "tmp", "bak", "dll", "bin", "iso",
})


def link_from_copied(text: Any) -> str | None:
    """The one address in what was copied, or None. Either a complete https address, or a site written the way people write one in
    a browser's bar ("chatgpt.com", "www.reddit.com/r/foss") — opened over https, as the browser would. One word and nothing else:
    a sentence with an address in it, a file name, an e-mail address, an address of another kind (http, mailto, tel) is not it."""
    if not isinstance(text, str):
        return None
    word = text.strip()
    if not word or any(ch.isspace() for ch in word):
        return None
    if "://" in word:
        return clean_https_url(word)
    found = _BARE.fullmatch(word)
    if found is None or found.group("tld") in _FILE_ENDINGS:
        return None
    return clean_https_url(f"https://{word}")
