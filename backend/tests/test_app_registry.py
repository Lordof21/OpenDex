"""App list parsing: scrcpy list_apps format (real labels) + pm --brief fallback.
Regression for the field bug where verbose query output produced names like
'null icon 0x7f...'."""
from app.apps.app_registry import (
    parse_brief_query,
    parse_scrcpy_app_list,
    prettify_package,
)

SCRCPY_OUTPUT = """
[server] INFO: List of apps:
 - Chrome                             [com.android.chrome]
 * Ayarlar                            [com.android.settings]
 - WhatsApp                           [com.whatsapp]
 - Some App [beta]                    [com.example.beta]
"""

BRIEF_OUTPUT = """
4 activities found:
  com.android.chrome/com.google.android.apps.chrome.Main
  com.android.settings/.Settings
  com.whatsapp/.Main
  com.whatsapp/.Main
"""


class TestScrcpyListParsing:
    def test_real_labels_and_packages(self):
        apps = {a.package: a.display_name for a in parse_scrcpy_app_list(SCRCPY_OUTPUT)}
        assert apps["com.android.chrome"] == "Chrome"
        assert apps["com.android.settings"] == "Ayarlar"  # localized, system app (*)
        assert apps["com.whatsapp"] == "WhatsApp"

    def test_label_containing_brackets_keeps_last_bracket_as_package(self):
        apps = {a.package: a.display_name for a in parse_scrcpy_app_list(SCRCPY_OUTPUT)}
        assert apps["com.example.beta"] == "Some App [beta]"

    def test_no_null_icon_garbage_ever(self):
        for app in parse_scrcpy_app_list(SCRCPY_OUTPUT):
            assert "null" not in app.display_name
            assert "icon" not in app.display_name

    def test_noise_lines_ignored(self):
        assert parse_scrcpy_app_list("[server] INFO: nothing\nrandom text") == []


class TestBriefFallback:
    def test_packages_deduplicated_and_prettified(self):
        apps = parse_brief_query(BRIEF_OUTPUT)
        packages = [a.package for a in apps]
        assert packages == sorted(set(packages))  # dedupe + stable order
        by_pkg = {a.package: a.display_name for a in apps}
        assert by_pkg["com.whatsapp"] == "Whatsapp"
        assert by_pkg["com.android.chrome"] == "Chrome"

    def test_header_lines_ignored(self):
        assert parse_brief_query("4 activities found:\n") == []


def test_prettify_package_uses_tail():
    assert prettify_package("com.google.android.youtube") == "Youtube"


# ---------------------------------------------------------------- the list is read again when the phone says so


async def test_a_pushing_phone_keeps_the_list_until_it_says_the_apps_changed(monkeypatch):
    """Field log: the PC started a JVM on the phone for the whole app list every five minutes. With the daemon's package
    push the cached list stays valid (30 min net) and is read again only after a change event."""
    from types import SimpleNamespace

    from app.apps import app_registry as module
    from app.apps.app_registry import AppRegistry

    reads = []

    async def fake_extract(adb, serial, size=128):
        reads.append(serial)
        return {"com.a": "A"}

    monkeypatch.setattr("app.apps.icon_service.batch_extract_icons", fake_extract)
    clock = [1000.0]
    monkeypatch.setattr(module.time, "monotonic", lambda: clock[0])
    pushed = [True]
    registry = AppRegistry(SimpleNamespace(), SimpleNamespace(), packages_pushed=lambda: pushed[0])

    await registry.list_launcher_apps("SER")
    clock[0] += 10 * 60                                   # ten minutes later: still the same answer
    await registry.list_launcher_apps("SER")
    assert reads == ["SER"]

    registry.invalidate()                                 # the phone said an app was installed
    await registry.list_launcher_apps("SER")
    assert reads == ["SER", "SER"]

    pushed[0] = False                                     # a phone that does not push: the old minute
    clock[0] += 61
    await registry.list_launcher_apps("SER")
    assert reads == ["SER", "SER", "SER"]
