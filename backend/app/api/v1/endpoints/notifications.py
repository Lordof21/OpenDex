"""Notification events and system notification routing endpoints.

The deep-navigation engine itself (AOSP intent resolution, Tier 1/2/3
launch strategies, AppLock coordination) lives in
``app/device/deep_navigator.py`` — this module is route definitions only.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import re
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import ApiProblem, AppContextDep, RequireDevice
from app.device import notification_invoker
from app.device.deep_navigator import (
    _execute_deep_navigation,
    _get_display_id,
)
from app.device.media_control import get_media_status as _get_media_status
from app.device.media_control import send_media_action
from app.device.media_control import send_media_seek as _send_media_seek
from app.schemas import MediaAction, PackageName
from app.schemas.notifications import NotificationCategory

log = logging.getLogger(__name__)
router = APIRouter()


class DismissNotificationRequest(BaseModel):
    id: str


class OpenNotificationRequest(BaseModel):
    package: PackageName
    id: str | None = None
    android_key: str | None = None
    title: str | None = None
    text: str | None = None


class InvokeActionRequest(BaseModel):
    id: str
    action_id: int


class CallActionRequest(BaseModel):
    id: str = Field(min_length=1, max_length=256)
    action: Literal["answer", "decline"]


class MediaSeekRequest(BaseModel):
    position: int = Field(ge=0, le=24 * 60 * 60 * 1000)  # milliseconds
    package: PackageName | None = None


class MediaActionRequest(BaseModel):
    action: MediaAction
    package: PackageName | None = None


@router.get("/notifications")
async def list_notifications(ctx: AppContextDep):
    """Lists current active Android notifications with rich metadata."""
    return ctx.notifications.get_notifications()


@router.post("/notifications/dismiss")
async def dismiss_notification(body: DismissNotificationRequest, ctx: AppContextDep):
    """Dismisses an individual notification by ID on both PC and Android phone."""
    if not body.id:
        raise HTTPException(status_code=400, detail="Missing notification id")
    success = await ctx.notifications.dismiss_notification(body.id)
    return {"ok": success}


@router.post("/notifications/clear_all")
async def clear_all_notifications(ctx: AppContextDep):
    """Clears all notifications."""
    await ctx.notifications.clear_all()
    return {"ok": True}


# (words in the title or text, android.settings.<page>, reply action) — first match wins.
_SYSTEM_SETTINGS = (
    (("debug", "hata ayıklama"), "APPLICATION_DEVELOPMENT_SETTINGS", "dev_settings"),
    (("usb", "mtp", "ptp", "file", "dosya"), "USB_SETTINGS", "usb_settings"),
    (("hotspot", "tethering", "bağlantı noktası", "erişim noktası"), "TETHER_SETTINGS", "tether_settings"),
    (("wifi", "kablosuz"), "WIFI_SETTINGS", "wifi_settings"),
)


@router.post("/notifications/open")
async def open_notification_target(body: OpenNotificationRequest, ctx: AppContextDep):
    """
    Handles notification click:
    - Deep Conversation Navigation: triggers native contentIntent via NotificationInvoker
      so Android navigates directly into the specific chat, email, or screen!
    - Smart Window Routing: If app is already open, focuses existing window to avoid duplicate sessions.
    - Otherwise launches new app window on desktop and navigates into it.
    """
    pkg = body.package
    if not pkg:
        raise HTTPException(status_code=400, detail="Missing package")

    notifications = ctx.notifications
    item = (notifications.get_notification(body.id) if body.id else None) or notifications.find_by_package(pkg)
    target_key = body.android_key or (item.android_key if item else None)
    notifications.set_nav_target_package(pkg)

    # Title/text are message content (one-time codes…) — never written to the persistent log.
    log.info("🔔 [BİLDİRİM TIKLANDI (OPENDEX UI) 🎯] pkg=%s id=%s", pkg, body.id)

    # 1. A system notification about one of these opens that settings page on the phone.
    if ctx.serial and pkg in ("android", "com.android.systemui"):
        title, text = (body.title or "").lower(), (body.text or "").lower()
        page = next((p for p in _SYSTEM_SETTINGS if any(k in title or k in text for k in p[0])), None)
        if page is not None:
            with contextlib.suppress(Exception):
                await ctx.adb.shell(f"am start -a android.settings.{page[1]}", serial=ctx.serial)
                return {"ok": True, "action": page[2]}

    # The target is opened by the notification's own PendingIntent: no focus may start the app's launcher page on top of it.
    if ctx.window_manager:
        ctx.window_manager.hold_launch(pkg)
        ctx.window_manager.hold_handoff(pkg, seconds=6.0)

    # 2. Check if the window is ALREADY running on a virtual display
    try:
        if ctx.window_manager:
            for win in ctx.window_manager.list_windows():
                if win.package == pkg:
                    log.info("🎯 Smart Routing: %s is already open as window %s, navigating into message", pkg, win.window_id)
                    await ctx.window_manager.focus_window(win.window_id)
                    disp_id = await _get_display_id(ctx, pkg)
                    opened = await _execute_deep_navigation(ctx, pkg, disp_id, target_key)
                    return {
                        "ok": opened,
                        "action": "focus_existing",
                        "window_id": win.window_id,
                        "package": pkg,
                        **({} if opened else {"error": "notification_target_not_opened"}),
                    }

        # 3. App is not open: launch virtual display window and navigate directly into message
        session = ctx.window_manager.get_session_by_package(pkg) if ctx.window_manager else None
        if not session:
            await ctx.window_manager.open_window(pkg, auto_start_app=False)

        # Wait dynamically for session and display_id (up to 2.5s)
        disp_id = None
        for _ in range(25):
            disp_id = await _get_display_id(ctx, pkg)
            if disp_id:
                break
            await asyncio.sleep(0.1)

        await asyncio.sleep(0.15)
        opened = await _execute_deep_navigation(ctx, pkg, disp_id, target_key)

        return {"ok": opened, "action": "open_window", "package": pkg, **({} if opened else {"error": "notification_target_not_opened"})}
    except Exception as exc:
        log.warning("Handled error opening notification target %s: %s", pkg, exc)
        return {"ok": False, "error": str(exc), "package": pkg}
    finally:
        if ctx.window_manager:
            ctx.window_manager.release_launch_hold(pkg)
            ctx.window_manager.release_handoff_hold(pkg)


class ReplyRequest(BaseModel):
    id: str = Field(min_length=1, max_length=256)
    message: str = Field(min_length=1, max_length=4000)
    reply_id: str = Field(pattern=r"^[0-9a-f]{32}$", description="A new one for every text: the same one again sends nothing")
    conversation: str = Field(max_length=1000, description="The notification's `conversation` when the user began to write")


class ReplyResult(BaseModel):
    result: Literal["sent", "handed", "unknown"] = Field(
        description="`sent`: the messaging app showed it. `handed`: it has the text. `unknown`: the result was lost, do not repeat it")


_REPLY_PROBLEMS = {
    "notification_not_found": "Bu bildirim artık yok.",
    "not_repliable": "Bu bildirime yazılı yanıt verilemiyor.",
    "no_reply_action": "Bu bildirime yazılı yanıt verilemiyor.",
    "conversation_changed": "Bu bildirim artık başka bir sohbete ait.",
    "phone_locked": "Bu uygulama yanıt için telefonun kilidinin açılmasını istiyor.",
    "withdrawn": "Mesaj uygulaması bu bildirimi geri çekti.",
    "daemon_not_connected": "Telefon bağlı değil.",
    "not_installed": "Yanıt için OpenDeX'in telefon uygulaması gerekir.",
    "reply_off": "Bildirimlere yanıt verme kapalı.",
    "listener_not_connected": "Telefon bildirim erişimini henüz başlatmadı.",
    "send_failed": "Yanıt gönderilemedi.",
}


@router.post("/notifications/reply", response_model=ReplyResult)
async def reply_to_notification(body: ReplyRequest, ctx: AppContextDep):
    """Answers a message notification in writing, through OpenDeX's app on the phone. A 409 names why nothing was sent."""
    item = ctx.notifications.get_notification(body.id)
    if item is None:
        problem = "notification_not_found"
    elif not item.can_reply:
        problem = "not_repliable"
    elif item.conversation != body.conversation:
        problem = "conversation_changed"
    else:
        result = await ctx.notifications.reply(item, body.message, body.reply_id)
        if result in ("sent", "handed", "unknown"):
            return ReplyResult(result=result)
        problem = result if result in _REPLY_PROBLEMS else "send_failed"
    raise ApiProblem(409, problem, _REPLY_PROBLEMS[problem])


