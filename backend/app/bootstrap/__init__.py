"""The composition root of the backend, split by concern. `app.main` is the entry point.

  context.py        AppContext: services and their wiring
  session.py        bind / unbind / bootstrap loop / phone daemon
  transport.py      USB <-> Wi-Fi switch, the 5555 port
  factory.py        create_app + lifespan
  process_guard.py  freeing the port from a stale OpenDeX backend
"""
