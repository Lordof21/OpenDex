"""Whether what has the keyboard focus takes text. For Windows only, and only for the one thread
that loads it (desk.py)."""
from __future__ import annotations

from typing import Any

from .automation import COMError, connect
from .desk import Caret, went_into
from .protocol import Rect

_BOX, _CONTROL_TYPE, _IS_PASSWORD, _OLD_STATE = 30_001, 30_003, 30_019, 30_096
_EDIT, _DOCUMENT = 50_004, 50_030
_READ_ONLY = 0x40                                      # STATE_SYSTEM_READONLY

_automation = connect()


def look(at: tuple[int, int] | None = None) -> Caret | None:
    try:
        element = _automation.GetFocusedElement()
        if not element:
            return Caret(False, False)
        kind = element.GetCurrentPropertyValue(_CONTROL_TYPE)
        # The web page itself is a document as well, and so is a text in Word. Only the page says
        # that it cannot be written on, and it says so in the older language.
        writable = not (element.GetCurrentPropertyValue(_OLD_STATE) or 0) & _READ_ONLY
        editable = kind in (_EDIT, _DOCUMENT) and writable and went_into(at, _box(element))
        password = editable and bool(element.GetCurrentPropertyValue(_IS_PASSWORD))
        return Caret(editable, password)
    except COMError:   # gone in the meantime, or a program that does not answer
        return None


def _box(element: Any) -> Rect | None:
    """Its place on the desktop. It says left, top, width and height."""
    said = element.GetCurrentPropertyValue(_BOX)
    if not said or len(said) != 4:
        return None
    left, top, width, height = (int(number) for number in said)
    return left, top, left + width, top + height
