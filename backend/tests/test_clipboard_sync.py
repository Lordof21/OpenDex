"""Clipboard sync: buttons, the automatic mode, and no echo."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest

from app.clipboard.pc import Content
from app.clipboard.sync import LIMIT_BYTES, ClipboardError, ClipboardSync
from app.input.keyboard_control import KEYCODE_PASTE, KeyAction, serialize_keycode, serialize_set_clipboard


class FakePc:
    def __init__(self):
        self.content, self.seq, self.writes = Content("none"), 1, []

    def copy(self, content):
        self.content, self.seq = content, self.seq + 1

    def read(self):
        return self.content

    def sequence(self):
        return self.seq

    def write_text(self, text):
        self.writes.append(text)
        self.copy(Content("text", text.encode()))

    def write_image(self, png):
        self.writes.append(png)
        self.copy(Content("image", png))


class FakePhone:
    def __init__(self):
        self.content, self.at, self.writes, self.reads = Content("none"), 1, [], 0
        self.stamps = 0                       # how many times the phone was ASKED for its stamp
        self.push = False                     # the helper can push clip_changed (a new jar)
        self.callbacks = []
        self.watching = False

    def supported(self):
        return True

    def copy(self, content):
        self.content, self.at = content, self.at + 1

    async def stamp(self):
        self.stamps += 1
        return self.at, self.content.private

    def supports_events(self):
        return self.push

    async def watch(self, on):
        self.watching = on
        return on

    def subscribe(self, callback):
        self.callbacks.append(callback)
        return lambda: self.callbacks.remove(callback)

    async def phone_copies(self, content):
        """The user copies on the phone: the helper pushes the news with the new stamp."""
        self.copy(content)
        for callback in list(self.callbacks):
            await callback({"stamp": self.at, "sensitive": content.private})

    async def read(self):
        self.reads += 1
        return self.content

    async def write(self, content):
        self.writes.append(content.data)
        self.copy(content)
        return self.at


def _sync(mode="auto"):
    pc, phone = FakePc(), FakePhone()
    events = AsyncMock()
    events.on = MagicMock(return_value=lambda: None)     # the real EventBus.on is synchronous

    async def get_mode():
        return mode

    return ClipboardSync(phone, events, get_mode, pc=pc), pc, phone, events


def text(value, private=False):
    return Content("text", value.encode(), private)


@pytest.mark.asyncio
async def test_the_buttons_move_what_is_there():
    sync, pc, phone, events = _sync("manual")
    with pytest.raises(ClipboardError) as empty:
        await sync.send()
    assert empty.value.code == "pc_empty"
    pc.copy(text("hello"))
    assert (await sync.send()).direction == "to_phone"
    phone.copy(text("from the phone"))
    assert (await sync.fetch()).direction == "to_pc"
    assert pc.writes == ["from the phone"] and phone.writes == [b"hello"]
    events.emit.assert_awaited_with("clipboard_synced", direction="to_pc", kind="text")
    pc.copy(Content("text", b"x" * (LIMIT_BYTES + 1)))
    with pytest.raises(ClipboardError) as big:
        await sync.send()
    assert big.value.code == "too_large"


@pytest.mark.asyncio
async def test_manual_mode_never_looks_by_itself():
    sync, pc, phone, _ = _sync("manual")
    pc.copy(text("a"))
    phone.copy(text("b"))
    await sync.tick()
    await sync.tick()
    assert phone.reads == 0 and not phone.writes and not pc.writes


@pytest.mark.asyncio
async def test_auto_copies_only_what_was_copied_after_it_started_and_without_echo():
    sync, pc, phone, _ = _sync()
    pc.copy(text("old"))
    await sync.tick()                                   # notes the state: "old" is not a new copy
    await sync.tick()
    assert not phone.writes
    pc.copy(text("new"))
    await sync.tick()
    await sync.tick()                                   # our own write on the phone is not read back
    assert phone.writes == [b"new"] and phone.reads == 0
    phone.copy(text("reply\nline"))
    await sync.tick()
    await sync.tick()
    assert pc.writes == ["reply\nline"] and phone.writes == [b"new"]


@pytest.mark.asyncio
async def test_auto_leaves_private_content_and_the_keyboards_single_letters():
    sync, pc, phone, _ = _sync()
    await sync.tick()
    pc.copy(text("password", private=True))
    await sync.tick()
    phone.copy(text("secret", private=True))
    await sync.tick()
    phone.copy(text("ş"))
    await sync.tick()
    assert not phone.writes and not pc.writes


class FakeControl:
    def __init__(self):
        self.sent = []

    async def send(self, payload):
        self.sent.append(payload)


PASTE_KEY = [serialize_keycode(KEYCODE_PASTE, KeyAction.DOWN), serialize_keycode(KEYCODE_PASTE, KeyAction.UP)]


def pasted(value):
    return [serialize_set_clipboard(value, paste=True)]


async def _paste(sync):
    control = FakeControl()
    await sync.paste(control)
    return control.sent


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["manual", "auto"])
async def test_ctrl_v_pastes_what_was_copied_last_on_either_side(mode):
    sync, pc, phone, _ = _sync(mode)
    await sync.tick()
    pc.copy(Content("text", b"from\r\nthe pc"))
    assert await _paste(sync) == pasted("from\nthe pc")
    phone.copy(text("in chrome"))
    sync._clock = lambda: 1e9                           # long after our own write
    assert await _paste(sync) == PASTE_KEY              # the phone's own clipboard, untouched
    pc.copy(text("again"))
    assert await _paste(sync) == pasted("again")
    assert mode == "auto" or (phone.reads == 0 and not phone.writes and not pc.writes)


@pytest.mark.asyncio
async def test_a_typed_turkish_letter_is_not_what_gets_pasted():
    sync, pc, phone, _ = _sync("manual")
    pc.copy(text("link"))
    await sync.tick()
    sync.typed()
    phone.copy(text("ş"))                               # what typing "ş" leaves on the phone
    assert await _paste(sync) == pasted("link")


@pytest.mark.asyncio
async def test_ctrl_c_right_after_typing_still_counts_as_a_copy():
    sync, pc, phone, _ = _sync("manual")
    pc.copy(text("link"))
    await sync.tick()
    sync.typed()
    sync.copying()
    phone.copy(text("selected"))
    assert await _paste(sync) == PASTE_KEY


@pytest.mark.asyncio
async def test_a_picture_goes_to_the_phone_before_the_paste_key():
    sync, pc, phone, _ = _sync("manual")
    pc.copy(Content("image", b"png"))
    assert await _paste(sync) == PASTE_KEY and phone.writes == [b"png"]


async def test_in_manual_mode_the_phone_is_asked_on_no_timer():
    sync, pc, phone, _ = _sync("manual")
    await sync.tick()                                   # the first look notes where both sides are
    assert phone.stamps == 1
    for _ in range(10):
        await sync.tick()
    assert phone.stamps == 1                            # a minute of looks: this PC's own counter only
    pc.copy(text("copied here"))
    await sync.tick()
    assert phone.stamps == 2                            # this PC copied: the phone is asked once, to note where it was
    assert not phone.writes and phone.reads == 0        # and nothing moved: manual mode


async def test_in_auto_mode_the_phone_is_asked_on_every_look():
    sync, _pc, phone, _ = _sync("auto")
    for _ in range(4):
        await sync.tick()
    assert phone.stamps == 4


async def test_a_paste_in_manual_mode_asks_the_phone_once_and_knows_which_side_is_newer():
    sync, pc, phone, _ = _sync("manual")
    await sync.tick()
    pc.copy(text("from the pc"))
    await sync.tick()
    before = phone.stamps
    phone.copy(text("copied on the phone"))             # later than the PC's copy; nobody was told
    sync._clock = lambda: 1e9
    assert await _paste(sync) == PASTE_KEY              # the phone pastes its own
    assert phone.stamps == before + 1


async def test_a_pushing_phone_is_asked_once_and_then_only_told():
    sync, pc, phone, _events = _sync("auto")
    phone.push = True
    await sync.tick()                                   # arms the listener; the first look needs one real stamp
    assert phone.watching and phone.stamps == 1
    for _ in range(5):
        await sync.tick()                               # nothing changed: not even in automatic mode is the phone asked
    assert phone.stamps == 1
    await phone.phone_copies(text("from the phone"))
    assert sync._wake.is_set()                          # the news wakes the watch at once
    await sync.tick()
    assert phone.stamps == 1                            # the stamp came with the news
    assert pc.writes == ["from the phone"]              # and it was fetched to the PC (automatic mode)


async def test_the_same_pushed_stamp_twice_is_one_copy():
    sync, pc, phone, _events = _sync("auto")
    phone.push = True
    await sync.tick()
    await phone.phone_copies(text("once"))
    await sync.tick()
    await sync._on_phone_changed({"stamp": phone.at})   # HyperOS calls the listener twice for one copy
    await sync.tick()
    assert phone.reads == 1 and pc.writes == ["once"]


async def test_a_manual_pushing_phone_is_never_asked_and_still_knows_the_newer_side():
    sync, pc, phone, _events = _sync("manual")
    phone.push = True
    await sync.tick()
    pc.copy(text("from the pc"))
    await sync.tick()
    asked = phone.stamps
    await phone.phone_copies(text("copied on the phone"))
    await sync.tick()
    assert phone.stamps == asked and not pc.writes and phone.reads == 0   # told, not asked; nothing moved (manual)
    sync._clock = lambda: 1e9
    assert await _paste(sync) == PASTE_KEY              # the phone pastes its own


async def test_the_minute_insurance_still_asks_a_pushing_phone_in_auto():
    now = [0.0]
    pc, phone = FakePc(), FakePhone()
    phone.push = True

    async def mode():
        return "auto"

    sync = ClipboardSync(phone, AsyncMock(), mode, pc=pc, clock=lambda: now[0])
    await sync.tick()
    assert phone.stamps == 1
    now[0] += 30
    await sync.tick()
    assert phone.stamps == 1
    now[0] += 31                                        # a minute since the last question
    await sync.tick()
    assert phone.stamps == 2


async def test_losing_the_phone_drops_the_listener_and_a_new_connection_arms_it_again():
    sync, _pc, phone, _events = _sync("manual")
    phone.push = True
    await sync.tick()
    assert sync._live and len(phone.callbacks) == 1
    phone.supported = lambda: False
    await sync.tick()
    assert not sync._live and phone.callbacks == []
    phone.supported = lambda: True
    await sync.tick()
    assert sync._live and len(phone.callbacks) == 1


async def test_stopping_disarms_the_phone():
    sync, _pc, phone, _events = _sync("manual")
    phone.push = True
    await sync.tick()
    await sync.stop()
    assert phone.watching is False and phone.callbacks == []


async def test_manual_mode_asks_a_pushing_phone_on_no_timer_at_all():
    now = [0.0]
    pc, phone = FakePc(), FakePhone()
    phone.push = True

    async def mode():
        return "manual"

    sync = ClipboardSync(phone, AsyncMock(), mode, pc=pc, clock=lambda: now[0])
    await sync.tick()
    asked = phone.stamps                                 # the first look
    for _ in range(5):
        now[0] += 61
        await sync.tick()
    assert phone.stamps == asked


async def test_a_daemon_that_restarted_between_two_looks_is_armed_again():
    """It starts with the watch off, but the client never saw 'unsupported' in between: the greeting itself disarms the old belief."""
    sync, _pc, phone, _events = _sync("manual")
    phone.push = True
    await sync.tick()
    assert sync._live is True
    assert len(phone.callbacks) == 1

    await sync._on_daemon_connected()                    # the new daemon's greeting
    assert sync._live is False and sync._wake.is_set() and phone.callbacks == []

    await sync.tick()                                    # armed (and subscribed) again
    assert sync._live is True and len(phone.callbacks) == 1


@pytest.mark.parametrize("content, code", [
    (Content("none"), "pc_empty"),
    (Content("image", b"png"), "no_link"),
    (Content("text", b"https://example.com/a", private=True), "no_link"),     # a password manager's copy is not looked at
    (Content("text", b"look at https://example.com/a"), "no_link"),           # more than one word
    (Content("text", b"https://example.com/a\nhttps://example.com/b"), "no_link"),
    (Content("text", b"   "), "no_link"),
    (Content("text", b"x" * 5000), "no_link"),
])
async def test_the_one_line_on_the_pc_clipboard_is_only_given_when_it_is_one(content, code):
    sync, pc, _phone, _events = _sync("manual")
    pc.copy(content)
    with pytest.raises(ClipboardError) as caught:
        await sync.pc_line()
    assert caught.value.code == code


async def test_a_single_line_is_handed_over_trimmed_in_either_mode():
    for mode in ("manual", "auto"):
        sync, pc, _phone, _events = _sync(mode)
        pc.copy(Content("text", b"  https://example.com/a?b=1 \r\n"))
        assert await sync.pc_line() == "https://example.com/a?b=1"


@pytest.mark.parametrize("content,code", [
    (Content("none"), "phone_empty"),
    (Content("image", b"png"), "no_link"),
    (Content("text", b"https://example.com/a", private=True), "no_link"),
    (Content("text", b"look at https://example.com/a"), "no_link"),
    (Content("text", b"x" * 5000), "no_link"),
])
async def test_the_one_line_on_the_phone_clipboard_is_only_given_when_it_is_one(content, code):
    sync, _pc, phone, _events = _sync("manual")
    phone.copy(content)
    with pytest.raises(ClipboardError) as caught:
        await sync.phone_line()
    assert caught.value.code == code


async def test_the_phone_line_is_read_now_in_every_mode_and_nothing_is_written_to_the_pc():
    for mode in ("manual", "auto", "links"):
        sync, pc, phone, _events = _sync(mode)
        phone.copy(Content("text", b" https://example.com/a?b=1\n"))
        assert await sync.phone_line() == "https://example.com/a?b=1"
        assert pc.writes == []


# ---------------------------------------------------------------- mode "links": a link copied on the phone is offered, never mirrored

REDDIT = "https://www.reddit.com/r/foss/s/xjXFaDAcps"


def _links(mode="links", windows=None, push=True):
    """A sync whose phone pushes; `windows`: {(package, display): window id} — what the window manager knows."""
    pc, phone = FakePc(), FakePhone()
    phone.push = push
    events = AsyncMock()
    events.on = MagicMock(return_value=lambda: None)

    async def get_mode():
        return mode

    showing = (lambda package, display: (windows or {}).get((package, display)))
    return ClipboardSync(phone, events, get_mode, pc=pc, window_showing=showing), pc, phone, events


def _offered(events):
    return [call.kwargs for call in events.emit.await_args_list if call.args and call.args[0] == "clipboard_link_copied"]


async def _copied_on_phone(sync, phone, content):
    await phone.phone_copies(content)
    await sync.tick()


async def test_a_link_copied_on_the_phone_is_offered_in_the_window_of_the_app_that_copied_it():
    sync, pc, phone, events = _links(windows={("com.reddit.frontpage", 243): "w-reddit"})
    await sync.tick()                                                  # arms; the first look only notes what is there
    await sync._on_focus(display_id=243, package="com.reddit.frontpage")
    await _copied_on_phone(sync, phone, text(REDDIT))
    assert _offered(events) == [{"web_url": REDDIT, "host": "reddit.com", "window_id": "w-reddit", "package": "com.reddit.frontpage"}]
    assert pc.writes == [] and phone.writes == []                      # this PC's clipboard is never written, nothing is sent back


async def test_the_app_in_front_when_the_phone_said_so_is_the_one_that_copied_not_the_one_in_front_a_moment_later():
    sync, _pc, phone, events = _links(windows={("com.reddit.frontpage", 243): "w-reddit", ("com.whatsapp", 244): "w-wa"})
    await sync.tick()
    await sync._on_focus(display_id=243, package="com.reddit.frontpage")
    await phone.phone_copies(text(REDDIT))                             # the news arrives…
    await sync._on_focus(display_id=244, package="com.whatsapp")       # …the user is already in another window when it is looked at
    await sync.tick()
    assert [o["window_id"] for o in _offered(events)] == ["w-reddit"]


async def test_a_copy_on_the_phones_own_screen_has_no_window_but_is_still_offered():
    sync, _pc, phone, events = _links(windows={("com.reddit.frontpage", 243): "w-reddit"})
    await sync.tick()
    await sync._on_focus(display_id=0, package="com.reddit.frontpage")
    await _copied_on_phone(sync, phone, text(REDDIT))
    assert _offered(events) == [{"web_url": REDDIT, "host": "reddit.com", "window_id": None, "package": "com.reddit.frontpage"}]


async def test_without_knowing_the_app_in_front_the_link_is_still_offered():
    sync, _pc, phone, events = _links()
    await sync.tick()
    await _copied_on_phone(sync, phone, text(REDDIT))
    assert _offered(events) == [{"web_url": REDDIT, "host": "reddit.com", "window_id": None, "package": None}]


@pytest.mark.parametrize("content", [
    text("a sentence about https://example.com/a"),            # more than the address
    text("https://example.com/a https://example.com/b"),       # two of them
    text("http://example.com/a"),                              # not https
    text("javascript:alert(1)"),
    text("https://user:secret@example.com/a"),                 # credentials in it
    text(REDDIT, private=True),                                # a password manager's
    text("ş"),                                                 # OpenDeX's own typing of one letter
    text("https://example.com/" + "a" * 5000),                 # far too long
    Content("image", b"\x89PNG"),
    text(""),
], ids=["sentence", "two", "http", "javascript", "credentials", "private", "one-letter", "long", "picture", "empty"])
async def test_whatever_is_not_one_https_address_is_dropped_without_a_trace(content):
    sync, pc, phone, events = _links()
    await sync.tick()
    await _copied_on_phone(sync, phone, content)
    assert _offered(events) == []
    assert pc.writes == []


async def test_the_address_is_offered_in_the_rebuilt_form():
    sync, _pc, phone, events = _links()
    await sync.tick()
    await _copied_on_phone(sync, phone, text("  https://www.reddit.com/r/hukuk/şikayet \n"))
    assert [o["web_url"] for o in _offered(events)] == ["https://www.reddit.com/r/hukuk/%C5%9Fikayet"]


async def test_this_pcs_own_clipboard_is_never_sent_or_written_in_this_mode():
    sync, pc, phone, events = _links()
    await sync.tick()
    pc.copy(text(REDDIT))
    await sync.tick()
    await sync.tick()
    assert phone.writes == [] and _offered(events) == []               # a link copied on THIS PC is not the phone's news


async def test_the_manual_mode_reads_nothing_and_offers_nothing():
    sync, pc, phone, events = _links("manual")
    await sync.tick()
    await _copied_on_phone(sync, phone, text(REDDIT))
    assert phone.reads == 0 and _offered(events) == [] and pc.writes == []


async def test_the_fetch_button_hands_the_content_over_and_offers_nothing():
    sync, pc, phone, events = _links("manual")
    phone.copy(text(REDDIT))
    await sync.fetch()
    assert pc.writes == [REDDIT] and _offered(events) == []            # the user asked for it: no second question


async def test_the_automatic_mode_offers_the_link_too_and_still_mirrors_it_once():
    sync, pc, phone, events = _links("auto", windows={("com.reddit.frontpage", 243): "w-reddit"})
    await sync.tick()
    await sync._on_focus(display_id=243, package="com.reddit.frontpage")
    await _copied_on_phone(sync, phone, text(REDDIT))
    assert pc.writes == [REDDIT]
    assert [o["window_id"] for o in _offered(events)] == ["w-reddit"]
    await sync.tick()
    await sync.tick()
    assert len(_offered(events)) == 1                                  # not again on the next looks


async def test_the_automatic_mode_does_not_offer_what_this_pc_sent():
    sync, pc, phone, events = _links("auto")
    await sync.tick()
    pc.copy(text(REDDIT))
    await sync.tick()
    await sync.tick()
    assert phone.writes == [REDDIT.encode()] and _offered(events) == []


async def test_a_phone_that_cannot_push_is_asked_on_every_look_in_this_mode():
    sync, _pc, phone, events = _links(push=False)
    await sync.tick()
    stamps = phone.stamps
    await sync.tick()
    assert phone.stamps == stamps + 1                                  # an old helper has to be asked (once a second)
    phone.copy(text(REDDIT))
    await sync.tick()
    assert [o["web_url"] for o in _offered(events)] == [REDDIT]


async def test_the_same_pushed_stamp_twice_is_one_offer():
    sync, _pc, phone, events = _links()
    await sync.tick()
    await _copied_on_phone(sync, phone, text(REDDIT))
    await sync._on_phone_changed({"stamp": phone.at})                  # HyperOS calls the listener twice for one copy
    await sync.tick()
    assert len(_offered(events)) == 1 and phone.reads == 1


async def test_the_focus_listener_is_attached_with_the_watch_and_detached_with_it():
    sync, _pc, _phone, events = _links()
    unsubscribe = MagicMock()
    events.on = MagicMock(return_value=unsubscribe)
    sync.start()
    assert [call.args[0] for call in events.on.call_args_list] == ["device_daemon_connected", "device_task_focused"]
    await sync.stop()
    assert unsubscribe.call_count == 2


async def test_an_empty_package_clears_what_was_in_front():
    sync, _pc, phone, events = _links(windows={("com.reddit.frontpage", 243): "w-reddit"})
    await sync.tick()
    await sync._on_focus(display_id=243, package="com.reddit.frontpage")
    await sync._on_focus(display_id=0, package="")
    await _copied_on_phone(sync, phone, text(REDDIT))
    assert _offered(events)[0]["package"] is None


async def test_a_site_copied_without_its_scheme_is_offered_as_https():
    """`chatgpt.com` copied in Chrome: the browser would open it over https, so it is offered like the full address."""
    sync, pc, phone, events = _links(windows={("com.android.chrome", 243): "w-chrome"})
    await sync.tick()
    await sync._on_focus(display_id=243, package="com.android.chrome")
    await _copied_on_phone(sync, phone, text("chatgpt.com"))
    assert _offered(events) == [{"web_url": "https://chatgpt.com", "host": "chatgpt.com", "window_id": "w-chrome", "package": "com.android.chrome"}]
    assert pc.writes == []


@pytest.mark.parametrize("content", [text("main.py"), text("user@site.com"), text("Mr.Smith"), text("1.2.3"), text("chatgpt.com is down")],
                         ids=["file", "mail", "capital", "number", "sentence"])
async def test_what_only_looks_like_a_site_is_not_offered(content):
    sync, pc, phone, events = _links()
    await sync.tick()
    await _copied_on_phone(sync, phone, content)
    assert _offered(events) == [] and pc.writes == []


# ---------------------------------------------------------------- what was last copied across: where from, and which site

async def test_the_last_record_names_the_app_and_the_site_of_an_address_copied_on_the_phone_in_auto():
    sync, _pc, phone, _events = _links("auto")
    await sync.tick()
    await sync._on_focus(display_id=243, package="com.android.chrome")
    await _copied_on_phone(sync, phone, text("https://chatgpt.com/c/123?token=secret"))
    last = sync.last
    assert (last.direction, last.package, last.host) == ("to_pc", "com.android.chrome", "chatgpt.com")
    assert "secret" not in repr(last) and "/c/123" not in repr(last)           # the site only, never the address


async def test_other_text_is_remembered_with_its_app_but_with_no_site():
    sync, _pc, phone, _events = _links("auto")
    await sync.tick()
    await sync._on_focus(display_id=0, package="com.whatsapp")
    await _copied_on_phone(sync, phone, text("see you at 5"))
    assert (sync.last.package, sync.last.host) == ("com.whatsapp", None)


async def test_in_the_links_mode_the_last_offer_is_recorded_as_offered():
    sync, pc, phone, _events = _links("links")
    await sync.tick()
    await sync._on_focus(display_id=243, package="com.reddit.frontpage")
    await _copied_on_phone(sync, phone, text(REDDIT))
    assert (sync.last.direction, sync.last.package, sync.last.host) == ("offered", "com.reddit.frontpage", "reddit.com")
    assert pc.writes == []


async def test_a_copy_that_is_not_an_address_leaves_no_offer_record_in_the_links_mode():
    sync, _pc, phone, _events = _links("links")
    await sync.tick()
    await _copied_on_phone(sync, phone, text("just words"))
    assert sync.last is None


async def test_a_button_fetch_gives_the_site_but_not_the_app_it_cannot_know():
    sync, _pc, phone, _events = _links("manual")
    await sync._on_focus(display_id=243, package="com.android.chrome")
    phone.copy(text("chatgpt.com"))
    last = await sync.fetch()
    assert (last.package, last.host) == (None, "chatgpt.com")


async def test_a_copied_text_does_not_stay_on_the_phone_when_it_cannot_be_fetched():
    from unittest.mock import AsyncMock, MagicMock

    from app.clipboard.phone import DIR, PhoneClipboard

    adb = MagicMock(shell=AsyncMock(), run=AsyncMock(side_effect=OSError("pull")))
    phone = PhoneClipboard(adb, lambda: None, lambda: "SER")
    phone._call = AsyncMock(return_value={"ok": True, "kind": "text", "path": f"{DIR}/out.txt"})
    with pytest.raises(OSError):
        await phone.read()
    assert adb.shell.await_args.args[0] == f"rm -f {DIR}/out.txt"
