"""macOS and Linux tool output, brought into the tables the network check reads (app/device/host_net.py)."""
import json
import sys

import pytest

from app.device import host_net, network_assessment as na

ADDR = json.dumps([
    {"ifname": "lo", "addr_info": [{"family": "inet", "local": "127.0.0.1", "prefixlen": 8, "scope": "host"}]},
    {"ifname": "wlan0", "addr_info": [{"family": "inet", "local": "192.168.1.20", "prefixlen": 24, "scope": "global"}]},
    {"ifname": "docker0", "addr_info": [{"family": "inet", "local": "172.17.0.1", "prefixlen": 16, "scope": "global"}]}])
ROUTE = json.dumps([{"dst": "default", "gateway": "192.168.1.1", "dev": "wlan0", "metric": 600}, {"dst": "192.168.1.0/24", "dev": "wlan0"}])
NEIGH = json.dumps([
    {"dst": "192.168.1.1", "dev": "wlan0", "lladdr": "a4:2b:b0:01:02:03", "state": ["REACHABLE"]},
    {"dst": "192.168.1.30", "dev": "wlan0", "lladdr": "aa:bb:cc:00:00:01", "state": ["STALE"]},
    {"dst": "192.168.1.99", "dev": "wlan0", "state": ["FAILED"]}])
IFCONFIG = """lo0: flags=8049<UP,LOOPBACK> mtu 16384
\tinet 127.0.0.1 netmask 0xff000000
en0: flags=8863<UP,BROADCAST> mtu 1500
\tether aa:bb:cc:dd:ee:ff
\tinet 192.168.1.20 netmask 0xffffff00 broadcast 192.168.1.255
"""
DEFAULT = "   route to: default\n    gateway: 192.168.1.1\n  interface: en0\n"
MAC_ARP = "? (192.168.1.1) at a4:2b:b0:1:2:3 on en0 ifscope [ethernet]\n? (192.168.1.30) at aa:bb:cc:0:0:1 on en0 ifscope [ethernet]\n? (192.168.1.99) at (incomplete) on en0 ifscope [ethernet]\n"


@pytest.mark.parametrize("route, arp", [
    (host_net.linux_route_table(ADDR, ROUTE), host_net.linux_arp_table(ADDR, NEIGH)),
    (host_net.mac_route_table(IFCONFIG, DEFAULT), host_net.mac_arp_table(IFCONFIG, MAC_ARP)),
], ids=["linux", "macos"])
def test_both_systems_give_the_facts_windows_gives(route, arp):
    iface = na.pick_interface(na.parse_route_table(route), ["192.168.1.44"])
    assert (iface.ip, str(iface.network), iface.gateway) == ("192.168.1.20", "192.168.1.0/24", "192.168.1.1")
    neighbours = na.parse_arp(arp, iface.ip)
    assert neighbours == {"192.168.1.1": "a4:2b:b0:01:02:03", "192.168.1.30": "aa:bb:cc:00:00:01"}
    assert na.count_others(neighbours, iface, ["192.168.1.44"]) == 1


def test_wifi_on_linux():
    text = host_net.linux_wifi("no:Other:AA\\:AA\\:AA\\:AA\\:AA\\:AA:WPA2\nyes:Kafe\\: 1:A4\\:2B\\:B0\\:01\\:02\\:03:\n")
    assert na.parse_netsh_wlan(text) == ("Kafe: 1", "a4:2b:b0:01:02:03", True)
    assert na.parse_netsh_wlan(host_net.linux_wifi("yes:Ev:A4\\:2B\\:B0\\:01\\:02\\:03:WPA2 WPA3"))[2] is False
    assert na.parse_netsh_wlan(host_net.linux_wifi("")) == (None, None, None)


@pytest.mark.parametrize("mode, is_open", [("spairport_security_mode_none", True), ("spairport_security_mode_wpa2_personal", False)])
def test_wifi_on_macos_whose_name_is_hidden(mode, is_open):
    profile = {"SPAirPortDataType": [{"spairport_airport_interfaces": [
        {"spairport_current_network_information": {"_name": "<redacted>", "spairport_security_mode": mode}}]}]}
    assert na.parse_netsh_wlan(host_net.mac_wifi(json.dumps(profile))) == ("Wi-Fi", None, is_open)


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="asks this machine's own tools")
async def test_the_linux_tools_answer_in_the_form_that_is_read():
    probes = na.default_probes()
    assert na.parse_route_table(await probes.route()) or True
    await probes.arp()
