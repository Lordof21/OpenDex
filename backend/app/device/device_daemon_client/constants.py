"""Constants and the logger shared by the parts of the daemon client."""
from __future__ import annotations

import logging
import re

from ...logging_config import BackoffLogLimiter
from ...schemas.identifiers import PACKAGE_RE

log = logging.getLogger("app.device.device_daemon_client")  # logging_config filters and traces by this exact name
_conn_log_limiter = BackoffLogLimiter(intervals=(2.0, 4.0, 8.0, 16.0), reset_timeout=60.0)
_shell_log_limiter = BackoffLogLimiter(intervals=(5.0, 30.0, 120.0), reset_timeout=600.0)

DEFAULT_DAEMON_PORT = 28100
# Device-side listener name (Unix domain socket, abstract namespace) — see
# OpenDexDaemon.java's class javadoc. Bridged from this host-side TCP port via
# `adb forward tcp:<port> localabstract:<name>` (Adb.forward() already treats
# a colon-less remote spec as localabstract:, same pattern as
# scrcpy_launcher.py).
_DAEMON_SOCKET_NAME = "opendex_daemon"
# Android package names — the shared API-boundary regex. Anything else must never reach the daemon's LINE protocol:
# a newline would start a second command (and the daemon also runs `shell`). _send_rpc_full is the last gate.
_PACKAGE_RE = PACKAGE_RE
_LINE_BREAK_RE = re.compile(r"[\r\n]")
_AUDIO_ROUTES = ("pc", "both", "phone")

# The daemon greets a client within moments of its answer to the challenge (it waits 5 s for that answer itself); a
# socket that says nothing for longer is a stopped or foreign process, not a daemon to wait for.
_HANDSHAKE_TIMEOUT_S = 8.0
# After start() a freshly spawned daemon needs a few seconds (jar check, JVM, handshake). Inside this window the loops that
# would otherwise poll the phone through adb (thermal, notifications, load) wait for it — see wait_ready.
STARTUP_WINDOW_S = 10.0
_RECONNECT_AFTER_LOSS_S = 0.25  # pause before replacing a daemon that was serving us and vanished
# The health check bind_device runs before anything polls the phone (Docker's healthcheck: retries × interval). A daemon
# that is already running answers the first try in milliseconds; a fresh spawn (JVM + handshake) within the first two.
HEALTH_CHECK_ATTEMPTS = 3
HEALTH_CHECK_INTERVAL_S = 3.0
# The rejection that ends the restarts: the first ones are answered by killing the daemon and starting it with our key
# (it was started with another — a replaced key file); if a daemon started with OUR key still rejects it, something
# other than a stale key is wrong and restarting forever would not fix it.
_MAX_AUTH_RESPAWNS = 3

# --- the daemon's `shell` command (ShellWire.java is the twin of these limits) ---
_SHELL_MAX_COMMAND_BYTES = 64 * 1024
_SHELL_MAX_OUTPUT_BYTES = 8 * 1024 * 1024
# The daemon enforces a command's deadline itself; its reply may still need the pipe-drain grace, the gzip and the link.
_SHELL_REPLY_GRACE_S = 3.0
# After a reply was lost (a daemon that is alive but not answering) shell commands go straight to adb for a while
# instead of each waiting out its own timeout first. Doubles per consecutive loss, up to the cap; one answer resets it.
_SHELL_SUSPEND_S = 5.0
_SHELL_SUSPEND_MAX_S = 60.0
# Media sessions that hold an app's video / music state in its process (density_reconciler never kills those).
_LIVE_MEDIA_STATES = ("PLAYING", "BUFFERING", "PAUSED")
# …and how long a session that turned STOPPED still counts: a task moved to another display stops its player for an
# instant while the activity re-attaches (YouTube: PLAYING → STOPPED within 0.7 s of its window opening).
_RECENT_MEDIA_S = 30.0
_JUST_PLAYED_S = 10.0       # a player paused this soon after playing may have been paused by a move, not by the user
# Telemetry reads: a poll that is not answered this fast is skipped (the caller falls back), never queued behind.
_PING_TIMEOUT_S = 2.0
_DEAD_AFTER_PINGS = 2             # this many unanswered in a row: the socket is given up
_PROC_PROBE_TIMEOUT_S = 4.0
# The device clock model (device_clock.py): a burst of pings when it knows nothing; a background burst when its newest
# sample is older than this, so the page's answers come from a fresh fix without waiting for the phone.
_CLOCK_BURST = 4
_CLOCK_BURST_GAP_S = 0.02
_CLOCK_REFRESH_AFTER_NS = 1_000_000_000


# One snapshot answers everyone who asks for it at the same time or this soon after (rpc._shared_read): the main window, the tray panel and
# a popped-out window each read the same thing when they open. Changes do not wait for it: the phone pushes them.
_SHARE_READ_S = 2.0

# Pushed snapshot events: type -> (cache attribute, EventBus event). The same attribute is refreshed by the
# matching *_get RPC (see _fetch_cached), so REST reads and pushed updates never disagree.
_CACHED_EVENTS: dict[str, tuple[str, str]] = {
    "volumes_update": ("last_volumes_state", "device_volumes_update"),
    "states_update": ("last_hardware_states", "device_states_update"),
    "battery_update": ("last_battery_state", "device_battery_update"),
    # Task snapshots (TaskStackListener push, or the daemon's poll without it) — also the tasks_list reply.
    "tasks_update": ("last_tasks_state", "device_tasks_update"),
}

# One-shot pushed events: daemon type -> EventBus event (payload forwarded without "type").
_PUSHED_EVENTS: dict[str, str] = {
    "task_removed": "device_task_removed",
    "display_added": "device_display_added",
    "display_removed": "device_display_removed",
    "packages_changed": "device_packages_changed",   # {packages: [...]}: an app was installed, removed or updated on the phone
}
# Pushed events handed to in-process subscribers ONLY (subscribe()), never to the EventBus: the EventBus also fans out
# to every frontend, and these carry raw phone data (notification texts) that their owners turn into their own events.
# notification_* → NotificationSupervisor; thermal_update → ThermalMonitor; clip_changed → ClipboardSync.
_SUBSCRIBER_EVENTS = frozenset({"notification_posted", "notification_removed", "notifications_update", "thermal_update", "clip_changed"})

_BT_ADDRESS_RE = re.compile(r"[0-9A-F]{2}(:[0-9A-F]{2}){5}")
_BT_VERBS = ("connect", "disconnect", "forget")
# Line-protocol argument shapes of the v1.2 reads (whitespace would split an argument, a line break start a command).
_MARKER_RE = re.compile(r"[A-Za-z0-9_.:-]{1,128}")
_EVENT_TAG_RE = re.compile(r"[a-z0-9_]{1,64}")
_B64_ARG_RE = re.compile(r"[A-Za-z0-9+/=]{1,4096}")
_B64_LONG_RE = re.compile(r"[A-Za-z0-9+/=]{1,65536}")   # what the phone app's door takes: a long answer to a message is longer than any argument above
_COMPANION_METHOD_RE = re.compile(r"[a-z]{1,16}")
_DUMP_ARG_RE = re.compile(r"[A-Za-z0-9_.-]{1,64}")
_DUMP_SERVICES = ("battery", "SurfaceFlinger", "window")  # mirrors BinderDump.ALLOWED on the device
