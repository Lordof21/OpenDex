"""Telemetry endpoints: live per-app CPU/stream rates (/telemetry) and device-load history (/telemetry/load)."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel

from app.api.deps import AppContextDep
from app.storage import settings_db

router = APIRouter(tags=["telemetry"])


@router.get("/telemetry")
async def get_telemetry(ctx: AppContextDep):
    """One shared, cached sample (younger than ~1 s is reused): polling it from several panels costs one adb round trip.
    A figure that could not be measured is `null`, never 0."""
    return await ctx.telemetry.snapshot()


@router.get("/telemetry/load")
async def get_device_load(
    ctx: AppContextDep,
    minutes: float = Query(default=15.0, ge=1.0, le=120.0),
    since: Annotated[float | None, Query(ge=0.0)] = None,
):
    """Samples of the last `minutes`, the markers on the same timeline, current findings and background command
    rates. `active` is False while no phone is bound (the history of the last session is still returned). `since`
    (a sample's `t`): only what is newer — an incremental refresh for a client that already holds the rest."""
    return ctx.load_monitor.snapshot(minutes, since)


class LoadMonitorSwitch(BaseModel):
    enabled: bool


@router.put("/telemetry/load/monitor")
async def put_load_monitor(body: LoadMonitorSwitch, ctx: AppContextDep):
    """The Telefon Yükü switch. Off: the phone is not read for the panel any more (no CPU/temperature/power polling) until
    it is switched on again; the choice is kept across restarts. Events and the commands OpenDeX sends are counted on this
    computer and stay available either way. Answers `{enabled, active}`."""
    previous = await settings_db.get_project_settings()
    if previous.device_load_monitor != body.enabled:
        await settings_db.save_project_settings(previous.model_copy(update={"device_load_monitor": body.enabled}))
    await ctx.load_monitor.set_wanted(body.enabled)
    snap = ctx.load_monitor.snapshot(1.0)
    return {"enabled": snap["enabled"], "active": snap["active"]}
