"""The 5555 network safety check (app/device/network_assessment.py): who hosts the network, who else is on it, and the verdict.

The parsers are fed the real shapes of `route print -4`, `arp -a` and `netsh wlan show interfaces` (an English and a Turkish
Windows), the verdict is a plain table, and the whole pipeline runs against fake probes — no network is touched.
"""
import ipaddress
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.api.v1.endpoints import pairing as ep
from app.device import network_assessment as na

ROUTE = """\
Active Routes:
Network Destination        Netmask          Gateway       Interface  Metric
          0.0.0.0          0.0.0.0   172.27.178.157   172.27.178.180     35
        127.0.0.0        255.0.0.0         On-link         127.0.0.1    331
        127.0.0.1  255.255.255.255         On-link         127.0.0.1    331
     172.27.178.0    255.255.255.0         On-link    172.27.178.180    291
   172.27.178.180  255.255.255.255         On-link    172.27.178.180    291
   172.27.178.255  255.255.255.255         On-link    172.27.178.180    291
    192.168.137.0    255.255.255.0         On-link     192.168.137.1    281
    192.168.137.1  255.255.255.255         On-link     192.168.137.1    281
  192.168.137.255  255.255.255.255         On-link     192.168.137.1    281
        224.0.0.0        240.0.0.0         On-link         127.0.0.1    331
"""
# Turkish Windows words "Bağlantı" instead of "On-link": only numbers are read
ROUTE_TR = ROUTE.replace("On-link", "Bağlantı  ").replace("Active Routes", "Etkin Yollar")

ARP = """\

Interface: 172.27.178.180 --- 0x4
  Internet Address      Physical Address      Type
  172.27.178.157        2e-2d-72-75-71-05     dynamic
  172.27.178.20         aa-bb-cc-00-00-01     dynamic
  172.27.178.255        ff-ff-ff-ff-ff-ff     static
  224.0.0.22            01-00-5e-00-00-16     static

Interface: 192.168.137.1 --- 0x6
  Internet Address      Physical Address      Type
  192.168.137.7         de-ad-be-ef-00-07     dynamic
"""
ARP_TR = ARP.replace("Interface:", "Arabirim:").replace("dynamic", "dinamik").replace("static", "statik")

NETSH = """\
    Name                   : Wi-Fi
    State                  : connected
    SSID                   : POCO X7 Pro
    BSSID                  : 2e:2d:72:75:71:05
    Authentication         : WPA2-Personal
"""
NETSH_OPEN = NETSH.replace("WPA2-Personal", "Open")
NETSH_TR_OPEN = NETSH.replace("Authentication", "Kimlik doğrulama").replace("WPA2-Personal", "Açık")

PHONE = ["172.27.178.157"]


def probes(*, route=ROUTE, arp=ARP, netsh=NETSH, profiles="[]"):
    return na.Probes(
        route=AsyncMock(return_value=route), arp=AsyncMock(return_value=arp), netsh=AsyncMock(return_value=netsh),
        profiles=AsyncMock(return_value=profiles), poke=lambda network, ip: None, sleep=AsyncMock(),
    )


# ---------------------------------------------------------------- parsing


@pytest.mark.parametrize("text", [ROUTE, ROUTE_TR])
def test_route_table_gives_each_interface_its_subnet_and_gateway(text):
    ifaces = {i.ip: i for i in na.parse_route_table(text)}
    assert set(ifaces) == {"172.27.178.180", "192.168.137.1"}                       # loopback / multicast never
    assert ifaces["172.27.178.180"].gateway == "172.27.178.157"
    assert ifaces["172.27.178.180"].network == ipaddress.ip_network("172.27.178.0/24")
    assert ifaces["192.168.137.1"].gateway is None


def test_the_phones_own_subnet_picks_the_interface_not_the_default_route():
    ifaces = na.parse_route_table(ROUTE)
    assert na.pick_interface(ifaces, ["192.168.137.9"]).ip == "192.168.137.1"        # phone joined the PC's hotspot
    assert na.pick_interface(ifaces, PHONE).ip == "172.27.178.180"
    assert na.pick_interface(ifaces, []).ip == "172.27.178.180"                       # no phone address: the default route
    assert na.pick_interface([], PHONE) is None


