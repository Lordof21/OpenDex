"""The backend process itself (app/lifecycle.py)."""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from app import lifecycle
from app.api.deps import ApiProblem, AppContextDep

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


@router.post("/shutdown", status_code=202)
async def shutdown():
    """Ends the backend gracefully — the desktop shell's "quit": windows close and the phone's servers stop before the
    process exits. 409 when this process was not started by the backend's own runner (nothing to stop)."""
    if not lifecycle.request_exit("api"):
        raise ApiProblem(409, "cannot_shutdown", "Bu süreç kapatılamaz (sunucu backend tarafından başlatılmadı).")
    return {"ok": True}
