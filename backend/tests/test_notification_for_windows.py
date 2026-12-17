"""What the Windows notification mirror needs to know about a phone notification: is it a ringing call, was it silent on the
phone, is it a progress card, which number is a code — and, above all, is it NEW or was it already in the shade when the phone
connected (announcing the whole shade at every connect would be the worst bug this feature can have)."""
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.device.notification_parser import notifications_from_daemon
from app.device.notification_service import NotificationSupervisor


def raw(key: str = "0|com.whatsapp|7|null|10200", **over):
    item = {
        "key": key, "package": key.split("|")[1], "id": 7, "flags": 0x10, "when": 1_790_000_000_000,
        "title": "Ahmet", "text": "Geliyor musun?", "importance": 4, "actions": [],
    }
    item.update(over)
    return item


def one(**over):
    (item,) = notifications_from_daemon([raw(**over)]).values()
    return item


# ------------------------------------------------------------------ classification


class TestKind:
    def test_an_ordinary_message(self):
        assert one().kind == "normal"

    def test_a_ringing_call(self):
        item = one(flags=0x22, category="call", ringing="call", title="Annem", text="Gelen arama")
        assert item.kind == "call"
        assert item.is_ongoing is True  # it IS ongoing: the mirror's "no ongoing" rule must not be what decides

    def test_a_call_in_progress_is_not_a_ringing_call(self):
        assert one(flags=0x22, category="call", title="Annem", text="Devam eden arama").kind == "normal"

    def test_a_missed_call_is_an_ordinary_notification(self):
        assert one(category="missed_call", title="Annem", text="Cevapsız arama").kind == "normal"

    def test_a_ringing_alarm(self):
        assert one(flags=0x22, category="alarm", ringing="alarm", title="Alarm", text="07:30").kind == "alarm"

    def test_an_upcoming_alarm_is_not_ringing(self):
        assert one(category="alarm", title="Yaklaşan alarm", text="07:30").kind == "normal"

    @pytest.mark.parametrize("value", [None, "", "yes", 7, {"a": 1}])
    def test_anything_unexpected_is_normal(self, value):
        assert one(ringing=value).kind == "normal"


class TestSound:
    def test_an_alerting_notification(self):
        item = one()
        assert (item.silent, item.dnd, item.alert_once) == (False, False, False)

    @pytest.mark.parametrize("importance", [0, 1, 2])
    def test_low_importance_is_silent_even_without_the_daemons_flag(self, importance):
        assert one(importance=importance).silent is True

    def test_a_silent_channel(self):
        assert one(silent=True).silent is True

    def test_unknown_importance_is_not_silent(self):
        assert one(importance=None).silent is False

    def test_held_back_by_the_phones_do_not_disturb(self):
        assert one(dnd=True).dnd is True

    def test_only_alert_once(self):
        assert one(flags=0x18).alert_once is True


class TestProgress:
    def test_no_progress(self):
        assert one().progress is None

    def test_a_download(self):
        assert one(progress=30, progress_max=100).progress == {"value": 30, "max": 100, "indeterminate": False}

    def test_indeterminate(self):
        assert one(progress=0, progress_max=0, progress_indeterminate=True).progress == {
            "value": 0, "max": 0, "indeterminate": True,
        }

    @pytest.mark.parametrize("value, total, expected", [(-5, 100, 0), (250, 100, 100)])
    def test_the_value_stays_inside_the_bar(self, value, total, expected):
        assert one(progress=value, progress_max=total).progress["value"] == expected

    def test_garbage_is_no_progress(self):
        assert one(progress="half", progress_max="all").progress is None


class TestCode:
    def test_the_code_of_an_sms(self):
        item = one(key="0|com.google.android.apps.messaging|3|null|10111", title="Banka", text="Doğrulama kodunuz: 482913")
        assert item.otp == "482913"

    def test_read_from_big_text_when_the_preview_is_cut(self):
        assert one(title="Banka", text="Sayın müşterimiz…", big_text="Sayın müşterimiz, doğrulama kodunuz: 482913").otp == "482913"

    def test_an_ongoing_notification_has_no_code(self):
        assert one(flags=0x22, title="Kod", text="Doğrulama kodu 482913").otp is None

    def test_no_code(self):
        assert one().otp is None