@router.post("/notifications/refresh", dependencies=[RequireDevice])
async def force_refresh_notifications(ctx: AppContextDep):
    """Forces an immediate full re-sync: the daemon listener's list, or `dumpsys notification` without it."""
    await ctx.notifications._refresh_notifications()
    items = ctx.notifications.get_notifications()
    log.info("🔄 [BİLDİRİM MERKEZİ YENİLENDİ] Toplam %d bildirim listelendi.", len(items))
    return {"ok": True, "count": len(items)}


# The words, not the letters: "Mute thread" and "Read more" are the app's own buttons, and marking its notification as read instead
# answered "done" for something that never reached the phone.
_MARK_READ = re.compile(r"\bmark(?:ed)? (?:\w+ )?as read\b|\bokundu\b")


async def _press_button(android_key: str, action_id: int) -> None:
    """Raises when the phone did not press it: the notification then stays, so that the user can try there."""
    res = await notification_invoker.press(android_key, action_id)
    if res.get("ok"):
        return
    error = str(res.get("error") or "unknown")
    log.warning("🔘 [BİLDİRİM DÜĞMESİ] basılamadı: key=%s düğme=%s neden=%s", android_key, action_id, error)
    if error == "phone_locked":
        raise ApiProblem(409, "button_needs_unlock", "Bu düğme için önce telefonun kilidini açın.")
    if error == "notification_not_found":
        raise ApiProblem(409, error, _REPLY_PROBLEMS[error])
    raise ApiProblem(502, "notification_action_failed", "Bu düğmeye buradan basılamadı; telefondan deneyin.", reason=error)


