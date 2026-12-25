"""The remote control process: the only part of OpenDeX that talks to the phone app.

It runs beside the backend, in the user's session, and goes on when the backend is closed. From
`app` it may import only `app.version`, `app.config` (paths) and `app.storage.private_file`.
"""
from app.version import APP_VERSION

__version__ = APP_VERSION
