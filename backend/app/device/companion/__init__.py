"""OpenDeX's own, optional app on the phone: is it there, does it fit, install or update it, pair it, remove it.

Nothing about the phone is remembered between two looks: another PC may have replaced the app meanwhile. Nothing is ever
installed without a press, here or on the phone, and never an older version over a newer one.

One class, `Companion`, split by subject: `rules` (constants and decisions), `line` (the encrypted line), `install` (the job),
`requests` (what is asked of the app) and `manager` (the state and what the interface is told).
"""
from .rules import APK_ON_PHONE, NotNow, Package, allowed, decide, obstacle, refusal
from .manager import Companion

__all__ = ["APK_ON_PHONE", "Companion", "NotNow", "Package", "allowed", "decide", "obstacle", "refusal"]
