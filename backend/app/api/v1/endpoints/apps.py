"""App registry, launcher apps, and icon extraction endpoints."""
from __future__ import annotations

import logging

from fastapi import APIRouter, Path, Request, Response
from pydantic import BaseModel, Field

from app.api.deps import ApiProblem, AppContextDep, no_device
from app.apps import dropped_files, icon_service
from app.events import spawn_background
from app.schemas import PACKAGE_PATTERN, AppInfo, RegistryDiff

log = logging.getLogger(__name__)
router = APIRouter()


@router.get("/apps", response_model=list[AppInfo])
async def get_apps(ctx: AppContextDep):
    """Lists launcher apps installed on the attached Android device."""
    serial = await ctx.ensure_device()
    if serial is None:
        raise no_device()
    return await ctx.app_registry.list_launcher_apps(serial)


# An icon only changes when the user refreshes it (the desktop then asks with a new `?v=`), so the page may keep it for a day.
ICON_CACHE_CONTROL = "private, max-age=86400"


def _icon_response(icon_bytes: bytes, etag: str | None, request: Request) -> Response:
    # Vary: the page asks for one address both as <img> (no Origin, no CORS header) and with fetch (needs one): the browser
    # must not answer the second from the first's cached copy.
    headers = {"Cache-Control": ICON_CACHE_CONTROL, "Vary": "Origin"}
    if etag:
        headers["ETag"] = etag
        if request.headers.get("if-none-match") == etag:
            return Response(status_code=304, headers=headers)
    return Response(content=icon_bytes, media_type="image/png", headers=headers)


@router.get("/apps/icon-v2/{package}")
async def get_app_icon(
    request: Request, ctx: AppContextDep, package: str = Path(pattern=PACKAGE_PATTERN, max_length=255), force: bool = False,
):
    """Retrieves high-resolution app icon bytes from the on-disk cache or extracts via ADB.

    A cached icon is served WITHOUT a phone (it is on this PC's disk): the desktop shows its icons while the phone is still binding, and a
    phone that is away no longer turns every icon into a letter. Only an icon never seen before needs the device.
    """
    if not force:
        hit = icon_service.cached_icon(package)
        if hit is not None:
            return _icon_response(hit[0], hit[1], request)
    serial = await ctx.ensure_device()
    if serial is None:
        raise no_device()
    icon_bytes = await icon_service.get_app_icon_bytes(ctx.adb, serial, package, force=force)
    if not icon_bytes:
        raise ApiProblem(404, "icon_not_found", "Icon bulunamadı.")
    hit = icon_service.cached_icon(package)
    return _icon_response(icon_bytes, hit[1] if hit else None, request)


@router.post("/apps/icon-v2/{package}/refresh")
async def force_refresh_app_icon(ctx: AppContextDep, package: str = Path(pattern=PACKAGE_PATTERN, max_length=255)):
    """Forces re-extraction and cache update of an app icon."""
    serial = await ctx.ensure_device()
    if serial is None:
        raise no_device()
    result = await icon_service.force_reextract_icon(ctx.adb, serial, package)
    return result


@router.post("/apps/refresh", response_model=RegistryDiff)
async def refresh_apps(ctx: AppContextDep):
    """Refreshes installed app registry against device state."""
    serial = await ctx.ensure_device()
    if serial is None or ctx.android_id is None:
        raise no_device()
    return await ctx.app_registry.refresh_registry(serial, ctx.android_id)


class InstallRequest(BaseModel):
    path: str = Field(min_length=1, max_length=4096)       # a PC file the user dropped or picked (granted to the file manager)


class InstallOutcome(BaseModel):
    ok: bool
    code: str
    detail: str | None = None
    phone_path: str | None = None


@router.post("/apps/install", response_model=InstallOutcome)
async def install_apk(ctx: AppContextDep, body: InstallRequest):
    """Installs a dropped APK (or .apks/.xapk/.apkm bundle). A refusal the user can lift leaves the file in the phone's
    Download/OpenDeX instead (`phone_path`)."""
    serial = ctx.serial
    if serial is None:
        raise no_device("Bağlı cihaz yok.")
    local = ctx.fs.local.canonical(body.path)
    try:
        result = await dropped_files.install(ctx.adb, serial, local)
    except dropped_files.UnreadableFile as exc:
        raise ApiProblem(422, "unreadable_package", "Dosya okunamadı ya da bir uygulama paketi değil.") from exc
    if result.phone_path is not None:
        spawn_background(ctx.companion.file_left(serial, result.phone_path), "companion-file-left")
    return InstallOutcome(**result.__dict__)
