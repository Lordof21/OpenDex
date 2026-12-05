#!/usr/bin/env python
"""Handoff yapılandırma keşif aracı: telefona aktarmada (sanal ekran <-> ekran 0) uygulamanın neden yeniden kurulduğunu ölçer.

Android bir görevi başka ekrana taşıyınca iki ekranın Configuration'ı karşılaştırılır; farkın uygulamanın manifestteki
`configChanges` maskesinde olmayan bitleri etkinliği yeniden kurar (`wm_relaunch_resume_activity`). Bu araç o farkı cihazda
okur ve bitleri adlandırır. Yalnızca standart kütüphane, adb gerekir. Varsayılan olarak SADECE OKUR.

    python probe.py                       # ekranların yapılandırması + açık etkinliklerin configChanges'i + tahmin
    python probe.py --decode 0x2805d08    # bir wm_relaunch maskesini adlandır
    python probe.py --scan-rom            # ROM'da Xiaomi relaunch kancalarının izlerini ara (framework jar'larını çeker)
    python probe.py --experiment WINDOW   # (DEĞİŞTİRİR) OpenDeX penceresini telefona aktar, relaunch maskesini yakala, geri al

Rapor: HANDOFF_YAPILANDIRMA_ARASTIRMASI.md
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile

# Configuration.diff() bitleri (Android 16) + HyperOS (miui-framework: MiuiConfiguration.diff / diffMiuiConfiguration).
BITS = {
    0x1: "MCC", 0x2: "MNC", 0x4: "LOCALE", 0x8: "TOUCHSCREEN", 0x10: "KEYBOARD", 0x20: "KEYBOARD_HIDDEN",
    0x40: "NAVIGATION", 0x80: "ORIENTATION", 0x100: "SCREEN_LAYOUT", 0x200: "UI_MODE", 0x400: "SCREEN_SIZE",
    0x800: "SMALLEST_SCREEN_SIZE", 0x1000: "DENSITY", 0x2000: "LAYOUT_DIRECTION", 0x4000: "COLOR_MODE",
    0x8000: "GRAMMATICAL_GENDER", 0x100000: "BLUR(HyperOS)", 0x400000: "MIUI_THEME(HyperOS themeChanged)",
    0x800000: "MIUI_DISPLAY_ID(HyperOS display=)", 0x2000000: "MIUI_SCREEN_TYPE(HyperOS screenType)",
    0x8000000: "RESOURCES_UNUSED", 0x10000000: "FONT_WEIGHT_ADJUSTMENT", 0x20000000: "WINDOW_CONFIGURATION",
    0x40000000: "FONT_SCALE", 0x80000000: "ASSETS_PATHS",
}
# HyperOS ActivityRecordImpl.handleConfigChanges her uygulama için bu iki biti "karşılanmış" sayar: relaunch'a yol açmazlar.
HYPEROS_ALWAYS_HANDLED = 0x800000 | 0x2000000
# Ön-iniş (boyut + yoğunluk) bunları eşitleyebilir; aşağıdakiler sanal ekranın yapısından gelir ve eşitlenemez.
STRUCTURAL = 0x8 | 0x4000
# WindowOrganizerController.CONTROLLABLE_CONFIGS (cihazdan okundu): bir görevin yapılandırması yalnızca bunlar için geçersiz kılınabilir.
CONTROLLABLE = 0x20003C00

ROM_MARKERS = {
    "/system/framework/services.jar": [
        "enableCarMirrorRelaunchBlackList", "shouldRelaunchLocked", "handleAllConfigChanges", "getRelaunchFlag", "ignore_rro_relaunch",
    ],
    "/system_ext/framework/miui-services.jar": [
        "enableCarMirrorRelaunchBlacklist", "isWorldCirculate", "com.xiaomi.mirror", "FORCE_NOT_RELAUNCH",
        "config changed with UIAgentDisplay, disable relaunch",
    ],
    "/system_ext/framework/miui-framework.jar": ["UIAgentVirtualDisplay", "com.miui.voiceassist", "diffMiuiConfiguration"],
    "/system_ext/framework/miui-appcompat.appcontinuity.jar": [
        "miui.continuity.policy", "app_continuity_whitelist", "app_activity_notrelaunch_blacklist", "isContinuityNotRelaunch",
    ],
}


class Adb:
    def __init__(self, exe: str, serial: str | None):
        self.base = [exe] + (["-s", serial] if serial else [])

    def run(self, *args: str, timeout: float = 60.0) -> str:
        done = subprocess.run(self.base + list(args), capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
        return done.stdout

    def shell(self, command: str, timeout: float = 60.0) -> str:
        return self.run("shell", command, timeout=timeout)


def names(mask: int) -> list[str]:
    return [name for bit, name in sorted(BITS.items()) if mask & bit]



# ---------------------------------------------------------------- ekran yapılandırmaları
def display_configs(adb: Adb) -> dict[int, dict]:
    """`dumpsys window displays`: her ekranın override Configuration'ından dokunma / renk / HyperOS alanları."""
    out: dict[int, dict] = {}
    current = None
    for line in adb.shell("dumpsys window displays").splitlines():
        match = re.match(r"\s*(?:.*?\s)?Display: mDisplayId=(\d+)", line)
        if match:
            current = int(match.group(1))
            out[current] = {}
            continue
        if current is not None and line.strip().startswith("overrideConfig=") and "config" not in out[current]:
            cfg = line.strip()[len("overrideConfig="):]
            out[current] = {
                "config": cfg,
                "touchscreen": next((t for t in ("finger", "stylus", "-touch", "?touch") if t in cfg.split()), "?"),
                "hdr": next((t for t in ("hdr", "lowdr", "?ldr") if t in cfg.split()), "yok"),
                "wcg": next((t for t in ("widecg", "nowidecg", "?wideColorGamut") if t in cfg.split()), "yok"),
                "screenType": (re.search(r"screenType=(-?\d+)/(-?\d+)", cfg) or [None, "?", "?"])[1],
                "display": (re.search(r"\bdisplay=(-?\d+)", cfg) or [None, "?"])[1],
                "density": (re.search(r"(\d+)dpi", cfg) or [None, "?"])[1],
            }
    return out


