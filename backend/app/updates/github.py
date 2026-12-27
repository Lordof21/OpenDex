"""One HTTPS call to GitHub's release list, and what each way it can fail is called.

`UpdateError.code` is what the UI switches on (frontend/src/updates/updatesModel.js words every one of them):

  offline          no network at all (the name cannot be looked up / no route)
  unreachable      the name resolves but nothing answers (refused, firewall)
  timeout          connected, then GitHub answered too slowly (or the connection attempt hung)
  tls              the secure handshake failed (wrong PC clock, a proxy / antivirus that re-signs traffic)
  proxy_auth       a proxy wants credentials (HTTP 407)
  rate_limited     GitHub's anonymous limit (60 / hour / IP) — `retry_at` says when
  server_error     GitHub answered 5xx
  not_found        404: the repository moved or has no releases
  bad_response     the answer was not a release list
  unexpected       anything else (a bug)
  disabled_by_policy   OPENDEX_UPDATE_CHECK=0

No third party is ever asked "am I online": the outcome of THIS call is the only evidence used.

The standard library (urllib) does the talking, like adb_setup.py: it uses the Windows certificate store and the system proxy
settings (a company proxy or an antivirus that re-signs HTTPS works without any setting), and it adds no dependency to the shipped
backend.
"""
from __future__ import annotations

import asyncio
import errno
import json
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any
from collections.abc import Callable

from .version import parse_version

API_VERSION = "2022-11-28"
PER_PAGE = 10
MAX_BODY_BYTES = 2 * 1024 * 1024
MAX_NOTES_CHARS = 20_000
SOCKET_TIMEOUT_S = 12.0
OVERALL_TIMEOUT_S = 30.0
SECURITY_MARKER = "<!-- opendex:security -->"
DEFAULT_RATE_LIMIT_WAIT_S = 15 * 60          # when GitHub gives no hint how long to wait

# errno values that mean "this computer has no route to the network" (Linux/macOS and the Windows WSA codes).
_NO_NETWORK = {errno.ENETUNREACH, errno.ENETDOWN, errno.EHOSTUNREACH, 10050, 10051, 10065}


class UpdateError(Exception):
    def __init__(self, code: str, detail: str = "", retry_at: float | None = None) -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail
        self.retry_at = retry_at


@dataclass
class Release:
    version: str
    tag: str
    name: str
    published_at: str
    prerelease: bool
    security: bool
    notes_md: str
    html_url: str
    assets: list[dict[str, Any]] = field(default_factory=list)   # [{name, size}] — what the page shows ("46 MB")


@dataclass
class HttpAnswer:
    status: int
    headers: dict[str, str]          # lower-case names
    body: bytes
    url: str


@dataclass
class FetchResult:
    releases: list[Release] | None   # None: 304, the cached list is still current
    etag: str | None


HttpGet = Callable[[str, dict[str, str]], HttpAnswer]


# ---------------------------------------------------------------- the transport

class _SameHostRedirect(urllib.request.HTTPRedirectHandler):
    """GitHub may redirect a renamed repository: only to https on the same host (or a developer's loopback fake)."""

    def __init__(self, allowed_hosts: set[str]) -> None:
        self._allowed = allowed_hosts

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001
        target = urllib.parse.urlsplit(newurl)
        origin = urllib.parse.urlsplit(req.full_url)
        if target.hostname not in self._allowed or (
            target.scheme != "https" and (origin.scheme, origin.hostname) != ("http", target.hostname)     # never down from https
        ):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def make_urllib_get(allowed_hosts: set[str]) -> HttpGet:
    opener = urllib.request.build_opener(_SameHostRedirect(allowed_hosts))

    def get(url: str, headers: dict[str, str]) -> HttpAnswer:
        request = urllib.request.Request(url, headers=headers, method="GET")  # noqa: S310
        try:
            with opener.open(request, timeout=SOCKET_TIMEOUT_S) as response:  # noqa: S310 — https (or loopback) only, see _safe_base
                body = response.read(MAX_BODY_BYTES + 1)
                return HttpAnswer(response.status, {k.lower(): v for k, v in response.headers.items()}, body, response.geturl())
        except urllib.error.HTTPError as err:
            try:
                body = err.read(4096)
            except OSError:
                body = b""
            return HttpAnswer(err.code, {k.lower(): v for k, v in (err.headers or {}).items()}, body, url)

    return get


# ---------------------------------------------------------------- classification

def _chain(exc: BaseException) -> list[BaseException]:
    seen: list[BaseException] = []
    cur: BaseException | None = exc
    while cur is not None and cur not in seen and len(seen) < 8:
        seen.append(cur)
        reason = getattr(cur, "reason", None)          # URLError wraps the real error in .reason
        nxt = reason if isinstance(reason, BaseException) else (cur.__cause__ or cur.__context__)
        cur = nxt
    return seen


