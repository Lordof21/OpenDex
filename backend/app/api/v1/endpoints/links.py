"""Web links between the phone and this PC (windows/page_links.py): the page a window shows, and a link opened on the phone."""
from __future__ import annotations

from functools import partial
from typing import Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from app.api.deps import ApiProblem, AppContextDep, no_device
from app.windows import page_links

router = APIRouter(tags=["links"])

class PageLinkReply(BaseModel):
    window_id: str | None = None
    package: str | None = None
    available: bool
    url: str | None = None
    host: str | None = None
    position_ms: int | None = None
    video: bool = False
    reason: str | None = None


class LinkRequest(BaseModel):
    url: str = Field(min_length=1, max_length=4096)


class ViewerReply(BaseModel):
    package: str


class OpenOnPhoneRequest(BaseModel):
    url: str = Field(min_length=1, max_length=4096)
    # "window": the link opens in a DeX window of `package` (the app that handles it — /links/viewer); the window may still be opening.
    # "phone": on the phone's own screen.
    target: Literal["window", "phone"] = "window"
    package: str | None = Field(default=None, max_length=200)


class OpenOnPhoneReply(BaseModel):
    ok: bool
    host: str
    target: Literal["window", "phone"]
    package: str | None = None


class PauseRequest(BaseModel):
    # The window whose app plays, or the app itself (the Media Center knows sessions, not windows).
    window_id: str | None = Field(default=None, max_length=64)
    package: str | None = Field(default=None, max_length=200)


class PauseReply(BaseModel):
    paused: bool


@router.get("/windows/{window_id}/page-link", response_model=PageLinkReply)
async def window_page_link(window_id: str, ctx: AppContextDep, fresh: bool = False):
    """The page this window's app shows, when it says so (asked only now, kept a few seconds): "Tarayıcıda aç" is offered only where
    there is an address. Never an error for "no page" — `available: false` and why."""
    session = ctx.window_manager.get_session(window_id)
    if session is None:
        raise ApiProblem(404, "window_not_found", "Pencere bulunamadı.")
    display = "0" if session.state.handoff_to_phone else str(session.state.display_id or "")
    lookup = await ctx.page_links.read(session.state.package, display, fresh=fresh)
    if lookup.link is None:
        return PageLinkReply(window_id=window_id, available=False, reason=lookup.reason)
    link = lookup.link
    return PageLinkReply(
        window_id=window_id, available=True, url=link.url, host=link.host, position_ms=link.position_ms, video=link.video)


@router.get("/links/page", response_model=PageLinkReply)
async def package_page_link(ctx: AppContextDep, package: str = Query(min_length=1, max_length=200), fresh: bool = False):
    """The page an APP shows, wherever it is on the phone (the Media Center lists playing apps, not windows): the same answer as for a window."""
    lookup = await ctx.page_links.read(package, "", fresh=fresh)
    if lookup.link is None:
        return PageLinkReply(package=package, available=False, reason=lookup.reason)
    link = lookup.link
    return PageLinkReply(
        package=package, available=True, url=link.url, host=link.host, position_ms=link.position_ms, video=link.video)


@router.post("/links/pause-phone", response_model=PauseReply)
async def pause_phone_player(body: PauseRequest, ctx: AppContextDep):
    """After a video was opened on the PC: the player on the phone (a window's app, or an app) is paused if it is playing (two sounds otherwise)."""
    package = body.package
    if body.window_id is not None:
        session = ctx.window_manager.get_session(body.window_id)
        if session is None:
            raise ApiProblem(404, "window_not_found", "Pencere bulunamadı.")
        package = session.state.package
    if not package:
        raise ApiProblem(422, "no_package", "Duraklatılacak uygulama belirtilmedi.")
    return PauseReply(paused=await ctx.page_links.pause_if_playing(package))


@router.post("/links/viewer", response_model=ViewerReply)
async def link_viewer(body: LinkRequest, ctx: AppContextDep):
    """Which phone app shows this address (asked of Android). The interface opens that app's window, then sends the link into it."""
    url = page_links.clean_https_url(body.url)
    if url is None:
        raise ApiProblem(422, "bad_url", "Yalnızca güvenli (https) bağlantılar telefonda açılabilir.")
    if ctx.serial is None:
        raise no_device("Bağlı cihaz yok.")
    package = await page_links.viewer_for(ctx.adb, ctx.serial, url)
    if package is None:
        raise ApiProblem(409, "no_viewer", "Telefonda bu bağlantıyı açacak bir uygulama bulunamadı.")
    return ViewerReply(package=package)


@router.post("/links/open-on-phone", response_model=OpenOnPhoneReply)
async def open_on_phone(body: OpenOnPhoneRequest, ctx: AppContextDep):
    """A link opened on the phone: into the DeX window of `package` (target "window"), or on the phone's own screen."""
    url = page_links.clean_https_url(body.url)
    if url is None:
        raise ApiProblem(422, "bad_url", "Yalnızca güvenli (https) bağlantılar telefonda açılabilir.")
    serial = ctx.serial
    if serial is None:
        raise no_device("Bağlı cihaz yok.")
    package = body.package
    if body.target == "window":
        if not package:
            raise ApiProblem(422, "no_package", "Bağlantının açılacağı uygulama belirtilmedi.")
        display = await page_links.wait_for_display(partial(ctx.window_manager.get_session_by_package, package))
        if display is None:
            raise ApiProblem(409, "window_not_ready", "Pencere açılamadı ya da henüz hazır değil.")
    else:
        display = "0"
        package = package or await page_links.viewer_for(ctx.adb, serial, url)
    outcome = await page_links.open_url(ctx.adb, serial, url, display_id=display, package=package)
    if not outcome.ok:
        raise ApiProblem(502, "link_not_accepted", "Telefon bağlantıyı açamadı.")
    return OpenOnPhoneReply(ok=True, host=page_links.site_of(url), target=body.target, package=outcome.package)
