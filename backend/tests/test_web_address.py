"""web_address: what may be passed on as a web address, and the one address in what a person copied."""
from __future__ import annotations

import pytest

from app.web_address import clean_https_url, link_from_copied, site_of


@pytest.mark.parametrize("copied, expected", [
    ("https://www.reddit.com/r/foss/s/xjXFaDAcps", "https://www.reddit.com/r/foss/s/xjXFaDAcps"),
    ("  https://chatgpt.com/c/123 \n", "https://chatgpt.com/c/123"),
    # a site as a browser's bar writes it
    ("chatgpt.com", "https://chatgpt.com"),
    ("www.reddit.com/r/foss", "https://www.reddit.com/r/foss"),
    ("chatgpt.com/c/123?model=x#top", "https://chatgpt.com/c/123?model=x#top"),
    ("example.com:8443/a", "https://example.com:8443/a"),
    ("news.ycombinator.com", "https://news.ycombinator.com"),
    ("çiçek.com", "https://xn--iek-1lab.com"),
])
def test_one_address_in_what_was_copied(copied, expected):
    assert link_from_copied(copied) == expected


@pytest.mark.parametrize("copied", [
    "http://example.com/a",                  # only https goes
    "javascript:alert(1)", "mailto:a@b.com", "tel:+905551234567", "file:///sdcard/x", "ftp://example.com/a",
    "https://user:secret@example.com/a",     # credentials in it
    "a sentence about chatgpt.com",          # more than the address
    "chatgpt.com chatgpt.com",               # two of them
    "readme.md", "main.py", "notes.txt", "report.pdf", "photo.jpg", "backup.zip",    # file names
    "user@site.com",                         # an e-mail address
    "localhost", "localhost:3000", "192.168.1.5", "192.168.1.5:8080/a",              # not a site name
    "1.2.3", "3.5mm", "e.g", "i.e.", "U.S.A",                                        # not a site name
    "Mr.Smith", "Hello.World",               # a word with a capital: written text, not a bar
    "", "   ", None, 5, ["chatgpt.com"],
])
def test_what_is_not_one_address_is_none(copied):
    assert link_from_copied(copied) is None


def test_the_site_shown_is_the_plain_host():
    assert site_of(link_from_copied("www.reddit.com/r/foss")) == "reddit.com"


def test_clean_https_url_is_unchanged_by_the_move_out_of_page_links():
    from app.windows import page_links
    assert page_links.clean_https_url is clean_https_url and page_links.site_of is site_of