@router.post("/notifications/action", dependencies=[RequireDevice])
async def invoke_notification_action(body: InvokeActionRequest, ctx: AppContextDep):
    """Invokes an individual notification action button (Media, Mark as read, etc.)."""
    items = {n["id"]: n for n in ctx.notifications.get_notifications()}
    item = items.get(body.id)
    if not item and ctx.notifications:
        raw = ctx.notifications.get_notification(body.id)
        if not raw:
            raw = ctx.notifications.find_by_android_key(body.id)
        if raw:
            item = raw.to_dict()

    if item:
        actions = item.get("actions", [])
        matching_act = next((a for a in actions if a.get("action_id") == body.action_id), None)
        act_title = (matching_act.get("title", "") if matching_act else "").lower()
        target_key = item.get("android_key")
        pkg = item.get("package", "")

        # 1. Media Control via MediaBridge (Strict Per-Package Media Player Isolation)
        # Only a player's notification: in any other one "Geri ara" is a call back and "Durdur" ends an alarm.
        if pkg and item.get("category") == NotificationCategory.MEDIA and any(w in act_title for w in ("previous", "önceki", "geri", "next", "sonraki", "ileri", "pause", "play", "durdur", "oynat", "stop")):
            cmd_action = None
            if any(w in act_title for w in ("previous", "önceki", "geri")):
                cmd_action = "prev"
            elif any(w in act_title for w in ("next", "sonraki", "ileri")):
                cmd_action = "next"
            elif any(w in act_title for w in ("pause", "durdur")) and not any(w in act_title for w in ("play", "oynat")):
                cmd_action = "pause"
            elif any(w in act_title for w in ("play", "oynat")) and not any(w in act_title for w in ("pause", "durdur")):
                cmd_action = "play"
            else:
                cmd_action = "toggle"

            res = await send_media_action(ctx, cmd_action, pkg, log_context="HEDEF MEDYA EYLEMİ")
            if not res.get("ok") and target_key:
                # The app has no reachable media session, but its notification is still there: press the
                # notification's OWN button — its PendingIntent can only reach this app (a media key could not).
                await _press_button(target_key, body.action_id)
                return {"ok": True, "action": f"media_{cmd_action}_notification", "package": pkg}
            return res

        # 2. Mark as read / Okundu Olarak İşaretle (Frontend Triage)
        elif _MARK_READ.search(act_title):
            log.info("📖 [OKUNDU OLARAK İŞARETLE 📌] [%s] id=%s key=%s", pkg, body.id, target_key)
            await ctx.notifications.mark_read(body.id)
            return {"ok": True, "action": "mark_as_read"}

        # 3. Archive / Arşivle
        elif any(w in act_title for w in ("archive", "arşiv")):
            log.info("📦 [ARŞİVLE] [%s] key=%s action_id=%s", pkg, target_key, body.action_id)
            if target_key:
                await _press_button(target_key, body.action_id)
            await ctx.notifications.dismiss_notification(body.id)
            return {"ok": True, "action": "archive"}

        # 4. Any other button is the app's own
        if target_key:
            await _press_button(target_key, body.action_id)
            if not item.get("is_ongoing", False):
                await ctx.notifications.dismiss_notification(body.id)
            return {"ok": True, "action_id": body.action_id}

    raise ApiProblem(409, "notification_not_found", _REPLY_PROBLEMS["notification_not_found"])


