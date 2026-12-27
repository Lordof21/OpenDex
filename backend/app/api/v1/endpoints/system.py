"""The backend process itself (app/lifecycle.py)."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app import lifecycle
from app.api.deps import ApiProblem, AppContextDep
from app.windows import codec_choice, codec_report

router = APIRouter(prefix="/system", tags=["system"])


class AwayState(BaseModel):
    away: bool


@router.post("/away")
async def set_away(ctx: AppContextDep, body: AwayState):
    """Nobody is at the PC (locked, asleep, privacy mode): the windows' pictures pause; false brings them back. The shell
    knows when; the interface tells the backend and, on start, always says false."""
    if ctx.window_manager is not None:
        await ctx.window_manager.set_away(body.away)
    return {"ok": True}


class Decodable(BaseModel):
    codecs: list[Literal["h265", "h264", "av1"]] = Field(min_length=1, max_length=3)


@router.post("/decodable")
async def set_decodable(ctx: AppContextDep, body: Decodable):
    """The video codecs the interface can really decode on this computer, best first. Open windows whose codec is no longer among them
    start again with the best one that is."""
    changed = codec_choice.set_decodable(body.codecs)
    codec_report.changed()
    if changed and ctx.window_manager is not None:
        await ctx.window_manager.apply_quality_settings()
    return {"ok": True, "auto": codec_choice.resolve("auto")}


@router.get("/codecs")
async def get_codecs():
    """Which video codecs the bound phone encodes and this computer decodes, and what each choice in the settings comes to — as last
    learned (no device access): {phone: none|asking|silent|known, encoders: {codec: hw|hybrid|sw}|null, decodable: [codec]|null,
    used: {choice: codec}}. The same object is pushed as the `video_codecs_update` event."""
    return codec_report.snapshot()


@router.post("/shutdown", status_code=202)
async def shutdown():
    """Ends the backend gracefully — the desktop shell's "quit": windows close and the phone's servers stop before the
    process exits. 409 when this process was not started by the backend's own runner (nothing to stop)."""
    if not lifecycle.request_exit("api"):
        raise ApiProblem(409, "cannot_shutdown", "Bu süreç kapatılamaz (sunucu backend tarafından başlatılmadı).")
    return {"ok": True}
