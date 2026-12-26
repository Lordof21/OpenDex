"""OpenDeX's own phone app as the interface sees it: GET /companion and the `companion_state` event have one shape."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

CompanionAction = Literal["install", "update", "replace", "open"]
CompanionAnswer = Literal["card_no", "later", "later_broken", "never"]
PhoneNumber = Field(pattern=r"^[0-9a-f]{16}$", description="The phone's number in the app's protocol")


class AppVersion(BaseModel):
    version_code: int
    version_name: str
    protocol: int


class CompanionJob(BaseModel):
    id: str
    action: CompanionAction
    step: Literal["checking", "blocked", "copying", "installing", "verifying", "pairing", "done", "failed"]
    waiting: bool = Field(description="Blocked by something that ends by itself, or with one press on the phone; it goes on then")
    percent: int | None = Field(None, description="Only while copying")
    code: str | None = Field(None, description="Why it is blocked or failed; a name OpenDeX does not know is Android's own")
    need_bytes: int | None = Field(None, description="Only with `no_space`, like `free_bytes`")
    free_bytes: int | None = None


class CompanionAnswers(BaseModel):
    """What the user said on this phone, and is not asked again."""

    card_no: bool = False
    later_version: int | None = Field(None, description="No row for this version of the app")
    later_until: int | None = Field(None, description="No panel that opens by itself before this time, seconds since 1970")
    never: bool = False


class RemotePhone(BaseModel):
    phone: str = PhoneNumber
    name: str
    model: str
    connected: bool
    line: Literal["usb", "wifi"] | None
    control: bool = Field(description="Whether it may act on this PC")
    this_device: bool = Field(description="The phone that OpenDeX is connected to")
    moved: bool = Field(description="It has moved the pointer since it connected")
    android_id: str = Field("", description="Which of the remembered phones it is; empty when that is not known yet")


class PairingPhone(BaseModel):
    """A phone that has read the QR code and waits for the user here."""

    phone: str = Field(default="", description="Its number, for POST /companion/connect once it is added")
    model: str
    known: bool = Field(default=False, description="It is paired already and wants to be connected anew")


class AddedPhone(BaseModel):
    serial: str


class QrAnswer(BaseModel):
    tries: int | None = Field(None, description="Null: the number was right. Otherwise how many tries are left; with 0 the code is over")


class QrCode(BaseModel):
    url: str = Field(description="The text of the picture. Only for the screen: whoever reads it may ask to be paired")
    seconds: int = Field(description="How long it is valid; a newer one ends it at once")


class PickNumber(BaseModel):
    pick: str = Field(pattern=r"^[0-9a-f]{16}$", description="Named again in the `phone_pick_result` event, at most two minutes later")


class ReplyAccess(BaseModel):
    result: Literal["done", "open_on_phone"] = Field(
        description="`open_on_phone`: the phone refused; its own page for this is open there now")


class CompanionStatus(BaseModel):
    supported: bool = Field(description="False on a system without the remote control process; then nothing else is filled in")
    state: Literal[
        "not_installed", "same", "old_ok", "old_broken", "newer_ok", "pc_old", "foreign", "removed", "interrupted"
    ] | None = None
    action: CompanionAction | None = Field(None, description="The one thing that /install would do now")
    obstacle: str | None = Field(None, description="What that would stop at right now")
    job: CompanionJob | None = None
    installed: AppVersion | None = None
    bundled: AppVersion | None = Field(None, description="The app that came with this OpenDeX")
    brand: str | None = None
    answers: CompanionAnswers = CompanionAnswers()
    reply_access: bool = False
    phones: list[RemotePhone] = []
    pairing: PairingPhone | None = None
    remote: Literal["running", "off"] = "off"
