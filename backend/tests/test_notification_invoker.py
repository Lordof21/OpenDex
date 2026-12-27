"""NotificationInvoker CLI client: key encoding and argument order (the on-device tool parses them positionally)."""
import base64
from unittest.mock import AsyncMock, MagicMock, patch

from app.device import notification_invoker, tools_jar
from app.device.device_daemon_client import DeviceDaemonClient

KEY = "0|com.whatsapp|7|null|10200"
B64 = base64.b64encode(KEY.encode()).decode()


def _adb(out=b'{"ok":true}\n'):
    adb = MagicMock()
    adb.run_java_tool = AsyncMock(return_value=out)
    return adb


def _args(adb):
    call = adb.run_java_tool.await_args
    assert call.args[:2] == (tools_jar.DEVICE_TOOLS_JAR, "com.opendex.tools.NotificationInvoker")
    assert call.kwargs["capture_bytes"] is True
    return call.args[2:]


async def test_a_button_goes_to_the_daemon_with_its_number_and_a_refusal_keeps_its_reason():
    client = DeviceDaemonClient.__new__(DeviceDaemonClient)
    client.supports = lambda cap: True
    client._send_rpc_full = AsyncMock(return_value={"type": "notif_invoke_result", "ok": False, "error": "phone_locked"})
    with patch.object(notification_invoker.daemon_registry, "live", lambda cap: client):
        assert await notification_invoker.press(KEY, 2) == {"ok": False, "error": "phone_locked"}
        client._send_rpc_full.assert_awaited_once_with(f"notif_invoke press {B64} 2", "notif_invoke", timeout=6.0)
        assert await notification_invoker.press(KEY, -1) == {"ok": False, "error": "bad_arguments"}


async def test_clear_sends_key_and_package():
    adb = _adb()
    assert await notification_invoker.clear(adb, "S", KEY, "com.whatsapp") == '{"ok":true}'
    assert _args(adb) == ("clear", B64, "com.whatsapp")


async def test_clear_all_sends_each_package_once():
    adb = _adb()
    await notification_invoker.clear_all(adb, "S", ["com.b", "com.a", "", "com.b"])
    # One argv element per package: run_java_tool quotes every argument, so a joined string would reach the tool as ONE.
    assert _args(adb) == ("clear_all", 0, "com.a", "com.b")
