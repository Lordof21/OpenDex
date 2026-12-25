"""UI Automation, as far as this process asks it: what a screen reader would hear. For Windows only.

The interfaces are written down as far as they are used. comtypes could make them from Windows' own
description, but only by writing a module of 8,000 lines on the user's PC.
"""
from __future__ import annotations

import ctypes
from ctypes import POINTER, c_int, wintypes
from typing import Any

from .com import enter

enter()

from comtypes import (   # noqa: E402  the line above is for this one
    COMMETHOD, GUID, HRESULT, STDMETHOD, COMError, CoCreateInstance, IUnknown,
)
from comtypes.automation import VARIANT   # noqa: E402

__all__ = ["COMError", "connect"]

PATIENCE_MS = 250


def _unused(first: int, last: int) -> list[object]:
    """Places in the table of functions that nobody here calls."""
    return [STDMETHOD(HRESULT, f"unused{place}") for place in range(first, last + 1)]


class _Element(IUnknown):  # type: ignore[misc]
    """IUIAutomationElement"""

    _iid_ = GUID("{D22108AA-8AC5-49A5-837B-37BBB3D7591E}")
    _methods_ = [
        *_unused(3, 9),
        COMMETHOD([], HRESULT, "GetCurrentPropertyValue",
                  (["in"], c_int, "property"), (["out", "retval"], POINTER(VARIANT), "value")),
    ]


class _Automation(IUnknown):  # type: ignore[misc]
    """IUIAutomation2"""

    _iid_ = GUID("{34723AFF-0C9D-49D0-9896-7AB52DF8CD8A}")
    _methods_ = [
        *_unused(3, 6),
        COMMETHOD([], HRESULT, "ElementFromPoint", (["in"], wintypes.POINT, "at"),
                  (["out", "retval"], POINTER(POINTER(_Element)), "element")),
        COMMETHOD([], HRESULT, "GetFocusedElement",
                  (["out", "retval"], POINTER(POINTER(_Element)), "element")),
        *_unused(9, 60),
        COMMETHOD([], HRESULT, "SetConnectionTimeout", (["in"], ctypes.c_ulong, "ms")),
        *_unused(62, 62),
        COMMETHOD([], HRESULT, "SetTransactionTimeout", (["in"], ctypes.c_ulong, "ms")),
    ]


def connect() -> Any:
    """For the calling thread, and for that one alone."""
    enter()
    automation = CoCreateInstance(GUID("{E22AD333-B25F-460C-83D0-0581107395C9}"), _Automation)
    # A program that hangs would hold the thread for 20 seconds.
    automation.SetConnectionTimeout(PATIENCE_MS)
    automation.SetTransactionTimeout(PATIENCE_MS)
    return automation