def test_who_hosts_the_network():
    ifaces = na.parse_route_table(ROUTE)
    wifi, hotspot = ifaces[0], ifaces[1]
    assert na.host_kind(wifi, PHONE) == "phone"                                        # the gateway IS the phone
    assert na.host_kind(wifi, ["172.27.178.99"]) == "router"                           # somebody else's gateway
    assert na.host_kind(hotspot, ["192.168.137.9"]) == "pc"                            # Windows hosts, the phone joined
    assert na.host_kind(wifi, []) == "unknown"                                         # nobody can say without the phone


@pytest.mark.parametrize("text", [ARP, ARP_TR])
def test_arp_is_read_per_interface_and_others_exclude_us_the_router_the_phone_and_broadcasts(text):
    iface = next(i for i in na.parse_route_table(ROUTE) if i.ip == "172.27.178.180")
    neighbours = na.parse_arp(text, iface.ip)
    assert set(neighbours) == {"172.27.178.157", "172.27.178.20", "172.27.178.255", "224.0.0.22"}
    assert na.count_others(neighbours, iface, PHONE) == 1                              # only .20
    assert na.count_others(neighbours, iface, []) == 1                                 # the router is skipped by itself


def test_netsh_tells_ssid_and_whether_the_wifi_is_open_in_any_language():
    assert na.parse_netsh_wlan(NETSH) == ("POCO X7 Pro", "2e:2d:72:75:71:05", False)
    assert na.parse_netsh_wlan(NETSH_OPEN)[2] is True
    assert na.parse_netsh_wlan(NETSH_TR_OPEN)[2] is True
    assert na.parse_netsh_wlan("")[2] is None


# ---------------------------------------------------------------- the verdict


@pytest.mark.parametrize("kwargs, level, reasons", [
    (dict(host="phone", others=0), "safe", ["own_hotspot", "nobody_else"]),
    (dict(host="pc", others=0), "safe", ["own_hotspot", "nobody_else"]),
    (dict(host="phone", others=2), "caution", ["own_hotspot", "others_present"]),                   # somebody joined the hotspot
    (dict(host="phone", others=0, open_wifi=True), "caution", ["own_hotspot", "nobody_else", "open_wifi"]),
    (dict(host="router", others=4), "caution", ["shared_router", "others_present"]),                # a home network
    (dict(host="router", others=3, public_profile=True), "danger", ["shared_router", "others_present", "public_profile"]),
    (dict(host="router", others=1, open_wifi=True), "danger", ["shared_router", "others_present", "open_wifi"]),
    (dict(host="router", others=30), "danger", ["shared_router", "others_present", "crowded"]),
    (dict(host="phone", others=None), "caution", ["own_hotspot", "unmeasured"]),                    # never "safe" unmeasured
    (dict(host="unknown", others=None), "caution", ["unmeasured"]),
    (dict(host="phone", others=0, public_profile=True), "safe", ["own_hotspot", "nobody_else"]),    # Windows calls hotspots "Public"
])
def test_the_verdict_table(kwargs, level, reasons):
    verdict = na.classify(**kwargs)
    assert (verdict.level, verdict.reasons) == (level, reasons)


def test_pairing_support_follows_the_android_version_and_the_fingerprint_hides_the_network():
    assert na.classify("router", 1, pairing_supported=False).pairing_supported is False
    iface = na.parse_route_table(ROUTE)[0]
    one = na.fingerprint_of("Home", iface, "aa:bb")
    assert one == na.fingerprint_of("Home", iface, "aa:bb") and one != na.fingerprint_of("Cafe", iface, "aa:bb")
    assert "Home" not in one and len(one) == 16
    assert na.fingerprint_of("Home", None, None) is None


# ---------------------------------------------------------------- the pipeline


