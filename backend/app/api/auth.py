"""Bearer-token authentication for the local API (HTTP and WebSocket).

The Origin/Host guard (origin_guard.py) keeps web pages out; this layer is the second, independent lock, and the
only one that holds once the API is reachable from anywhere but this machine:

  * One secret per user: OPENDEX_API_TOKEN, or the file ~/.opendex/api-token (0600), created on first start. The
    Tauri shell hands it to the webview through an IPC command, the Vite dev server reads the same file, and local
    tools read the file too — the token never has to travel over HTTP.
  * Every /api/* request and every /ws/* handshake must present it: `Authorization: Bearer <token>`. Where a browser cannot
    set a header the token still never enters an address (addresses end up in logs, histories and copied links):
      - a WebSocket offers it as a subprotocol, `opendex` + `opendex.token.<base64url(token)>`; only `opendex` is answered;
      - an <img> or <video> loads a SIGNED address, `sig=<expiry>.<HMAC(token, expiry + the whole address)>`: it opens that one
        address, for GET, until then. It can be loaded again meanwhile (a picture that is drawn anew, a video that is wound).
    Comparison is constant-time; a failure is 401 (HTTP) or close code 4401 (WebSocket) before any route runs.
  * Before the desktop UI sends the token anywhere, the listener on the port has to prove it already knows it:
    GET /api/auth/challenge returns HMAC(token, prefix + the caller's nonce), which reveals nothing about the token.
    Another program (or another user) holding the port first gets no token.
  * Exempt: GET /api/health (liveness for the boot splash and Docker), that challenge, and, ONLY when
    OPENDEX_TOKEN_BOOTSTRAP is
    enabled, GET /api/auth/bootstrap, which hands the token to a browser page from one of the app's own origins
    (Origin header required — non-browser clients read the file instead). It exists for the nginx/Docker deployment
    where nothing else can give the page the token; the desktop build never turns it on.
  * Bind policy: listening on anything but loopback requires OPENDEX_ALLOW_REMOTE=true AND an explicitly configured
    token — an auto-generated one was never handed to anybody else, so remote clients could only be attackers.
"""
from __future__ import annotations

import base64
import binascii
import hmac
import ipaddress
import logging
import secrets
import time
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from ..config import Settings
from ..storage.private_file import write_private
from .origin_guard import origin_allowed

log = logging.getLogger(__name__)

TOKEN_BYTES = 32
MIN_TOKEN_LEN = 32
WS_UNAUTHORIZED = 4401
TokenSource = Literal["env", "file", "generated"]

# Paths served without a token (both router prefixes).
EXEMPT_PATHS = frozenset(f"{prefix}{path}" for prefix in ("/api", "/api/v1")
                         for path in ("/health", "/auth/bootstrap", "/auth/challenge"))
CHALLENGE_PREFIX = "opendex-backend:"   # these four: the same strings in frontend/src/lib/apiToken.js
URL_PREFIX = "opendex-url:"
WS_PROTOCOL = "opendex"
WS_TOKEN_PROTOCOL = "opendex.token."   # noqa: S105


class RemoteBindRefused(RuntimeError):
    """Refusing to listen beyond loopback without an explicit token and an explicit opt-in."""


# ---------------------------------------------------------------------------------------------------- token store


def load_or_create_token(settings: Settings) -> tuple[str, TokenSource]:
    """The API token and where it came from. A configured token wins; otherwise the per-user file is reused, or
    created (0600) with 256 bits of randomness."""
    configured = (settings.API_TOKEN or "").strip()
    if configured:
        if len(configured) < MIN_TOKEN_LEN:
            raise ValueError(f"OPENDEX_API_TOKEN en az {MIN_TOKEN_LEN} karakter olmalı.")
        return configured, "env"
    path = Path(settings.API_TOKEN_FILE).expanduser()
    try:
        existing = path.read_text(encoding="utf-8").strip()
        if len(existing) >= MIN_TOKEN_LEN:
            return existing, "file"
    except OSError:
        pass
    token = secrets.token_urlsafe(TOKEN_BYTES)
    write_private(path, token)
    log.info("🔐 [Auth] Yeni API anahtarı üretildi → %s", path)
    return token, "generated"


