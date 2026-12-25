"""Answering a message from the PC. The worst that can happen is a text in the wrong chat, or the same text twice: so the chat is
compared before anything is sent, every text has a number, and a lost result is called lost, never tried again."""
import asyncio
import logging
from unittest.mock import AsyncMock, MagicMock

import pytest
from pydantic import ValidationError

from app.api.deps import ApiProblem
from app.api.v1.endpoints import notifications as ep
from app.device import daemon_registry
from app.device.notification_parser import notifications_from_daemon
from app.device.notification_service import NotificationSupervisor
from app.events import EventBus, truncate_payload

KEY = "0|com.whatsapp|7|null|10200"
NUMBER = "0123456789abcdef" * 2
SECRET = "GIZLI-ORNEK-42"
CAN = {"index": 1, "label": "Yanıtla", "choices": ["Tamam", "Geliyorum"], "auth": False}


def raw(**over):
    return {"key": KEY, "package": "com.whatsapp", "id": 7, "flags": 0x10, "when": 1_790_000_000_000, "title": "Ayşe",
            "text": "Geliyor musun?", "importance": 4, "actions": ["Okundu say", "Yanıtla", "Sessize al"], "shortcut": "ayse@chat",
            "chat": "Ayşe", "reply": CAN, **over}


def one(**over):
    (item,) = notifications_from_daemon([raw(**over)]).values()
    return item


# ------------------------------------------------------------------ what can be answered


def test_the_answering_button_becomes_a_field():
    item = one()
    assert (item.can_reply, item.reply_hint, item.reply_choices) == (True, "Yanıtla", ["Tamam", "Geliyorum"])
    assert [(a.action_id, a.title) for a in item.actions] == [(0, "Okundu say"), (2, "Sessize al")]


def test_the_button_is_known_by_its_number_and_not_by_its_title():
    item = one(actions=["Cevapsız say", "Antworten"])
    assert [a.title for a in item.actions] == ["Cevapsız say"], "a button that only sounds like an answer stays"


def test_a_helper_that_says_nothing_about_answers():
    item = one(reply=None)
    assert item.can_reply is False and [a.title for a in item.actions] == ["Okundu say", "Sessize al"]


@pytest.mark.parametrize("over, conversation", [
    ({}, "ayse@chat"), ({"shortcut": None}, "Ayşe"), ({"shortcut": None, "chat": None}, "")])
def test_the_chat_is_its_number_and_else_its_name(over, conversation):
    assert one(**over).conversation == conversation


@pytest.mark.parametrize("value", ["yes", [], {}, {"index": "1"}])
def test_anything_unexpected_is_no_answer(value):
    assert one(reply=value).can_reply is False


def test_ready_answers_are_three_at_most_and_words():
    assert one(reply={**CAN, "choices": ["a", 1, "", "b", "c", "d"]}).reply_choices == ["a", "b", "c"]


# ------------------------------------------------------------------ sending


@pytest.fixture
def phone(monkeypatch):
    """The daemon on the phone with the app behind it. `then` is what the messaging app does after it got the text."""
    daemon = MagicMock(notification_push=True)
    daemon.answer, daemon.then = {"ok": True, "data": {}}, None

    async def companion_call(method, data):
        assert method == "reply"
        if daemon.then is not None:
            asyncio.get_running_loop().create_task(daemon.then())
        return daemon.answer

    daemon.companion_call = AsyncMock(side_effect=companion_call)
    monkeypatch.setattr(daemon_registry, "live", lambda _cap=None: daemon)
    return daemon


@pytest.fixture
async def service(phone, monkeypatch):
    monkeypatch.setattr(NotificationSupervisor, "ECHO_S", 0.05)
    service = NotificationSupervisor(MagicMock(), EventBus())
    service._serial, service._daemon = "SER", phone
    await service._on_daemon_snapshot({"ok": True, "items": [raw()]})
    return service


def ctx(service):
    return MagicMock(notifications=service)


def body(service, **over):
    item = service.find_by_android_key(KEY)
    return ep.ReplyRequest(**{"id": item.id, "message": SECRET, "reply_id": NUMBER, "conversation": "ayse@chat", **over})


