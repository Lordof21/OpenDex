"""Makes a thread ready for COM. comtypes does it for the thread that imports it first, whichever
that is, so everybody who needs COM says so."""
from __future__ import annotations

import sys


def enter() -> None:
    """Multithreaded: none of our threads has a window that would have to answer meanwhile."""
    sys.coinit_flags = 0   # type: ignore[attr-defined]  # what the first import does
    import comtypes

    comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