def activity_masks(adb: Adb) -> list[dict]:
    """Açık etkinlikler: ekran, bileşen, manifestteki configChanges."""
    rows, display, current = [], None, None
    for line in adb.shell("dumpsys activity activities", timeout=120).splitlines():
        match = re.match(r"\s*Display #(\d+)", line)
        if match:
            display = int(match.group(1))
        match = re.search(r"\* Hist\s+#\d+: ActivityRecord\{\S+ u\d+ (\S+) t(\d+)\}", line)
        if match:
            current = {"display": display, "component": match.group(1), "task": int(match.group(2)), "configChanges": 0}
            rows.append(current)
        match = re.match(r"\s*configChanges=0x([0-9a-fA-F]+)", line)
        if match and current is not None and not current["configChanges"]:
            current["configChanges"] = int(match.group(1), 16)
    return rows


def report_state(adb: Adb) -> None:
    configs = display_configs(adb)
    print("== Ekran yapılandırmaları (dumpsys window displays) ==")
    for display_id, info in configs.items():
        if not info:
            continue
        print(f"  Ekran {display_id:>4}: dokunma={info['touchscreen']:7} hdr={info['hdr']:6} widecg={info['wcg']:9} "
              f"screenType={info['screenType']:>3} display={info['display']:>4} dpi={info['density']}")
    base = configs.get(0)
    virtual = [d for d in configs if d != 0 and configs[d]]
    if base and virtual:
        v = configs[virtual[0]]
        diff = []
        if base["touchscreen"] != v["touchscreen"]:
            diff.append("TOUCHSCREEN")
        if (base["hdr"], base["wcg"]) != (v["hdr"], v["wcg"]):
            diff.append("COLOR_MODE")
        if base["screenType"] != v["screenType"]:
            diff.append("MIUI_SCREEN_TYPE (HyperOS bunu her zaman 'karşılanmış' sayar)")
        if base["display"] != v["display"]:
            diff.append("MIUI_DISPLAY_ID (HyperOS bunu her zaman 'karşılanmış' sayar)")
        print(f"  Ekran 0 ile ekran {virtual[0]} arasındaki YAPISAL fark: {', '.join(diff) or 'yok'}")
    print("\n== Açık etkinlikler: manifestteki configChanges ve tahmin ==")
    print("  'yapısal relaunch' = dokunma/renk bitlerinden biri configChanges'te yok -> hiçbir ön-iniş eşitleyemez")
    seen = set()
    for row in activity_masks(adb):
        key = (row["display"], row["component"])
        if key in seen or row["display"] is None:
            continue
        seen.add(key)
        declared = row["configChanges"]
        missing = STRUCTURAL & ~declared
        verdict = "YAPISAL relaunch: " + "+".join(names(missing)) if missing else "kesintisiz (dokunma+renk karşılanıyor)"
        print(f"  ekran {row['display']:>4}  {row['component']:60.60}  configChanges=0x{declared:x}  -> {verdict}")