def is_loopback_host(host: str) -> bool:
    host = (host or "").strip().lower()
    if host in ("localhost", ""):
        return host == "localhost"
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def check_bind_policy(settings: Settings, source: TokenSource) -> None:
    """Loopback: always. Anything else: only with OPENDEX_ALLOW_REMOTE=true and a token set explicitly."""
    if is_loopback_host(settings.HTTP_HOST):
        return
    if not settings.ALLOW_REMOTE:
        raise RemoteBindRefused(
            f"OPENDEX_HTTP_HOST={settings.HTTP_HOST!r} loopback dışı bir adres. Bu API kimlik doğrulamasını yalnız "
            "API anahtarıyla yapar; uzak erişim için OPENDEX_ALLOW_REMOTE=true VE OPENDEX_API_TOKEN ayarlanmalı."
        )
    if source != "env":
        raise RemoteBindRefused(
            "OPENDEX_ALLOW_REMOTE=true ama OPENDEX_API_TOKEN ayarlı değil: kendiliğinden üretilen bir anahtar hiç "
            "kimseye verilmedi, uzak istemciler ancak saldırgan olabilir. Anahtarı açıkça ayarlayın."
        )


# ---------------------------------------------------------------------------------------------------- middleware


def _presented_token(scope: Scope, headers: Headers) -> str | None:
    auth = headers.get("authorization")
    if auth and auth[:7].lower() == "bearer ":
        return auth[7:].strip() or None
    if scope["type"] == "websocket":
        for offered in scope.get("subprotocols") or ():
            if offered.startswith(WS_TOKEN_PROTOCOL):
                packed = offered[len(WS_TOKEN_PROTOCOL):]
                try:
                    return base64.urlsafe_b64decode(packed + "=" * (-len(packed) % 4)).decode("utf-8")
                except (binascii.Error, ValueError):
                    return None
    return None


def sign_url(token: str, address: str, expires: int) -> str:
    """`address` (path and query) with the signature that opens it until `expires` (Unix seconds)."""
    signature = hmac.new(token.encode("utf-8"), f"{URL_PREFIX}{expires}:{address}".encode(), "sha256").hexdigest()
    return f"{address}{'&' if '?' in address else '?'}sig={expires}.{signature}"


def _has_signed_url(scope: Scope, token: str) -> bool:
    """A GET whose address ends with a `sig` that this backend's token made and that has not run out."""
    if scope["type"] != "http" or scope.get("method") != "GET":
        return False
    path = scope.get("raw_path") or scope["path"].encode("utf-8")
    presented = (path.split(b"?")[0] + b"?" + scope.get("query_string", b"")).decode("latin-1")
    address, found, signature = presented.rpartition("sig=")
    expires = signature.partition(".")[0]
    if not found or address[-1] not in "?&" or not (expires.isascii() and expires.isdigit() and len(expires) <= 12):
        return False
    if int(expires) < time.time():
        return False
    return hmac.compare_digest(presented.encode("latin-1"), sign_url(token, address[:-1], int(expires)).encode())


def describe_client(scope: Scope) -> str:
    """Who knocked, for the rejection log: the page's Origin / Referer (which UI instance — dev server, built page, another
    port) and the program (User-Agent), plus the peer's port (`netstat -ano` maps it to a process). Headers only — the
    presented token is never read into the log."""
    headers = Headers(scope=scope)
    client = scope.get("client")
    parts = [f"origin={headers.get('origin') or '-'}"]
    if referer := headers.get("referer"):
        parts.append(f"referer={referer[:80]}")
    parts.append(f"ua={(headers.get('user-agent') or '-')[:90]}")
    if client:
        parts.append(f"peer={client[0]}:{client[1]}")
    return " ".join(parts)


