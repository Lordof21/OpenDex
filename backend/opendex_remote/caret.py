"""Whether what has the keyboard focus takes text. For Windows only, and only for the one thread
that loads it (desk.py)."""
from __future__ import annotations

from .automation import COMError, connect
from .desk import Caret

_CONTROL_TYPE, _IS_PASSWORD, _OLD_STATE = 30_003, 30_019, 30_096
_EDIT, _DOCUMENT = 50_004, 50_030
_READ_ONLY = 0x40                                      # STATE_SYSTEM_READONLY

_automation = connect()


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