async def ask(service, **over):
    return (await ep.reply_to_notification(body(service, **over), ctx(service))).result


async def test_what_the_phone_is_asked(service, phone):
    await ask(service)
    phone.companion_call.assert_awaited_once_with(
        "reply", {"key": KEY, "chat_id": "ayse@chat", "chat": "ayse@chat", "text": SECRET, "number": NUMBER})


async def test_a_renewed_notification_means_sent(service, phone):
    phone.then = lambda: service._on_daemon_posted({"item": raw(text="Sen: Tamam")})
    assert await ask(service) == "sent"


async def test_a_removed_notification_means_sent(service, phone):
    phone.then = lambda: service._on_daemon_removed({"key": KEY})
    assert await ask(service) == "sent"


async def test_silence_means_handed(service, phone):
    phone.then = lambda: service._on_daemon_posted({"item": raw(key="0|com.whatsapp|8|null|10200", title="Can")})
    assert await ask(service) == "handed", "another chat's news says nothing about this one"
    assert not service._echoes


@pytest.mark.parametrize("code", ["timeout", "door_error", "unknown"])
async def test_a_lost_result_is_unknown_and_asked_once(service, phone, code):
    phone.answer = {"ok": False, "code": code}
    assert await ask(service) == "unknown"
    assert phone.companion_call.await_count == 1


@pytest.mark.parametrize("code", [
    "phone_locked", "withdrawn", "send_failed", "reply_off", "listener_not_connected", "no_reply_action", "not_installed"])
async def test_a_refusal_keeps_its_name(service, phone, code):
    phone.answer = {"ok": False, "code": code}
    with pytest.raises(ApiProblem) as err:
        await ask(service)
    assert (err.value.status_code, err.value.code) == (409, code)


async def test_a_name_that_nobody_has_words_for(service, phone):
    phone.answer = {"ok": False, "code": "bad_args"}
    with pytest.raises(ApiProblem) as err:
        await ask(service)
    assert err.value.code == "send_failed"


async def test_nothing_is_sent_into_another_chat(service, phone):
    await service._on_daemon_posted({"item": raw(shortcut="can@chat", title="Can")})
    with pytest.raises(ApiProblem) as err:
        await ask(service)
    assert err.value.code == "conversation_changed"
    phone.companion_call.assert_not_awaited()


async def test_nothing_is_sent_where_nothing_can_be(service, phone, monkeypatch):
    with pytest.raises(ApiProblem) as err:
        await ask(service, id="gone")
    assert err.value.code == "notification_not_found"
    await service._on_daemon_posted({"item": raw(reply=None)})
    with pytest.raises(ApiProblem) as err:
        await ask(service)
    assert err.value.code == "not_repliable"
    phone.companion_call.assert_not_awaited()

    await service._on_daemon_posted({"item": raw()})
    monkeypatch.setattr(daemon_registry, "live", lambda _cap=None: None)
    with pytest.raises(ApiProblem) as err:
        await ask(service)
    assert err.value.code == "daemon_not_connected"


@pytest.mark.parametrize("over", [{"message": ""}, {"message": "x" * 4001}, {"reply_id": "abc"}, {"reply_id": NUMBER.upper()}])
def test_what_is_no_request(over):
    with pytest.raises(ValidationError):
        ep.ReplyRequest(**{"id": "a", "message": "b", "reply_id": NUMBER, "conversation": "", **over})


async def test_the_interface_hears_when_the_chat_changes(service):
    heard = []
    service._events.on("notification_updated", lambda **item: heard.append(item["conversation"]))
    await service._on_daemon_posted({"item": raw(shortcut="can@chat")})
    assert heard == ["can@chat"]


async def test_the_log_has_neither_the_text_nor_the_chat(service, phone, caplog):
    caplog.set_level(logging.DEBUG)
    phone.then = lambda: service._on_daemon_posted({"item": raw(text=SECRET, reply={**CAN, "choices": [SECRET]})})
    await ask(service)
    assert "sent" in caplog.text
    assert SECRET not in caplog.text and "ayse@chat" not in caplog.text and "Ayşe" not in caplog.text
    assert SECRET not in str(truncate_payload({"item": raw(chat=SECRET, reply={**CAN, "label": SECRET})}))