def _choosing_our_protocol(send: Send) -> Send:
    """A browser drops a WebSocket whose offered subprotocols are all ignored: the accept names ours (never the token's)."""
    async def answer(message: Message) -> None:
        await send({**message, "subprotocol": WS_PROTOCOL} if message["type"] == "websocket.accept" else message)

    return answer


class ApiAuthMiddleware:
    def __init__(self, app: ASGIApp, *, token: str) -> None:
        if len(token) < MIN_TOKEN_LEN:
            raise ValueError("API token too short")
        self.app = app
        self._token = token.encode("utf-8")
        self._last_failure_log = 0.0
        self._failures_since_log = 0

    def protects(self, path: str) -> bool:
        return (path.startswith("/api/") or path == "/api" or path.startswith("/ws/")) and path not in EXEMPT_PATHS

    def authorized(self, scope: Scope) -> bool:
        presented = _presented_token(scope, Headers(scope=scope))
        if presented is None:
            return _has_signed_url(scope, self._token.decode("utf-8"))
        return hmac.compare_digest(presented.encode("utf-8"), self._token)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket") or not self.protects(scope["path"]):
            await self.app(scope, receive, send)
            return
        if self.authorized(scope):
            answers = scope["type"] == "websocket" and WS_PROTOCOL in (scope.get("subprotocols") or ())
            await self.app(scope, receive, _choosing_our_protocol(send) if answers else send)
            return

        self._log_failure(scope)
        if scope["type"] == "http":
            response = JSONResponse(
                {"detail": "API anahtarı gerekli."}, status_code=401, headers={"WWW-Authenticate": "Bearer"}
            )
            await response(scope, receive, send)
        else:
            await receive()                                    # websocket.connect
            await send({"type": "websocket.close", "code": WS_UNAUTHORIZED})

    def _log_failure(self, scope: Scope) -> None:
        """One warning per 10 s at most: a stuck client must not fill the log, an attacker must not either."""
        self._failures_since_log += 1
        now = time.monotonic()
        if now - self._last_failure_log < 10.0:
            return
        log.warning(
            "🔐 [Auth] %s %s anahtarsız/yanlış anahtarla reddedildi (%d istek) — %s",
            scope["type"], scope["path"], self._failures_since_log, describe_client(scope),
        )
        self._last_failure_log = now
        self._failures_since_log = 0


# ---------------------------------------------------------------------------------------------------- routes

router = APIRouter()


@router.get("/health")
async def health(request: Request):
    """Liveness only — no device state, no configuration, nothing an unauthenticated caller could use."""
    return {"ok": True, "version": request.app.version, "auth": "bearer"}


@router.get("/auth/challenge")
async def challenge(request: Request, nonce: Annotated[str, Query(pattern=r"^[0-9a-f]{32,128}$")]):
    """Proof that this process holds the API token (see the module docstring); the token itself never leaves."""
    proof = hmac.new(request.app.state.api_token.encode(), (CHALLENGE_PREFIX + nonce).encode(), "sha256").hexdigest()
    return JSONResponse({"proof": proof}, headers={"Cache-Control": "no-store"})


@router.get("/auth/bootstrap")
async def bootstrap(request: Request):
    """The token, for a browser page served from one of the app's own origins (OPENDEX_TOKEN_BOOTSTRAP only)."""
    settings: Settings = request.app.state.ctx.settings
    if not settings.TOKEN_BOOTSTRAP:
        raise HTTPException(status_code=404)
    origin = request.headers.get("origin")
    if not origin or not origin_allowed(origin, settings.CORS_ORIGINS):
        # No Origin: not a browser page — a local program reads the token file instead.
        raise HTTPException(status_code=403, detail="Bu uç yalnız uygulamanın kendi arayüzüne açıktır.")
    return JSONResponse({"token": request.app.state.api_token}, headers={"Cache-Control": "no-store"})
