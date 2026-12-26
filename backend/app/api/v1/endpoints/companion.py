"""OpenDeX's own, optional phone app: install it, pair it, what a paired phone may do (device/companion.py)."""
from __future__ import annotations

import contextlib
import logging
from collections.abc import Iterator
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field, model_validator

from app.api.deps import ApiProblem, AppContextDep
from app.device.companion import NotNow
from app.device.remote_client import RemoteError
from app.schemas.companion import (
    AddedPhone,
    CompanionAction,
    CompanionAnswer,
    CompanionJob,
    CompanionStatus,
    PhoneNumber,
    PickNumber,
    QrAnswer,
    QrCode,
    ReplyAccess,
)

log = logging.getLogger(__name__)

router = APIRouter(prefix="/companion", tags=["companion"])

_WORDS = {
    "no_device": "Cihaz bağlı değil.",
    "not_installed": "Telefon uygulaması kurulu değil.",
    "not_allowed": "Bu işlem şu an yapılamaz.",
    "need_adb": "Güncellemek için telefonu USB ile bağlayın.",
    "remote_off": "Kumanda süreci çalışmıyor.",
    "unknown_phone": "Bu telefon eşleşmiş değil.",
    "no_network": "Bilgisayar bir ağa bağlı değil.",
    "pair_closed": "Eşleme süresi doldu.",
}


@contextlib.contextmanager
def _answered() -> Iterator[None]:
    """What cannot be done now is a 409 with its name; the interface has the words."""
    try:
        yield
    except (NotNow, RemoteError) as exc:
        raise ApiProblem(409, exc.code, _WORDS.get(exc.code, "Telefon uygulaması yanıt vermedi.")) from exc


class InstallRequest(BaseModel):
    action: CompanionAction


class AnswerRequest(BaseModel):
    answer: CompanionAnswer


class QrAnswerRequest(BaseModel):
    accept: bool
    number: str | None = Field(None, pattern=r"^[0-9]{4}$", description="The four digits on the phone; needed to accept")

    @model_validator(mode="after")
    def _is_typed(self) -> QrAnswerRequest:
        if self.accept and self.number is None:
            raise ValueError("number")
        return self


class PhoneRequest(BaseModel):
    phone: str = PhoneNumber


class ReplyAccessRequest(BaseModel):
    on: bool


class PickRequest(BaseModel):
    accept: Literal["image", "any"] = "any"
    multiple: bool = False


class PermissionRequest(PhoneRequest):
    on: bool


@router.get("", response_model=CompanionStatus)
async def companion_status(ctx: AppContextDep):
    """Looks at the phone anew."""
    return await ctx.companion.check()


@router.post("/install", response_model=CompanionJob)
async def install(ctx: AppContextDep, body: InstallRequest):
    """Starts the job, or answers with the one that is running; its steps follow as `companion_state` events."""
    with _answered():
        return (await ctx.companion.install(body.action)).view()


@router.post("/cancel", status_code=204, response_model=None)
async def cancel(ctx: AppContextDep) -> None:
    """Stops a job that has not begun to install, or puts away one that has ended."""
    with _answered():
        await ctx.companion.cancel()


@router.post("/remove", response_model=CompanionStatus)
async def remove(ctx: AppContextDep):
    """Uninstalls the app and ends its pairing."""
    with _answered():
        return await ctx.companion.remove()


@router.put("/answer", response_model=CompanionStatus)
async def answer(ctx: AppContextDep, body: AnswerRequest):
    with _answered():
        return await ctx.companion.answer(body.answer)


@router.post("/qr", response_model=QrCode)
async def pair_by_qr(ctx: AppContextDep):
    """A new QR code for a phone without adb. The phone that reads it shows up as `pairing` in the status."""
    with _answered():
        return await ctx.remote_client.pair_by_qr()


@router.post("/qr/answer", response_model=QrAnswer)
async def answer_qr(ctx: AppContextDep, body: QrAnswerRequest):
    """Pairs the waiting phone when `number` is what that phone shows, or ends the code and turns the phone away."""
    with _answered():
        number = {"number": body.number} if body.accept else {}
        return await ctx.remote_client.call("pair.qr_answer", accept=body.accept, **number)


@router.post("/connect", response_model=AddedPhone)
async def connect_added(ctx: AppContextDep, body: PhoneRequest):
    """Brings a phone that was just added by QR code here through its app's encrypted line. Waits up to a minute for the user's answer on
    the phone. 502 with a `code`: `needs_cable` (then the cable is waited for, and the rest goes by itself), `allow_on_phone`, `open_app`,
    `app_silent`, `other_phone`, `remote_off`."""
    try:
        return AddedPhone(serial=await ctx.connect_added(body.phone))
    except Exception as exc:
        code = getattr(exc, "code", "failed")
        log.info("[Companion] the added phone is not connected yet: %s (%s)", exc, code)
        raise ApiProblem(502, code, str(exc) or "Güvenli bağlantı kurulamadı.") from exc


@router.put("/permission", status_code=204, response_model=None)
async def permission(ctx: AppContextDep, body: PermissionRequest) -> None:
    """Whether the phone may act on this PC. Counts at once, also for a button that it holds down."""
    with _answered():
        await ctx.remote_client.call("permission", phone=body.phone, on=body.on)


@router.put("/reply-access", response_model=ReplyAccess)
async def reply_access(ctx: AppContextDep, body: ReplyAccessRequest):
    """Whether the app may answer notifications. Android calls this notification access, and it covers all of them."""
    with _answered():
        return ReplyAccess(result=await ctx.companion.set_reply_access(body.on))


@router.post("/pick", response_model=PickNumber)
async def pick(ctx: AppContextDep, body: PickRequest):
    """Opens the camera or the picker on the phone. What the user chooses comes to this PC and is named in a `phone_pick_result` event."""
    with _answered():
        return PickNumber(pick=await ctx.companion.pick(body.accept, body.multiple))


@router.post("/cut", status_code=204, response_model=None)
async def cut(ctx: AppContextDep, body: PhoneRequest) -> None:
    """Ends the phone's connection; it comes back when the user asks for it there."""
    with _answered():
        await ctx.remote_client.call("cut", phone=body.phone, reason="cut")


@router.post("/update-asked", response_model=CompanionJob)
async def update_asked(ctx: AppContextDep, body: PhoneRequest):
    """ "Update" was pressed on the phone; the remote control process passes it on. `need_adb`: this phone is not connected to OpenDeX."""
    with _answered():
        return (await ctx.companion.update_asked(body.phone)).view()
