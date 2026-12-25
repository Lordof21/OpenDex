"""OpenDeX API v1 Central Router.

Aggregates all sub-routers from endpoints/ into a single cohesive api_router.
"""
from fastapi import APIRouter

from .endpoints import (
    adb_setup,
    apps,
    audio,
    clipboard,
    companion,
    devices,
    diagnostics,
    fs,
    input,
    links,
    notifications,
    pairing,
    settings,
    system,
    telemetry,
    updates,
    windows,
)

api_router = APIRouter()

api_router.include_router(devices.router, tags=["devices"])
api_router.include_router(adb_setup.router, tags=["adb"])
api_router.include_router(pairing.router, tags=["pairing"])
api_router.include_router(apps.router, tags=["apps"])
api_router.include_router(windows.router, tags=["windows"])
api_router.include_router(settings.router, tags=["settings"])
api_router.include_router(audio.router, tags=["audio"])
api_router.include_router(input.router, tags=["input"])
api_router.include_router(notifications.router, tags=["notifications"])
api_router.include_router(diagnostics.router, tags=["diagnostics"])
api_router.include_router(system.router, tags=["system"])
api_router.include_router(telemetry.router, tags=["telemetry"])
api_router.include_router(fs.router, tags=["fs"])
api_router.include_router(updates.router, tags=["updates"])
api_router.include_router(clipboard.router)
api_router.include_router(links.router)
api_router.include_router(companion.router)