def classify_exception(exc: BaseException) -> UpdateError:
    """The code for a failure that happened before GitHub answered."""
    chain = _chain(exc)
    text = " ".join(str(e) for e in chain)
    if any(isinstance(e, ssl.SSLError) for e in chain):
        return UpdateError("tls", str(exc)[:200])
    if "407" in text and "roxy" in text:
        return UpdateError("proxy_auth", "HTTP 407")
    if any(isinstance(e, socket.gaierror) for e in chain):
        return UpdateError("offline", "ad çözülemedi")
    for e in chain:
        if isinstance(e, OSError) and (getattr(e, "errno", None) in _NO_NETWORK or getattr(e, "winerror", None) in _NO_NETWORK):
            return UpdateError("offline", "ağa çıkış yok")
    if any(isinstance(e, (TimeoutError, socket.timeout)) for e in chain):
        return UpdateError("timeout", "yanıt gecikti")
    if any(isinstance(e, (ConnectionError, OSError)) for e in chain):
        return UpdateError("unreachable", str(exc)[:200])
    return UpdateError("unexpected", f"{type(exc).__name__}: {exc}"[:200])


def classify_status(answer: HttpAnswer, now: float) -> UpdateError | None:
    """None for 200 and 304; otherwise the code for GitHub's answer."""
    status = answer.status
    if status in (200, 304):
        return None
    if status == 407:
        return UpdateError("proxy_auth", "HTTP 407")
    if status in (403, 429):
        return UpdateError("rate_limited", f"HTTP {status}", retry_at=_retry_at(answer.headers, now))
    if status == 404:
        return UpdateError("not_found", "HTTP 404")
    if status >= 500:
        return UpdateError("server_error", f"HTTP {status}")
    return UpdateError("bad_response", f"HTTP {status}")


def _retry_at(headers: dict[str, str], now: float) -> float:
    try:
        return now + max(1.0, float(headers["retry-after"]))
    except (KeyError, ValueError):
        pass
    try:
        reset = float(headers["x-ratelimit-reset"])
        if reset > now:
            return reset
    except (KeyError, ValueError):
        pass
    return now + DEFAULT_RATE_LIMIT_WAIT_S


# ---------------------------------------------------------------- parsing

def parse_releases(payload: Any, repo: str, *, trusted_hosts: tuple[str, ...] = ("github.com",)) -> list[Release]:
    """GitHub's list → Release objects, newest version first. Drafts and tags that are not a version are dropped."""
    if not isinstance(payload, list):
        raise UpdateError("bad_response", "liste değil")
    found: list[tuple[Any, Release]] = []
    for item in payload:
        if not isinstance(item, dict) or item.get("draft"):
            continue
        tag = str(item.get("tag_name") or "")
        version = parse_version(tag)
        if version is None:
            continue
        body = str(item.get("body") or "")[:MAX_NOTES_CHARS]
        html_url = str(item.get("html_url") or "")
        if not any(html_url.startswith(f"https://{host}/") for host in trusted_hosts):
            html_url = f"https://github.com/{repo}/releases/tag/{tag}"
        assets = [
            {"name": str(a.get("name") or ""), "size": int(a.get("size") or 0)}
            for a in (item.get("assets") or [])
            if isinstance(a, dict) and a.get("state", "uploaded") == "uploaded"
        ]
        found.append((version.key(), Release(
            version=version.text,
            tag=tag,
            name=str(item.get("name") or "") or f"OpenDeX {version.text}",
            published_at=str(item.get("published_at") or ""),
            prerelease=bool(item.get("prerelease")) or bool(version.pre),
            security=SECURITY_MARKER in body,
            notes_md=body,
            html_url=html_url,
            assets=assets,
        )))
    found.sort(key=lambda pair: pair[0], reverse=True)
    return [release for _, release in found]


# ---------------------------------------------------------------- the client

class GithubReleases:
    def __init__(self, *, repo: str, api_base: str, user_agent: str, http_get: HttpGet | None = None,
                 clock: Callable[[], float] = time.time) -> None:
        self.repo = repo
        self.api_base = api_base.rstrip("/")
        self.user_agent = user_agent
        self._clock = clock
        self._api_host = urllib.parse.urlsplit(self.api_base).hostname or "api.github.com"
        self._get = http_get or make_urllib_get({self._api_host, "api.github.com"})

    async def fetch(self, etag: str | None = None) -> FetchResult:
        headers = {
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": API_VERSION,
            "User-Agent": self.user_agent,
        }
        if etag:
            headers["If-None-Match"] = etag
        url = f"{self.api_base}/repos/{self.repo}/releases?per_page={PER_PAGE}"
        try:
            answer = await asyncio.wait_for(asyncio.to_thread(self._get, url, headers), timeout=OVERALL_TIMEOUT_S)
        except UpdateError:
            raise
        except TimeoutError as exc:
            raise UpdateError("timeout", "yanıt gecikti") from exc
        except Exception as exc:  # noqa: BLE001 — every failure is classified; nothing may escape as a stack trace
            raise classify_exception(exc) from exc
        failure = classify_status(answer, self._clock())
        if failure is not None:
            raise failure
        final_host = urllib.parse.urlsplit(answer.url).hostname
        if final_host not in {self._api_host, "api.github.com"}:
            raise UpdateError("bad_response", "beklenmeyen ana makine")
        if answer.status == 304:
            return FetchResult(None, etag)
        if len(answer.body) > MAX_BODY_BYTES:
            raise UpdateError("bad_response", "yanıt çok büyük")
        try:
            payload = json.loads(answer.body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            raise UpdateError("bad_response", "JSON değil") from exc
        hosts = ("github.com",) if self._api_host == "api.github.com" else ("github.com", self._api_host)
        return FetchResult(parse_releases(payload, self.repo, trusted_hosts=hosts), answer.headers.get("etag"))
