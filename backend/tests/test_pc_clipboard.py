"""The Windows clipboard code against a REAL clipboard that is not the user's: the test runs in a process on its own window
station, which has its own clipboard."""
from __future__ import annotations

import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

SCRIPT = textwrap.dedent("""
    import ctypes, io, sys
    from ctypes import wintypes
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.CreateWindowStationW.restype = wintypes.HANDLE
    user32.SetProcessWindowStation.argtypes = [wintypes.HANDLE]
    user32.CreateDesktopW.restype = wintypes.HANDLE
    user32.SetThreadDesktop.argtypes = [wintypes.HANDLE]
    station = user32.CreateWindowStationW(None, 0, 0x37F, None)
    if not station or not user32.SetProcessWindowStation(station):
        print("NOSTATION"); sys.exit(0)
    desktop = user32.CreateDesktopW("d", None, None, 0, 0x1FF, None)
    if not desktop or not user32.SetThreadDesktop(desktop):
        print("NOSTATION"); sys.exit(0)

    from PIL import Image
    from app.clipboard import pc

    before = pc.sequence()
    pc.write_text("Merhaba ğüşİ\\nikinci satır")
    got = pc.read()
    assert (got.kind, got.data.decode(), got.private) == ("text", "Merhaba ğüşİ\\r\\nikinci satır", False), got
    assert pc.sequence() != before

    picture = io.BytesIO()
    Image.new("RGB", (3, 2), (10, 20, 30)).save(picture, "PNG")
    pc.write_image(picture.getvalue())
    got = pc.read()
    assert got.kind == "image", got
    assert Image.open(io.BytesIO(got.data)).convert("RGB").getpixel((2, 1)) == (10, 20, 30)

    # What a password manager does to keep its content from monitors.
    api, kernel = pc._api()
    with pc._Open(api, owner=True):
        api.EmptyClipboard()
        pc._put(api, kernel, pc.CF_UNICODETEXT, "secret\\0".encode("utf-16-le"))
        pc._put(api, kernel, api.RegisterClipboardFormatW("ExcludeClipboardContentFromMonitorProcessing"), b"\\1")
    assert pc.read().private
    print("OK")
""")


@pytest.mark.skipif(sys.platform != "win32", reason="the Windows clipboard")
def test_text_pictures_and_private_content_round_trip():
    done = subprocess.run(
        [sys.executable, "-c", SCRIPT], cwd=Path(__file__).resolve().parents[1],
        capture_output=True, text=True, timeout=60, encoding="utf-8", errors="replace", env=None)
    if "NOSTATION" in done.stdout:
        pytest.skip("this session may not create a window station")
    assert done.returncode == 0 and "OK" in done.stdout, done.stderr
