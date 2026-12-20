"""A notification's `web_url`: the daemon picks the address on the phone (WebLinks.java); the backend only lets through what
`clean_https_url` rebuilds, and never offers one for a ringing call or an ongoing (system) notification."""
from __future__ import annotations

import pytest

from app.device.notification_parser import notifications_from_daemon

KEY = "0|com.reddit.frontpage|0|abc|10414"
REDDIT = "https://www.reddit.com/r/hukuk/comments/1ypd3o1/bunu_kullanmak_legal_mi/"


def item(**over):
    base = {
        "key": KEY, "package": "com.reddit.frontpage", "id": 0, "tag": "abc", "uid": 10414, "user": 0,
        "post_time": 1_000_000, "when": 1_000_000, "flags": 0x10, "importance": 3, "group_summary": False,
        "title": "hukuk:", "text": "bunu kullanmak legal mi?", "lines": [], "actions": [], "media": False,
        "content_intent": "flg=0x4000000 cmp=com.reddit.frontpage/.NotificationActivity (has extras)",
    }
    base.update(over)
    return base


def only(raw):
    (parsed,) = notifications_from_daemon([raw]).values()
    return parsed


def test_the_address_the_daemon_chose_reaches_the_item_and_the_ui_dict():
    parsed = only(item(web_url=REDDIT))
    assert parsed.web_url == REDDIT
    assert parsed.to_dict()["web_url"] == REDDIT


def test_a_notification_without_an_address_has_none():
    assert only(item()).web_url is None
    assert only(item()).to_dict()["web_url"] is None


@pytest.mark.parametrize("raw", [
    "http://www.reddit.com/r/hukuk/",                 # not https
    "javascript:alert(1)",
    "file:///sdcard/x",
    "https://user:secret@example.com/a",              # credentials in it
    "https://example.com/a\nb",                       # a control character
    "https://example.com/" + "a" * 2100,              # too long
    "", None, 5, ["https://example.com/a"],
])
def test_only_what_clean_https_url_accepts_gets_through(raw):
    assert only(item(web_url=raw)).web_url is None


def test_the_address_is_rebuilt_not_passed_as_it_came():
    # a non-ASCII path is %-encoded: what comes out is what a browser and the shell can take
    assert only(item(web_url="https://www.reddit.com/r/hukuk/şikayet")).web_url == "https://www.reddit.com/r/hukuk/%C5%9Fikayet"


def test_a_ringing_call_or_alarm_never_offers_a_page():
    assert only(item(web_url=REDDIT, ringing="call")).web_url is None
    assert only(item(web_url=REDDIT, ringing="alarm")).web_url is None


def test_an_ongoing_notification_never_offers_a_page():
    assert only(item(web_url=REDDIT, flags=0x2)).web_url is None   # FLAG_ONGOING_EVENT
