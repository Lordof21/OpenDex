"""The 5 GHz suggestion is made only for a session that really runs over the phone's own 2.4 GHz hotspot."""
import pytest

from app.device import hotspot_link as hl


def ap(*points: tuple[str, int]) -> str:
    inside = ", ".join(
        f"{name}=SoftApInfo{{bandwidth= 4, frequency= {mhz},bssid=00:00:00:00:00:00, wifiStandard= 6, mApInstanceIdentifier= {name}}}"
        for name, mhz in points)
    return f"mCurrentSoftApInfoMap {{{inside}}}\n"


ADDRESSES = (
    "1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever preferred_lft forever\n"
    "17: ccmni3    inet 10.122.108.239/8 scope global ccmni3\\       valid_lft forever preferred_lft forever\n"
    "116: ap0    inet 10.20.30.121/24 brd 10.20.30.255 scope global ap0\\       valid_lft forever preferred_lft forever\n"
)
HOME_WIFI = "30: wlan0    inet 192.168.1.34/24 brd 192.168.1.255 scope global wlan0\\       valid_lft forever preferred_lft forever\n"
OVER_HOTSPOT = "10.20.30.121:5555"


@pytest.mark.parametrize("mhz,band", [(2412, "2.4"), (2472, "2.4"), (5180, "5"), (5280, "5"), (5805, "5"), (5975, "6"), (0, None)])
def test_the_band_of_a_frequency(mhz, band):
    assert hl.band_of(mhz) == band


@pytest.mark.parametrize("mhz,band", [(2437, "2.4"), (5280, "5"), (6115, "6")])
def test_a_session_over_the_phones_hotspot_learns_its_band(mhz, band):
    assert hl.read_link(OVER_HOTSPOT, ap(("ap0", mhz)) + ADDRESSES) == {"over_hotspot": True, "band": band, "over_wifi": False}


def test_usb_is_not_over_the_hotspot_even_while_the_hotspot_is_on():
    assert hl.read_link("VSOJX8BMIZYTMJON", ap(("ap0", 2437)) + ADDRESSES)["over_hotspot"] is False


def test_the_home_router_is_not_the_hotspot_even_while_the_hotspot_is_on():
    assert hl.read_link("192.168.1.34:5555", ap(("ap0", 2437)) + ADDRESSES + HOME_WIFI)["over_hotspot"] is False


def test_no_hotspot_running():
    assert hl.read_link(OVER_HOTSPOT, ADDRESSES)["over_hotspot"] is False


def test_a_dual_band_hotspot_is_not_warned_about():
    text = ap(("ap0", 2437), ("ap1", 5180)) + ADDRESSES
    assert hl.read_link(OVER_HOTSPOT, text) == {"over_hotspot": True, "band": "5", "over_wifi": False}


def test_wireless_debugging_by_name():
    serial = "adb-ABC123-xyz._adb-tls-connect._tcp"
    assert hl.read_link(serial, ap(("ap0", 2437)) + ADDRESSES) == {"over_hotspot": True, "band": "2.4", "over_wifi": False}
    assert hl.read_link(serial, ap(("ap0", 2437)) + ADDRESSES + HOME_WIFI)["over_hotspot"] is False


async def test_usb_does_not_ask_the_phone_at_all():
    class Adb:
        async def shell(self, *_a, **_k):
            raise AssertionError("asked")

    assert await hl.hotspot_link(Adb(), "VSOJX8BMIZYTMJON") == {"over_hotspot": False, "band": None, "over_wifi": False}


@pytest.mark.parametrize("out,ok", [("Starting: Intent { act=android.settings.TETHER_SETTINGS }", True), ("Error: Activity not started", False)])
async def test_opening_the_setting_says_whether_it_opened(out, ok):
    class Adb:
        async def shell(self, command, **_k):
            assert command == "am start -a android.settings.TETHER_SETTINGS"
            return out

    assert await hl.open_hotspot_settings(Adb(), OVER_HOTSPOT) is ok


# ── What the phone's Wi-Fi switch would take away ────────────────────────────────────────────────────────────────────
APP_LINE = "127.0.0.1:28130"
on_hotspot = lambda ip, prefix: ip == "10.20.30.121"  # noqa: E731
on_home_wifi = lambda ip, prefix: ip == "192.168.1.34"  # noqa: E731


def test_the_apps_line_hides_the_network_so_this_computers_address_tells():
    phone = ap(("ap0", 5280)) + ADDRESSES
    assert hl.read_link(APP_LINE, phone, on_hotspot) == {"over_hotspot": True, "band": "5", "over_wifi": False}
    assert hl.read_link(APP_LINE, phone, lambda *_: False) == dict(hl.NOT_OVER_HOTSPOT)


def test_the_wifi_both_are_on_carries_the_session():
    assert hl.read_link(APP_LINE, ADDRESSES + HOME_WIFI, on_home_wifi)["over_wifi"] is True
    assert hl.read_link("192.168.1.34:5555", ADDRESSES + HOME_WIFI)["over_wifi"] is True
    # Joined to one network while this computer is on the hotspot: turning Wi-Fi off takes nothing away.
    assert hl.read_link(APP_LINE, ap(("ap0", 5280)) + ADDRESSES + HOME_WIFI, on_hotspot)["over_wifi"] is False


def test_this_computer_is_in_its_own_network_and_not_in_a_strange_one():
    assert hl.pc_is_in("127.0.0.1", 8) is True
    assert hl.pc_is_in("203.0.113.7", 24) is False
    assert hl.pc_is_in("not an address", 24) is False
