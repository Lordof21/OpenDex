"""Answer / Decline from the PC. Pressing the wrong thing here hangs up on somebody or picks up a call the user did not want,
so: only a notification that is ringing right now, only the two words, and a failure is said, never swallowed."""
import base64
from unittest.mock import AsyncMock, MagicMock

import pytest
from pydantic import ValidationError

from app.api.deps import ApiProblem
from app.api.v1.endpoints import notifications as ep
from app.device import daemon_registry, notification_invoker
from app.device.device_daemon_client import DeviceDaemonClient
from app.schemas.notifications import RichNotificationItem

KEY = "0|com.google.android.dialer|3|null|10123"
B64 = base64.b64encode(KEY.encode()).decode()


def _ctx(kind: str = "call"):
    ctx = MagicMock()
    ctx.serial = "SER"
    item = RichNotificationItem(id="abc", android_key=KEY, package="com.google.android.dialer", app_name="Telefon",
                                title="Annem", text="Gelen arama", kind=kind, is_ongoing=True)
    ctx.notifications.get_notification.side_effect = lambda nid: item if nid == "abc" else None
    return ctx


@pytest.fixture
def sent(monkeypatch):
    call = AsyncMock(return_value={"ok": True})
    monkeypatch.setattr(notification_invoker, "call", call)
    return call


def _body(action="answer", nid="abc"):
    return ep.CallActionRequest(id=nid, action=action)


class TestEndpoint:
    @pytest.mark.parametrize("action", ["answer", "decline"])
    async def test_a_ringing_call(self, sent, action):
        ctx = _ctx()
        assert await ep.answer_or_decline_call(_body(action), ctx) == {"ok": True}
        sent.assert_awaited_once_with(KEY, action)

    async def test_a_call_that_is_no_longer_there(self, sent):
        with pytest.raises(ApiProblem) as err:
            await ep.answer_or_decline_call(_body(nid="gone"), _ctx())
        assert (err.value.status_code, err.value.code) == (409, "call_not_ringing")
        sent.assert_not_awaited()

    async def test_a_call_that_stopped_ringing_is_not_touched(self, sent):
        """Answered on the phone a second ago: a late "Decline" must not hang up the conversation."""
        with pytest.raises(ApiProblem) as err:
            await ep.answer_or_decline_call(_body("decline"), _ctx(kind="normal"))
        assert err.value.code == "call_not_ringing"
        sent.assert_not_awaited()

    async def test_an_alarm_is_not_a_call(self, sent):
        with pytest.raises(ApiProblem):
            await ep.answer_or_decline_call(_body(), _ctx(kind="alarm"))
        sent.assert_not_awaited()

    async def test_the_phone_refused(self, sent):
        sent.return_value = {"ok": False, "error": "no_call_action"}
        with pytest.raises(ApiProblem) as err:
            await ep.answer_or_decline_call(_body(), _ctx())
        assert (err.value.status_code, err.value.code, err.value.reason) == (502, "call_action_failed", "no_call_action")

    @pytest.mark.parametrize("action", ["", "hangup", "ANSWER", "answer; rm -rf /"])
    def test_only_the_two_words(self, action):
        with pytest.raises(ValidationError):
            ep.CallActionRequest(id="abc", action=action)


class TestInvoker:
    async def test_without_the_daemon_nothing_is_guessed(self, monkeypatch):
        monkeypatch.setattr(daemon_registry, "live", lambda _cap=None: None)
        assert await notification_invoker.call(KEY, "answer") == {"ok": False, "error": "daemon_not_connected"}

    async def test_passes_the_encoded_key_and_drops_the_envelope(self, monkeypatch):
        daemon = MagicMock()
        daemon.notif_call = AsyncMock(return_value={"type": "notif_invoke_result", "req_id": 4, "ok": True, "via": "extra"})
        monkeypatch.setattr(daemon_registry, "live", lambda _cap=None: daemon)
        assert await notification_invoker.call(KEY, "decline") == {"ok": True, "via": "extra"}
        daemon.notif_call.assert_awaited_once_with(B64, "decline")


class TestDaemonClient:
    def _client(self, reply):
        client = DeviceDaemonClient.__new__(DeviceDaemonClient)
        client.supports = lambda _cap: True
        client._send_rpc_full = AsyncMock(return_value=reply)
        return client

    async def test_the_command_on_the_wire(self):
        client = self._client({"ok": True})
        await client.notif_call(B64, "answer")
        assert client._send_rpc_full.await_args.args[0] == f"notif_invoke call {B64} answer"

    async def test_a_refusal_keeps_its_reason(self):
        client = self._client({"ok": False, "error": "no_call_action"})
        assert (await client.notif_call(B64, "decline"))["error"] == "no_call_action"

    async def test_no_answer(self):
        assert await self._client(None).notif_call(B64, "answer") == {"ok": False, "error": "no_answer"}

    @pytest.mark.parametrize("key, action", [("a b", "answer"), ("abc\nnotif_invoke clear_all 0", "answer"), (B64, "hangup")])
    async def test_nothing_else_reaches_the_command_line(self, key, action):
        client = self._client({"ok": True})
        assert await client.notif_call(key, action) == {"ok": False, "error": "bad_arguments"}
        client._send_rpc_full.assert_not_awaited()
