"""Clipboard between the PC and the phone (the flyout's "Pano" row)."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from app.api.deps import ApiProblem, AppContextDep
from app.clipboard.sync import ClipboardError, Synced
from app.storage import settings_db

router = APIRouter(prefix="/clipboard", tags=["clipboard"])

_WORDS = {
    "pc_empty": "Bilgisayarın panosu boş.",
    "phone_empty": "Telefonun panosu boş.",
    "too_large": "Panodaki içerik 10 MB'tan büyük; dosya olarak gönderin.",
    "unavailable": "Telefon panoya hazır değil.",
}


class ClipboardLast(BaseModel):
    direction: Literal["to_phone", "to_pc"]
    kind: Literal["text", "image"]
    at: float


class ClipboardState(BaseModel):
    mode: Literal["manual", "auto"]
    supported: bool
    last: ClipboardLast | None = None


class ModeRequest(BaseModel):
    mode: Literal["manual", "auto"]


def _last(synced: Synced | None) -> ClipboardLast | None:
    return ClipboardLast(**synced.__dict__) if synced else None


async def _state(ctx) -> ClipboardState:
    settings = await settings_db.get_project_settings()
    return ClipboardState(mode=settings.clipboard_mode, supported=ctx.clipboard_phone.supported(), last=_last(ctx.clipboard.last))


@router.get("", response_model=ClipboardState)
async def clipboard_state(ctx: AppContextDep):
    return await _state(ctx)


@router.put("/mode", response_model=ClipboardState)
async def set_mode(ctx: AppContextDep, body: ModeRequest):
    settings = await settings_db.get_project_settings()
    await settings_db.save_project_settings(settings.model_copy(update={"clipboard_mode": body.mode}))
    return await _state(ctx)


async def _move(action) -> ClipboardLast:
    try:
        return _last(await action())
    except ClipboardError as exc:
        raise ApiProblem(409, f"clipboard_{exc.code}", _WORDS.get(exc.code, "Pano aktarılamadı."))
    except OSError as exc:
        raise ApiProblem(502, "clipboard_failed", "Pano aktarılamadı.", reason=str(exc))


@router.post("/send", response_model=ClipboardLast)
async def send(ctx: AppContextDep):
    """PC → phone."""
    return await _move(ctx.clipboard.send)


@router.post("/fetch", response_model=ClipboardLast)
async def fetch(ctx: AppContextDep):
    """Phone → PC."""
    return await _move(ctx.clipboard.fetch)
