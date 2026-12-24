"""Collaborators from outside this package that talk to the phone or the browser and that tests replace.

The mixins call them as ``deps.<name>(...)``, so there is exactly one place to patch whichever file the caller lives in.
"""
# ruff: noqa: F401
from ..cdp_refresh import (
    capture_browser_scroll_state,
    refresh_browser_layout_inplace,
    start_browser_auto_attach_watcher,
    start_window_watcher,
)
from ..task_movement import move_task_to_display
from ..task_windowing import land_fullscreen, land_opened, phone_freeform_box, read_task_windowing
from ..web_inspector import inspect_app_runtime