# ---------------------------------------------------------------- ROM taraması
def scan_rom(adb: Adb) -> None:
    print("== ROM taraması: Xiaomi relaunch kancalarının izleri ==")
    print(f"  cihaz: {adb.shell('getprop ro.product.model').strip()}  Android {adb.shell('getprop ro.build.version.release').strip()}  "
          f"HyperOS {adb.shell('getprop ro.mi.os.version.name').strip() or '-'}")
    with tempfile.TemporaryDirectory(prefix="odx-rom-") as tmp:
        for remote, markers in ROM_MARKERS.items():
            local = os.path.join(tmp, os.path.basename(remote))
            adb.run("pull", remote, local, timeout=180)
            if not os.path.exists(local):
                print(f"  {remote}: çekilemedi (bu ROM'da yok olabilir)")
                continue
            blob = b""
            with zipfile.ZipFile(local) as jar:
                for entry in jar.namelist():
                    if re.fullmatch(r"classes\d*\.dex", entry):
                        blob += jar.read(entry)
            found = [m for m in markers if m.encode() in blob]
            print(f"  {os.path.basename(remote)}: {len(found)}/{len(markers)} iz bulundu")
            for marker in markers:
                print(f"      {'var ' if marker in found else 'YOK '} {marker}")


# ---------------------------------------------------------------- deney (telefonu DEĞİŞTİRİR)
def experiment(adb: Adb, window: str, port: int) -> None:
    token = open(os.path.join(os.path.expanduser("~"), ".opendex", "api-token"), encoding="utf-8").read().strip()

    def post(path: str, body: dict) -> str:
        request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", json.dumps(body).encode(), {
            "Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        return urllib.request.urlopen(request, timeout=90).read().decode()

    for label, path, body in (("telefona aktar", "/api/windows/handoff", {"window_id": window, "prelanding": "off"}),
                              ("geri al", "/api/windows/reclaim", {"window_id": window})):
        adb.run("logcat", "-b", "events", "-c")
        post(path, body)
        time.sleep(4)
        events = adb.run("logcat", "-b", "events", "-d")
        masks = re.findall(r"wm_relaunch\w*: \[\d+,\d+,\d+,(\S+),([0-9a-f]+)\]", events)
        print(f"== {label} ==")
        if not masks:
            print("  relaunch YOK (uygulama kesintisiz geçti)")
        for component, mask in masks:
            value = int(mask, 16)
            print(f"  relaunch {component}  maske=0x{value:x}\n    adlar: {', '.join(names(value))}")
            print(f"    HyperOS'un her zaman karşıladığı: {', '.join(names(value & HYPEROS_ALWAYS_HANDLED)) or '-'}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--serial")
    parser.add_argument("--decode", metavar="MASK", help="wm_relaunch maskesini adlandır (onaltılık)")
    parser.add_argument("--scan-rom", action="store_true")
    parser.add_argument("--experiment", metavar="WINDOW_ID")
    parser.add_argument("--port", type=int, default=8710)
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    adb = Adb(args.adb, args.serial)
    if args.decode:
        value = int(args.decode, 16)
        print(f"0x{value:x}: {', '.join(names(value))}")
        print(f"  HyperOS her zaman karşılar : {', '.join(names(value & HYPEROS_ALWAYS_HANDLED)) or '-'}")
        print(f"  yapısal (eşitlenemez)      : {', '.join(names(value & STRUCTURAL)) or '-'}")
        print(f"  ön-inişle eşitlenebilir    : {', '.join(names(value & ~STRUCTURAL & ~HYPEROS_ALWAYS_HANDLED)) or '-'}")
        return 0
    if args.scan_rom:
        scan_rom(adb)
    if args.experiment:
        experiment(adb, args.experiment, args.port)
    if not (args.scan_rom or args.experiment):
        report_state(adb)
    return 0


if __name__ == "__main__":
    sys.exit(main())