async def test_a_phone_hotspot_with_nobody_else_on_it_is_safe():
    alone = "\n".join(line for line in ARP.splitlines() if "172.27.178.20 " not in line)
    verdict = await na.assess_network(PHONE, 35, probes=probes(arp=alone))
    assert (verdict.level, verdict.host, verdict.others, verdict.ssid, verdict.pairing_supported) == ("safe", "phone", 0, "POCO X7 Pro", True)
    assert verdict.fingerprint and "POCO" not in verdict.fingerprint


async def test_a_public_profile_on_a_shared_router_is_danger_but_never_on_the_users_own_hotspot():
    profiles = '[{"name":"Cafe WiFi 2","category":0}]'
    shared = await na.assess_network(
        ["172.27.178.99"], 29, probes=probes(netsh=NETSH.replace("POCO X7 Pro", "Cafe WiFi"), profiles=profiles))
    assert (shared.level, shared.host, "public_profile" in shared.reasons, shared.pairing_supported) == ("danger", "router", True, False)

    own = await na.assess_network(PHONE, 35, probes=probes(profiles='[{"name":"POCO X7 Pro 14","category":0}]'))
    assert own.host == "phone" and "public_profile" not in own.reasons and own.level == "caution"   # .20 is somebody else


async def test_an_open_wifi_is_danger_on_a_shared_router():
    verdict = await na.assess_network(["172.27.178.99"], 35, probes=probes(netsh=NETSH_OPEN))
    assert verdict.level == "danger" and "open_wifi" in verdict.reasons


async def test_what_cannot_be_read_is_an_honest_caution_never_a_safe_and_never_an_error():
    broken = na.Probes(route=AsyncMock(side_effect=OSError("no route.exe")))
    verdict = await na.assess_network(PHONE, 35, probes=broken)
    assert (verdict.level, verdict.reasons, verdict.pairing_supported) == ("caution", ["unmeasured"], True)

    nothing = await na.assess_network(PHONE, None, probes=probes(route="no table here"))
    assert nothing.level == "caution" and nothing.pairing_supported is None

    slow = na.Probes(route=lambda: __import__("asyncio").sleep(5))
    assert (await na.assess_network(PHONE, 35, probes=slow, timeout_s=0.05)).reasons == ["unmeasured"]


async def test_a_failing_side_probe_only_loses_its_own_facts():
    probes_ = probes()
    probes_.profiles = AsyncMock(side_effect=OSError("powershell blocked"))
    probes_.netsh = AsyncMock(side_effect=OSError("no wlan service"))
    verdict = await na.assess_network(PHONE, 35, probes=probes_)
    assert verdict.host == "phone" and verdict.others == 1 and verdict.ssid is None


# ---------------------------------------------------------------- the endpoint


async def test_the_endpoint_hands_the_phones_addresses_and_android_version_to_the_check(monkeypatch):
    seen = {}

    async def fake_assess(phone_ips, android_api):
        seen["args"] = (phone_ips, android_api)
        return na.classify("phone", 0, pairing_supported=True)

    monkeypatch.setattr(ep, "assess_network", fake_assess)
    ctx = SimpleNamespace(
        serial="USB1", device_manager=SimpleNamespace(get_device_wifi_ips=AsyncMock(return_value=PHONE)),
        window_manager=SimpleNamespace(_profile=SimpleNamespace(android_api=35)),
    )
    verdict = await ep.get_network_assessment(ctx)
    assert seen["args"] == (PHONE, 35) and verdict.level == "safe"


async def test_the_endpoint_still_answers_without_a_phone_or_a_readable_address(monkeypatch):
    async def fake_assess(phone_ips, android_api):
        return na.unmeasured()

    monkeypatch.setattr(ep, "assess_network", fake_assess)
    ctx = SimpleNamespace(
        serial=None, device_manager=SimpleNamespace(get_device_wifi_ips=AsyncMock(side_effect=OSError)),
        window_manager=SimpleNamespace(_profile=None),
    )
    assert (await ep.get_network_assessment(ctx)).reasons == ["unmeasured"]
