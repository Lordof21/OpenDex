"""What macOS and Linux say about the network this computer is on, brought into the one form network_assessment.py reads.

Its parsers were written for the tables of Windows' `route print`, `arp -a` and `netsh wlan`; the readers here ask the tools of the other
systems and hand over the same tables, so there is one set of rules for the verdict. The `*_table` functions are pure."""
from __future__ import annotations

import ipaddress
import json
import re
import sys
from collections.abc import Awaitable, Callable

Run = Callable[..., Awaitable[str]]


def _route_row(dest: str, mask: str, gateway: str, own_ip: str, metric: int) -> str:
    return f"{dest} {mask} {gateway} {own_ip} {metric}"


def _arp_rows(own_ip: str, rows: list[tuple[str, str]]) -> str:
    """macOS writes a MAC without leading zeros."""
    lines = [f"{own_ip} --- 0x1"]
    for ip, mac in rows:
        parts = re.split("[:-]", mac)
        if len(parts) == 6:
            lines.append(f"  {ip}  {'-'.join(p.zfill(2) for p in parts)}  dynamic")
    return "\n".join(lines)


def _wifi_lines(ssid: str, bssid: str, security: str) -> str:
    return f"SSID : {ssid}\nBSSID : {bssid}\nAuthentication : {security}\n"


# ------------------------------------------------------------------ Linux (iproute2, NetworkManager)


def linux_route_table(addresses: str, routes: str) -> str:
    """`ip -j -4 addr`, `ip -j -4 route`."""
    own: dict[str, str] = {}
    rows = []
    for link in json.loads(addresses or "[]"):
        for info in link.get("addr_info", []):
            if info.get("family") != "inet" or info.get("scope") != "global":
                continue
            name = link["ifname"]
            own.setdefault(name, info["local"])
            network = ipaddress.IPv4Network(f"{info['local']}/{info['prefixlen']}", strict=False)
            rows.append(_route_row(str(network.network_address), str(network.netmask), "on-link", info["local"], 1))
    for route in json.loads(routes or "[]"):
        if route.get("dst") == "default" and route.get("gateway") and route.get("dev") in own:
            rows.append(_route_row("0.0.0.0", "0.0.0.0", route["gateway"], own[route["dev"]], int(route.get("metric") or 0)))
    return "\n".join(rows)


def linux_arp_table(addresses: str, neighbours: str) -> str:
    """`ip -j -4 neigh`: an entry nobody answered for has no lladdr."""
    own = {link["ifname"]: info["local"] for link in json.loads(addresses or "[]")
           for info in link.get("addr_info", []) if info.get("family") == "inet"}
    by_device: dict[str, list[tuple[str, str]]] = {}
    for entry in json.loads(neighbours or "[]"):
        if entry.get("lladdr") and "FAILED" not in entry.get("state", []):
            by_device.setdefault(entry["dev"], []).append((entry["dst"], entry["lladdr"]))
    return "\n".join(_arp_rows(own[device], rows) for device, rows in by_device.items() if device in own)


def linux_wifi(listing: str) -> str:
    """`nmcli -t -f ACTIVE,SSID,BSSID,SECURITY dev wifi`: fields split by ":", a ":" inside a field written as "\\:"."""
    for line in listing.splitlines():
        fields = [f.replace("\\:", ":").replace("\\\\", "\\") for f in re.split(r"(?<!\\):", line)]
        if len(fields) == 4 and fields[0] == "yes":
            return _wifi_lines(fields[1], fields[2], fields[3] or "Open")
    return ""


# ------------------------------------------------------------------ macOS