def test_the_page_receives_all_of_it():
    d = one(silent=True, dnd=True, progress=3, progress_max=10).to_dict()
    assert d["kind"] == "normal"
    assert d["silent"] is True and d["dnd"] is True and d["alert_once"] is False
    assert d["progress"] == {"value": 3, "max": 10, "indeterminate": False}
    assert d["otp"] is None


# ------------------------------------------------------------------ action buttons keep the phone's numbering


class TestActionIds:
    """`action_id` is sent back to Android as the index of the button to press. Buttons OpenDeX does not show (Reply) must not
    renumber the ones it does — [Reply, Delete] used to make "Delete" id 0, and clicking it pressed Reply on the phone."""

    def test_a_hidden_reply_button_in_front(self):
        item = one(actions=["Yanıtla", "Sil", "Sessize al"])
        assert [(a.action_id, a.title) for a in item.actions] == [(1, "Sil"), (2, "Sessize al")]

    def test_a_hidden_button_in_the_middle(self):
        item = one(actions=["Mark as read", "Reply", "Mute"])
        assert [(a.action_id, a.title) for a in item.actions] == [(0, "Mark as read"), (2, "Mute")]

    def test_a_button_without_a_title(self):
        assert [(a.action_id, a.title) for a in one(actions=["", "Arşivle"]).actions] == [(1, "Arşivle")]


# ------------------------------------------------------------------ new, or already there?


@pytest.fixture
def phone():
    events = MagicMock()
    events.emit = AsyncMock()
    adb = MagicMock()
    adb.shell = AsyncMock(return_value="")
    sup = NotificationSupervisor(adb, events)
    sup._serial = "SER"
    daemon = MagicMock()
    daemon.notification_push = True
    daemon.notifications_list = AsyncMock(return_value=None)
    sup._daemon = daemon
    return sup


def announced(sup, event: str = "notification_received") -> list[tuple[str, bool]]:
    return [(c.kwargs["text"], c.kwargs["fresh"]) for c in sup._events.emit.await_args_list if c.args[0] == event]


async def snapshot(sup, *items):
    await sup._on_daemon_snapshot({"ok": True, "items": list(items)})


async def posted(sup, item):
    await sup._on_daemon_posted({"item": item})


class TestFresh:
    async def test_the_shade_at_connect_is_not_new(self, phone):
        await snapshot(phone, raw(), raw("0|org.telegram.messenger|1|null|10300", text="Eski"))
        assert sorted(announced(phone)) == [("Eski", False), ("Geliyor musun?", False)]

    async def test_a_notification_after_that_is_new(self, phone):
        await snapshot(phone)
        await posted(phone, raw(text="Selam"))
        assert announced(phone) == [("Selam", True)]

    async def test_a_second_message_in_the_same_chat_is_new(self, phone):
        await snapshot(phone, raw())
        phone._events.emit.reset_mock()
        await posted(phone, raw(text="Neredesin?"))
        assert announced(phone, "notification_updated") == [("Neredesin?", True)]

    async def test_a_post_that_beats_the_first_snapshot_is_not_new(self, phone):
        await posted(phone, raw())
        assert announced(phone) == [("Geliyor musun?", False)]

    async def test_what_arrived_while_the_daemon_was_restarting_is_new(self, phone):
        await snapshot(phone, raw())
        phone._events.emit.reset_mock()
        await snapshot(phone, raw(), raw("0|org.telegram.messenger|1|null|10300", text="Arada geldi"))
        assert announced(phone) == [("Arada geldi", True)]

    async def test_another_phone_starts_from_nothing(self, phone):
        await snapshot(phone, raw())
        await phone.stop(clear_cache=True)
        phone._events.emit.reset_mock()
        phone._serial = "OTHER"
        await snapshot(phone, raw("0|com.instagram.android|2|null|10400", text="Öteki telefonun eskisi"))
        assert announced(phone) == [("Öteki telefonun eskisi", False)]

    async def test_a_usb_to_wifi_handover_keeps_what_is_known(self, phone):
        await snapshot(phone, raw())
        await phone.stop(clear_cache=False)
        phone._events.emit.reset_mock()
        phone._serial = "SER:5555"
        await snapshot(phone, raw(), raw("0|org.telegram.messenger|1|null|10300", text="Yeni"))
        assert announced(phone) == [("Yeni", True)]

    async def test_a_listener_that_answers_not_ok_is_no_baseline(self, phone):
        await phone._on_daemon_snapshot({"ok": False, "error": "listener_not_connected"})
        await snapshot(phone, raw())
        assert announced(phone) == [("Geliyor musun?", False)]


