"""Accessibility: the only way to move, raise or close a window of another program, and to hear what
has the keyboard focus. Every question has a time limit, because the other program answers it."""
from __future__ import annotations

from typing import Any

from ..protocol import Rect

PATIENCE_S = 0.25
NEAR = 2                                         # points between the two ways to tell a place

_POINT, _SIZE = 1, 2                             # kAXValueCGPointType, kAXValueCGSizeType


def get(element: Any, name: str) -> Any:
    """None when it has no such thing, or does not say."""
    from ApplicationServices import AXUIElementCopyAttributeValue

    failed, value = AXUIElementCopyAttributeValue(element, name, None)
    return None if failed else value


def put(element: Any, name: str, value: Any) -> bool:
    from ApplicationServices import AXUIElementSetAttributeValue

    return not AXUIElementSetAttributeValue(element, name, value)


def do(element: Any, name: str) -> bool:
    from ApplicationServices import AXUIElementPerformAction

    return not AXUIElementPerformAction(element, name)


def focused() -> Any:
    from ApplicationServices import AXUIElementCreateSystemWide, AXUIElementSetMessagingTimeout

    system = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(system, PATIENCE_S)
    return get(system, "AXFocusedUIElement")


def window(pid: int, rect: Rect) -> Any:
    """The window server and the program have no common name for a window: its place tells."""
    from ApplicationServices import AXUIElementCreateApplication, AXUIElementSetMessagingTimeout

    program = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(program, PATIENCE_S)
    for one in get(program, "AXWindows") or ():
        there = place(one)
        if there and all(abs(a - b) <= NEAR for a, b in zip(there, rect, strict=True)):
            return one
    return None


def place(element: Any) -> Rect | None:
    from ApplicationServices import AXValueGetValue

    at, size = get(element, "AXPosition"), get(element, "AXSize")
    if at is None or size is None:
        return None
    (has_at, point), (has_size, extent) = (
        AXValueGetValue(at, _POINT, None), AXValueGetValue(size, _SIZE, None))
    if not has_at or not has_size:
        return None
    left, top = round(point.x), round(point.y)
    return left, top, left + round(extent.width), top + round(extent.height)


def move(element: Any, to: Rect) -> None:
    """The size twice: a window that would reach out of the screen is made smaller at first."""
    from ApplicationServices import AXValueCreate
    from Quartz import CGPointMake, CGSizeMake

    size = AXValueCreate(_SIZE, CGSizeMake(to[2] - to[0], to[3] - to[1]))
    put(element, "AXSize", size)
    put(element, "AXPosition", AXValueCreate(_POINT, CGPointMake(to[0], to[1])))
    put(element, "AXSize", size)