@router.post("/notifications/call", dependencies=[RequireDevice])
async def answer_or_decline_call(body: CallActionRequest, ctx: AppContextDep):
    """Answers or declines a call that is ringing on the phone, with the call notification's own button.

    Only while it rings: the same notification stays for the conversation that follows, and a late "decline" would end it."""
    item = ctx.notifications.get_notification(body.id)
    if item is None or item.kind != "call":
        raise ApiProblem(409, "call_not_ringing", "Bu arama artık çalmıyor.")
    res = await notification_invoker.call(item.android_key, body.action)
    if not res.get("ok"):
        log.warning("📞 [ARAMA] %s yapılamadı: %s", body.action, res.get("error"))
        raise ApiProblem(502, "call_action_failed", "Arama buradan yanıtlanamadı; telefondan deneyin.",
                         reason=str(res.get("error") or "unknown"))
    return {"ok": True}


@router.get("/media/status")
async def get_media_status(ctx: AppContextDep, package: PackageName | None = None, fresh: bool = False):
    """Fetches real-time MediaSession state (position, duration, is_playing, title, artist, track_id, art_ready).
    `fresh=true`: önbellek yerine telefondan CANLI anlık görüntü (eylem doğrulaması / kapak bekleme merdiveni)."""
    if not ctx.serial:
        log.warning("📻 [HTTP:GET /api/media/status] Cihaz bağlı değil (serial=None)")
        return {"active": False, "error": "device_not_connected"}

    log.info("📻 [HTTP:GET /api/media/status] Fetching media status for package='%s' fresh=%s", package or "all", fresh)
    return await _get_media_status(ctx, package, fresh=fresh)


@router.post("/media/seek", dependencies=[RequireDevice])
async def seek_media(body: MediaSeekRequest, ctx: AppContextDep):
    """Executes native MediaSession seekTo to an arbitrary millisecond position."""
    log.info("⏩ [HTTP:POST /api/media/seek 📥] Target position: %d ms, package='%s'", body.position, body.package or "default")

    try:
        result = await _send_media_seek(ctx, body.position, body.package)
    except Exception as exc:
        log.error("Media seek error: %s", exc)
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    log.info("⏩ [MEDYA İLERLEME/SEEK] Result: %s", result)
    return result


@router.post("/media/action", dependencies=[RequireDevice])
async def trigger_media_action(body: MediaActionRequest, ctx: AppContextDep):
    """Executes a native playback action (play, pause, toggle, next, prev) via fast daemon socket or CLI fallback."""
    cmd_action = body.action.lower()
    pkg = body.package
    log.info("🎵 [HTTP:POST /api/media/action 📥] action='%s' package='%s'", cmd_action, pkg or "default")
    res = await send_media_action(ctx, cmd_action, pkg, log_context="DOĞRUDAN MEDYA EYLEMİ")
    log.info("🎵 [HTTP:POST /api/media/action 📤] RESULT: %s", res)
    return res