def dumpsys(text: str) -> str:
    return (
        "NotificationRecord(0x1 pkg=com.whatsapp user=UserHandle{0} id=7 tag=null importance=4 "
        "key=0|com.whatsapp|7|null|10200: Notification(flags=0x10 when=1790000000000)\n"
        "      android.title=String (Ali)\n"
        f"      android.text=String ({text})\n"
        "    }\n"
    )


class TestFreshWithoutTheDaemon:
    async def test_first_read_is_the_baseline(self, phone):
        phone._daemon = None
        phone._adb.shell.return_value = dumpsys("Eski")
        await phone._refresh_notifications()
        assert announced(phone) == [("Eski", False)]

    async def test_an_empty_answer_from_adb_is_no_baseline(self, phone):
        """A dumpsys that failed quietly must not make the next, real one look like a flood of new messages."""
        phone._daemon = None
        await phone._refresh_notifications()
        phone._adb.shell.return_value = dumpsys("Eski")
        await phone._refresh_notifications()
        assert announced(phone) == [("Eski", False)]

    async def test_switching_from_the_daemon_to_dumpsys_is_a_new_baseline(self, phone):
        """The two sources key the same notification differently: the switch re-lists the whole shade."""
        await snapshot(phone, raw())
        phone._events.emit.reset_mock()
        phone._daemon = None
        phone._adb.shell.return_value = dumpsys("Aynı bildirim, başka anahtar")
        await phone._refresh_notifications()
        assert all(fresh is False for _text, fresh in announced(phone))


# ------------------------------------------------------------------ changes that must reach the page


class TestLiveChanges:
    async def test_a_download_that_moves(self, phone):
        await snapshot(phone, raw(progress=10, progress_max=100))
        phone._events.emit.reset_mock()
        await posted(phone, raw(progress=20, progress_max=100))
        calls = [c for c in phone._events.emit.await_args_list if c.args[0] == "notification_updated"]
        assert [c.kwargs["progress"]["value"] for c in calls] == [20]

    async def test_a_call_that_was_answered_on_the_phone(self, phone):
        """Same key, same words, it only stopped ringing: the PC's call card has to hear of it."""
        ringing = raw(flags=0x22, category="call", ringing="call", title="Annem", text="Arama")
        await snapshot(phone, ringing)
        phone._events.emit.reset_mock()
        await posted(phone, {**ringing, "ringing": None})
        calls = [c for c in phone._events.emit.await_args_list if c.args[0] == "notification_updated"]
        assert [c.kwargs["kind"] for c in calls] == ["normal"]

    async def test_a_caller_who_hangs_up(self, phone):
        await snapshot(phone, raw(flags=0x22, category="call", ringing="call", title="Annem", text="Arama"))
        phone._events.emit.reset_mock()
        await phone._on_daemon_removed({"key": "0|com.whatsapp|7|null|10200"})
        assert [c.args[0] for c in phone._events.emit.await_args_list] == ["notification_cleared"]

    async def test_nothing_changed_nothing_is_said(self, phone):
        await snapshot(phone, raw())
        phone._events.emit.reset_mock()
        await posted(phone, raw())
        assert phone._events.emit.await_args_list == []
