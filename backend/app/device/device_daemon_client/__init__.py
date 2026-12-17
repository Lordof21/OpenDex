"""Client for the on-device OpenDeX Daemon (opendex-tools.jar). One class, `DeviceDaemonClient`, split by subject:

  client.py      the class and its state
  connection.py  spawn, socket, handshake, reconnect, health check
  rpc.py         correlated request/response
  events.py      pushed events, media cache, subscribers
  shell.py       device shell commands, file-system RPC
  tasks.py       tasks, displays, windowing
  audio.py       media controls, volumes, per-app audio, device clock
  device.py      toggles, battery, notifications, thermal, Bluetooth, Wi-Fi
  wire.py        encoding / decoding helpers
  constants.py   limits, timeouts, the logger
"""
import asyncio

from .client import DeviceDaemonClient
from .constants import (
    DEFAULT_DAEMON_PORT,
    HEALTH_CHECK_ATTEMPTS,
    HEALTH_CHECK_INTERVAL_S,
    STARTUP_WINDOW_S,
    _CLOCK_BURST,
    _HANDSHAKE_TIMEOUT_S,
    _MAX_AUTH_RESPAWNS,
    _SHELL_MAX_OUTPUT_BYTES,
)
from .wire import UnverifiedDaemonError, _decode_shell_output, shell_request

__all__ = [
    "DEFAULT_DAEMON_PORT", "DeviceDaemonClient", "HEALTH_CHECK_ATTEMPTS", "HEALTH_CHECK_INTERVAL_S", "STARTUP_WINDOW_S",
    "UnverifiedDaemonError", "_CLOCK_BURST", "_HANDSHAKE_TIMEOUT_S", "_MAX_AUTH_RESPAWNS", "_SHELL_MAX_OUTPUT_BYTES", "_decode_shell_output", "asyncio",
    "shell_request",
]
