"""Global application settings and desktop layout endpoints."""
from __future__ import annotations

import contextlib
import logging
from typing import Any

from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError

from app.api.deps import AppContextDep, no_device
from app.events import spawn_background
from app.schemas import AppLayoutEntry, ProjectSettings
from app.storage import settings_db

log = logging.getLogger(__name__)
router = APIRouter()


@router.get("/settings", response_model=ProjectSettings)
async def get_settings_endpoint():
    """Retrieves current global project settings."""
    return await settings_db.get_project_settings()


@router.put("/settings", response_model=ProjectSettings)
async def put_settings(body: ProjectSettings, ctx: AppContextDep):
    """Replaces all settings and applies live quality/audio reconfigurations. To change some of them: PATCH."""
    return await _apply(ctx, *await settings_db.update_project_settings(lambda _now: _settled(body)))


@router.patch("/settings", response_model=ProjectSettings)
async def patch_settings(body: dict[str, Any], ctx: AppContextDep):
    """Changes only the settings that are named; the others keep the value they have at that moment, whoever set it. 422 when a value
    is not allowed. Applies them like PUT."""
    try:
        before, after = await settings_db.update_project_settings(
            lambda now: _settled(ProjectSettings.model_validate({**now.model_dump(), **body})))
    except ValidationError as exc:
        raise RequestValidationError([{**error, "loc": ("body", *error["loc"])} for error in exc.errors(include_url=False)]) from exc
    return await _apply(ctx, before, after)


def _settled(body: ProjectSettings) -> ProjectSettings:
    """The settings as they are stored: some of them follow from others."""
    _MODE_TO_MAX_SIZE = {
        "fixed_1080p": 1920,
        "1080p": 1920,
        "fixed_1200p": 1920,
        "tablet": 1920,
        "fixed_1440p": 2560,
        "2k": 2560,
        "fixed_1600p": 2560,
        "2.5k": 2560,
        "dynamic": 0,
        "dynamic_fit": 0,
        "dynamic_fix": 0,
    }
    derived = _MODE_TO_MAX_SIZE.get(body.resolution_mode)
    if derived is not None and body.dynamic_resolution_enabled:
        body = body.model_copy(update={"max_size": derived})

    # Whenever the user selects DeX (pc) or İkisi (both) output, audio must be enabled and raw PCM codec used
    if body.audio_output_mode in ("pc", "both"):
        body = body.model_copy(update={"enable_audio": True, "audio_codec": "raw"})
    return body


async def _apply(ctx: AppContextDep, previous: ProjectSettings, body: ProjectSettings) -> ProjectSettings:
    if (body.update_check_enabled, body.update_channel) != (previous.update_check_enabled, previous.update_channel):
        ctx.updates.settings_changed()      # the update schedule looks at its switches again now

    if body.auto_connect_wireless != previous.auto_connect_wireless:
        await ctx.note_last_phone()

    if body.phone_over_lock != previous.phone_over_lock:
        spawn_background(ctx.companion.tell_app(), "companion-over-lock")     # the door opens the app, which takes a moment

    serial = ctx.serial or (await ctx.ensure_device())
    if body.enable_audio and body.audio_output_mode in ("pc", "both"):
        if serial:
            try:
                await ctx.session_audio.start_session_audio(serial, output_mode=body.audio_output_mode)
            except Exception as exc:
                log.warning("start_session_audio failed on settings update: %s", exc)
    else:
        if serial:
            with contextlib.suppress(Exception):
                await ctx.session_audio.stop_session_audio(serial=serial)

    if (previous.audio_output_mode, previous.enable_audio) != (body.audio_output_mode, body.enable_audio):
        # Per-app audio: windows whose app has no saved preference follow the new default route.
        await ctx.app_audio.on_default_route_changed()

    if previous.multi_audio_focus_policy != body.multi_audio_focus_policy:
        # "ask" / "always" / "never": the lease re-decides at once (and a user's earlier "turn it off" no longer holds).
        await ctx.multi_audio_focus.on_policy_changed()

    # "OpenDeX yönetsin" / "Sistem varsayılanı" (phone_footprint, and the USB guard / multi-focus policy it lists): a persistent
    # value is written or removed now, a lease re-decides. A no-op when none of them changed.
    await ctx.phone_footprint.on_settings_saved(body)

    if previous.audio_sync_offset_ms != body.audio_sync_offset_ms:
        # "İkisi": the fine tune applies at once (the phone's playout is retuned in place).
        await ctx.app_audio.on_sync_changed()

    quality_changed = (
        previous.max_fps != body.max_fps
        or previous.video_bit_rate != body.video_bit_rate
        or getattr(previous, "video_codec", "auto") != getattr(body, "video_codec", "auto")
        or (previous.max_size != body.max_size and not body.dynamic_resolution_enabled)
    )
    if quality_changed:
        await ctx.window_manager.apply_quality_settings()
    return body


@router.get("/layout", response_model=list[AppLayoutEntry])
async def get_layout(ctx: AppContextDep):
    """Retrieves saved desktop icon grid layout for current device.

    No device yet is an ANSWER OF ITS OWN (409), not an empty layout: the desktop used to read `[]` here right after start, took it for
    "nothing saved", built the default layout and saved it over the user's real one.
    """
    if ctx.android_id is None:
        raise no_device()
    return await settings_db.get_app_layout(ctx.android_id)


@router.put("/layout", response_model=list[AppLayoutEntry])
async def put_layout(body: list[AppLayoutEntry], ctx: AppContextDep):
    """Persists desktop icon positions for current device."""
    if ctx.android_id is None:
        raise no_device()
    await settings_db.save_app_layout(ctx.android_id, body)
    return body
