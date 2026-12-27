"""Clipboard between the PC and the phone (the flyout's "Pano" row)."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from app.api.deps import ApiProblem, AppContextDep
from app.clipboard.sync import ClipboardError, Synced
from app.storage import settings_db
from app.web_address import link_from_copied
from app.windows import page_links

router = APIRouter(prefix="/clipboard", tags=["clipboard"])

_WORDS = {
    "pc_empty": "Bilgisayarın panosu boş.",
    "phone_empty": "Telefonun panosu boş.",
    "too_large": "Panodaki içerik 10 MB'tan büyük; dosya olarak gönderin.",
    "unavailable": "Telefon panoya hazır değil.",
    "no_link": "Panoda tek bir güvenli (https) bağlantı yok.",
}


class ClipboardLast(BaseModel):
    direction: Literal["to_phone", "to_pc", "offered"]
    kind: Literal["text", "image"]
    at: float
    # Where it came from (the phone app in front when it was copied) and, for ONE web address, its site — never the address, never other content.
    package: str | None = None
    host: str | None = None


class ClipboardState(BaseModel):
    mode: Literal["manual", "auto", "links"]
    supported: bool
    last: ClipboardLast | None = None


class ModeRequest(BaseModel):
    mode: Literal["manual", "auto", "links"]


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
        return ClipboardLast(**(await action()).__dict__)
    except ClipboardError as exc:
        raise ApiProblem(409, f"clipboard_{exc.code}", _WORDS.get(exc.code, "Pano aktarılamadı.")) from exc
    except OSError as exc:
        raise ApiProblem(502, "clipboard_failed", "Pano aktarılamadı.", reason=str(exc)) from exc


@router.post("/send", response_model=ClipboardLast)
async def send(ctx: AppContextDep):
    """PC → phone."""
    return await _move(ctx.clipboard.send)


@router.post("/fetch", response_model=ClipboardLast)
async def fetch(ctx: AppContextDep):
    """Phone → PC."""
    return await _move(ctx.clipboard.fetch)


class ClipboardLink(BaseModel):
    url: str
    host: str


async def _link_of(read) -> ClipboardLink:
    try:
        text = await read()
    except ClipboardError as exc:
        raise ApiProblem(409, f"clipboard_{exc.code}", _WORDS.get(exc.code, "Pano okunamadı.")) from exc
    except OSError as exc:
        raise ApiProblem(502, "clipboard_failed", "Pano okunamadı.", reason=str(exc)) from exc
    url = link_from_copied(text)
    if url is None:
        raise ApiProblem(409, "clipboard_no_link", _WORDS["no_link"])
    return ClipboardLink(url=url, host=page_links.site_of(url))


@router.post("/link", response_model=ClipboardLink)
async def link(ctx: AppContextDep):
    """The https address on this PC's clipboard, for "Telefonda aç". Read only now, because the user pressed the button (the manual mode
    reads nothing otherwise); nothing but a single https address is ever returned, and private content is not looked at."""
    return await _link_of(ctx.clipboard.pc_line)


@router.post("/phone-link", response_model=ClipboardLink)
async def phone_link(ctx: AppContextDep):
    """The https address on the PHONE's clipboard, for "PC'de aç" (the other way round). Same rules: read now, in any mode, one address or nothing."""
    return await _link_of(ctx.clipboard.phone_line)
