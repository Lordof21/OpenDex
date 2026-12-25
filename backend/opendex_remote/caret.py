"""Asks through UI Automation whether what has the keyboard focus takes text. For Windows only, and
only for the one thread that loads it (desk.py).

The two interfaces are written down as far as they are used. comtypes could make them from Windows'
own description, but only by writing a module of 8,000 lines on the user's PC.
"""
from __future__ import annotations

import ctypes
import sys
from ctypes import POINTER, c_int

sys.coinit_flags = 0   # type: ignore[attr-defined]  # multithreaded, as a client of it should be

from comtypes import (   # noqa: E402  the line above is for this one
    COMMETHOD, GUID, HRESULT, STDMETHOD, COMError, CoCreateInstance, IUnknown,
)
from comtypes.automation import VARIANT   # noqa: E402

from .desk import Caret   # noqa: E402

PATIENCE_MS = 250
_CONTROL_TYPE, _IS_PASSWORD, _OLD_STATE = 30_003, 30_019, 30_096
_EDIT, _DOCUMENT = 50_004, 50_030
_READ_ONLY = 0x40                                      # STATE_SYSTEM_READONLY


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
        *_unused(3, 7),
        COMMETHOD([], HRESULT, "GetFocusedElement",
                  (["out", "retval"], POINTER(POINTER(_Element)), "element")),
        *_unused(9, 60),
        COMMETHOD([], HRESULT, "SetConnectionTimeout", (["in"], ctypes.c_ulong, "ms")),
        *_unused(62, 62),
        COMMETHOD([], HRESULT, "SetTransactionTimeout", (["in"], ctypes.c_ulong, "ms")),
    ]


_automation = CoCreateInstance(GUID("{E22AD333-B25F-460C-83D0-0581107395C9}"), _Automation)
# A program that hangs would hold the thread for 20 seconds.
_automation.SetConnectionTimeout(PATIENCE_MS)
_automation.SetTransactionTimeout(PATIENCE_MS)


def look() -> Caret | None:
    try:
        element = _automation.GetFocusedElement()
        if not element:
            return Caret(False, False)
        kind = element.GetCurrentPropertyValue(_CONTROL_TYPE)
        # The web page itself is a document as well, and so is a text in Word. Only the page says
        # that it cannot be written on, and it says so in the older language.
        writable = not (element.GetCurrentPropertyValue(_OLD_STATE) or 0) & _READ_ONLY
        editable = kind in (_EDIT, _DOCUMENT) and writable
        password = editable and bool(element.GetCurrentPropertyValue(_IS_PASSWORD))
        return Caret(editable, password)
    except COMError:   # gone in the meantime, or a program that does not answer
        return None
