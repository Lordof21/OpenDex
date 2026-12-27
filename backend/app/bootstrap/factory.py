"""Builds the FastAPI application around an AppContext."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .. import logging_config
from ..api import auth as api_auth
from ..api.deps import ApiProblem
from ..api.hardening import BodyLimitMiddleware, SecurityHeadersMiddleware
from ..api.origin_guard import LOCAL_ORIGIN_REGEX, OriginGuardMiddleware
from ..api.v1 import api_router
from ..api.websockets import ws_router
from ..config import Settings, get_settings
from ..device import daemon_auth
from ..device.adb import AdbError
from ..fs.errors import FsError
from ..lifecycle import watch_parent
from ..storage import settings_db
from ..streams.broadcaster import report_stream_health
from ..version import APP_VERSION
from .context import AppContext

log = logging.getLogger("app.main")  # one logger for the whole composition root (logging_config keys on this name)


@asynccontextmanager
async def lifespan(app: FastAPI):
    ctx: AppContext = app.state.ctx
    logging_config.setup(ctx.settings.LOG_LEVEL)
    server_path = ctx.settings.SCRCPY_SERVER_PATH
    log.info(
        "📦 [scrcpy] sunucu: %s (%s)%s", ctx.settings.SCRCPY_SERVER_FLAVOR, server_path,
        "" if server_path.is_file() else " — DOSYA YOK",
    )
    await settings_db.init(ctx.settings.DB_PATH)
    ctx.device_tracker.start()
    ctx.device_manager.enable_identity_resolution()
    if ctx.settings.FS_ENABLED:
        await ctx.fs.start()
    ctx.bootstrap_task = asyncio.create_task(
        ctx.device_bootstrap(), name="device-bootstrap"
    )
    ctx.stream_health_task = asyncio.create_task(
        report_stream_health(ctx.broadcasters), name="stream-health"
    )
    # Passive-only background listener (Cihaz Geçiş Planı §3.2/§7.1) — never
    # calls adb connect itself, just tracks which known devices are reachable
    # via Wireless Debugging. Connecting on that information is auto_wireless's job (one paired phone, one advert, never
    # while the user has disconnected).
    await ctx.mdns.start_persistent_connect_listener()
    ctx.auto_wireless.start()
    ctx.updates.start()
    ctx.clipboard.start()
    ctx.companion.start()
    parent_watch = asyncio.create_task(watch_parent(), name="parent-watch")
    try:
        yield {"ctx": ctx}
    finally:
        parent_watch.cancel()
        await ctx.auto_wireless.stop()
        await ctx.mdns.stop_persistent_connect_listener()
        if ctx.settings.FS_ENABLED:
            await ctx.fs.stop()
        await ctx.shutdown()
        await ctx.device_manager.stop_identity_resolution()
        await ctx.device_tracker.stop()


def _load_daemon_token(settings: Settings) -> str | None:
    """The key the on-device daemon is started with (device/daemon_auth.py). If the key file cannot be read or written
    the backend still runs: no key means no daemon shell, so device commands simply keep going through adb."""
    try:
        return daemon_auth.load_or_create_token(settings.DAEMON_TOKEN_FILE)
    except OSError as exc:
        log.warning(
            "🔐 [Daemon] Anahtar dosyası kullanılamadı (%s): %s — cihaz kabuk komutları adb üzerinden çalışacak.",
            settings.DAEMON_TOKEN_FILE, exc,
        )
        return None


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    # Refuse to build an app that would listen beyond loopback without an explicit token (api_auth docstring).
    api_token, token_source = api_auth.load_or_create_token(settings)
    api_auth.check_bind_policy(settings, token_source)
    daemon_token = _load_daemon_token(settings)
    log.info("🔐 [Auth] API anahtarı kaynağı: %s (%s)", token_source, settings.API_TOKEN_FILE if token_source != "env" else "env")  # noqa: S105

    docs = settings.API_DOCS
    app = FastAPI(
        title="OpenDeX Backend", version=APP_VERSION, lifespan=lifespan,
        docs_url="/docs" if docs else None, redoc_url=None, openapi_url="/openapi.json" if docs else None,
    )
    # ONE live context object; routes and websockets read app.state.ctx so
    # mutable fields (serial, android_id) are never stale copies.
    app.state.ctx = AppContext(settings, daemon_token=daemon_token, api_token=api_token)
    app.state.api_token = api_token

    # Middleware order (add_middleware: last added = outermost). Request path, outer → inner:
    #   SecurityHeaders (nosniff / no-store on EVERY response — the 401/403/411/413 the layers below answer included)
    #   OriginGuard (foreign page / rebound host → 403/4403)
    #   BodyLimit   (oversized body → 413 before anything reads it)
    #   CORS        (answers preflights; decorates 401s so the UI can read them)
    #   ApiAuth     (bearer token → 401/4401 before any route)
    #   OpId, routes
    app.add_middleware(logging_config.OpIdMiddleware)
    app.add_middleware(api_auth.ApiAuthMiddleware, token=api_token)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_origin_regex=LOCAL_ORIGIN_REGEX,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(BodyLimitMiddleware, max_bytes=settings.MAX_BODY_BYTES)
    app.add_middleware(
        OriginGuardMiddleware,
        allowed_origins=settings.CORS_ORIGINS,
        allowed_hosts=settings.ALLOWED_HOSTS,
    )
    app.add_middleware(SecurityHeadersMiddleware)
    @app.exception_handler(FsError)
    async def _fs_error(_request, exc: FsError):
        # `detail` stays the human sentence (what api.js shows); `code` is what the UI switches on.
        return JSONResponse(
            status_code=exc.status, content={"detail": exc.message, "code": exc.code, "path": exc.path, "reason": exc.detail},
        )

    @app.exception_handler(ApiProblem)
    async def _api_problem(_request, exc: ApiProblem):
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail, "code": exc.code, "reason": exc.reason})

    @app.exception_handler(AdbError)
    async def _adb_error(_request, exc: AdbError):
        # An adb command that nobody caught used to end as a 500 with a page-long traceback per request. The phone being
        # offline / unauthorized is an everyday condition: one log line, a 503 the UI can show.
        text = (exc.stderr or "").lower()
        code = "adb_failed"
        if "unauthorized" in text:
            code = "adb_unauthorized"
            detail = "Telefon bu bilgisayara izin vermedi — telefondaki “USB hata ayıklamaya izin ver” penceresini onaylayın."
        elif "offline" in text:
            code = "adb_offline"
            detail = "Telefon adb’de çevrimdışı görünüyor (device offline). Kabloyu çıkarıp takın ya da USB hata ayıklamayı kapatıp açın."
        elif "no devices" in text or "not found" in text:
            code = "adb_not_found"
            detail = "Telefon bulunamadı."
        else:
            detail = f"adb komutu başarısız: {(exc.stderr or '').strip()[:200]}"
        log.warning("[API] adb hatası: %s", detail)
        return JSONResponse(status_code=503, content={"detail": detail, "code": code, "reason": (exc.stderr or "").strip()[:200]})

    for prefix in ("/api", "/api/v1"):
        app.include_router(api_auth.router, prefix=prefix)
        app.include_router(api_router, prefix=prefix)
    app.include_router(ws_router)
    return app