def mac_route_table(interfaces: str, default: str) -> str:
    """`ifconfig`, `route -n get default`."""
    gateway = re.search(r"gateway:\s*(\S+)", default or "")
    routed = re.search(r"interface:\s*(\S+)", default or "")
    rows = []
    for name, ip, mask in _mac_addresses(interfaces):
        network = ipaddress.IPv4Network(f"{ip}/{mask}", strict=False)
        rows.append(_route_row(str(network.network_address), str(network.netmask), "on-link", ip, 1))
        if gateway and routed and routed.group(1) == name:
            rows.append(_route_row("0.0.0.0", "0.0.0.0", gateway.group(1), ip, 0))
    return "\n".join(rows)


def _mac_addresses(interfaces: str) -> list[tuple[str, str, str]]:
    """(interface, address, dotted mask) out of `ifconfig`, which writes the mask as 0xffffff00."""
    found, name = [], ""
    for line in (interfaces or "").splitlines():
        header = re.match(r"^(\S+?):\s", line)
        if header:
            name = header.group(1)
        inet = re.match(r"^\s+inet (\S+) .*?netmask 0x([0-9a-f]{8})", line)
        if inet and not inet.group(1).startswith("127."):
            found.append((name, inet.group(1), str(ipaddress.IPv4Address(int(inet.group(2), 16)))))
    return found


def mac_arp_table(interfaces: str, neighbours: str) -> str:
    """`arp -an`: "? (192.168.1.1) at a4:2b:0:1:2:3 on en0 ifscope [ethernet]"."""
    own = {name: ip for name, ip, _mask in reversed(_mac_addresses(interfaces))}
    by_device: dict[str, list[tuple[str, str]]] = {}
    for ip, mac, device in re.findall(r"\((\d+\.\d+\.\d+\.\d+)\) at ([0-9a-f:]+) on (\S+)", neighbours or ""):
        by_device.setdefault(device, []).append((ip, mac))
    return "\n".join(_arp_rows(own[device], rows) for device, rows in by_device.items() if device in own)


def mac_wifi(profile: str) -> str:
    """`system_profiler SPAirPortDataType -json`. macOS hides the network's name from programs without the location permission; the kind of
    protection it does tell. The name is then just "Wi-Fi"."""
    for item in json.loads(profile or "{}").get("SPAirPortDataType", []):
        for interface in item.get("spairport_airport_interfaces", []):
            current = interface.get("spairport_current_network_information")
            if not current:
                continue
            name = current.get("_name") or ""
            mode = str(current.get("spairport_security_mode") or "")
            security = "Open" if mode.endswith("_none") else mode.rsplit("mode_", 1)[-1].replace("_", " ")
            return _wifi_lines("Wi-Fi" if not name or "redacted" in name else name, "", security)
    return ""


# ------------------------------------------------------------------ the readers


def readers(run: Run) -> dict[str, Callable[[], Awaitable[str]]]:
    """route / arp / netsh for this system, as Probes takes them."""
    if sys.platform == "darwin":
        async def route() -> str:
            return mac_route_table(await run("/sbin/ifconfig", timeout_s=4.0), await run("/sbin/route", "-n", "get", "default", timeout_s=4.0))

        async def arp() -> str:
            return mac_arp_table(await run("/sbin/ifconfig", timeout_s=4.0), await run("/usr/sbin/arp", "-an", timeout_s=4.0))

        async def wifi() -> str:
            return mac_wifi(await run("/usr/sbin/system_profiler", "SPAirPortDataType", "-json", timeout_s=6.0))
    else:
        async def route() -> str:
            return linux_route_table(await run("ip", "-j", "-4", "addr", timeout_s=4.0), await run("ip", "-j", "-4", "route", timeout_s=4.0))

        async def arp() -> str:
            return linux_arp_table(await run("ip", "-j", "-4", "addr", timeout_s=4.0), await run("ip", "-j", "-4", "neigh", timeout_s=4.0))

        async def wifi() -> str:
            return linux_wifi(await run("nmcli", "-t", "-f", "ACTIVE,SSID,BSSID,SECURITY", "dev", "wifi", timeout_s=4.0))
    return {"route": route, "arp": arp, "netsh": wifi}
