"""The shell learns that a phone's app is here, and is not told so again after every glance at another app."""
from __future__ import annotations

import asyncio
import ctypes
import sys
import uuid

import pytest
from remote_fakes import Pc

from opendex_remote import arrival
from opendex_remote.arrival import Arrivals, windows_signs


async def test_a_phone_that_looks_at_another_app_has_not_left(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(arrival, "AWAY_S", 0.05)
    said: list[tuple[str, bool]] = []
    arrivals = Arrivals(lambda android_id, is_here: said.append((android_id, is_here)))
    arrivals.look([("a", False), ("", True)])                    # one by QR code whose ANDROID_ID nobody knows yet
    arrivals.look([("a", True)])
    arrivals.look([("a", False)])
    arrivals.look([("a", True)])
    await asyncio.sleep(0.1)
    assert said == [("a", False), ("a", True)]
    arrivals.look([("a", False)])
    await asyncio.sleep(0.1)
    arrivals.look([("a", True)])
    assert said[2:] == [("a", False), ("a", True)]
    arrivals.look([])                                            # unpaired
    assert said[-1] == ("a", False)
    arrivals.stop()


async def test_a_connected_phone_is_shown(pc: Pc) -> None:
    said: list[tuple[str, bool]] = []
    pc.remote.arrivals = Arrivals(lambda android_id, is_here: said.append((android_id, is_here)))
    paired = await pc.pair("1" * 16)
    await pc.remote.recognize(paired, "a1")
    end = pc.phone(paired)
    assert [is_here for _, is_here in said] == [False]
    await end.connect()
    assert [is_here for _, is_here in said] == [False, True]


@pytest.mark.skipif(sys.platform != "win32", reason="named events of Windows")
def test_windows_says_it_to_whoever_waits() -> None:
    android_id = uuid.uuid4().hex
    show = windows_signs()
    show(android_id, True)
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.OpenEventW.restype = ctypes.c_void_p
    kernel32.WaitForSingleObject.argtypes = (ctypes.c_void_p, ctypes.c_uint32)
    synchronize = 0x100000
    here, away = (ctypes.c_void_p(kernel32.OpenEventW(synchronize, 0, f"Local\\OpenDeX.{kind}.{android_id}"))
                  for kind in ("here", "away"))

    def are_set() -> tuple[bool, bool]:
        return kernel32.WaitForSingleObject(here, 0) == 0, kernel32.WaitForSingleObject(away, 0) == 0

    assert are_set() == (True, False)
    show(android_id, False)
    assert are_set() == (False, True)
