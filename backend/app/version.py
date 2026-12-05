"""The one place the backend's version number is written.

`create_app()` reads it for the FastAPI metadata (`/api/health`, openapi.json) and the update checker (app/updates/) compares it with
GitHub's newest release. Releases still bump the other files by hand (pyproject.toml, package.json, Cargo.toml, tauri.conf.json), but
tests/test_version_sync.py fails when any of them disagrees with this one — a stale number would make the updater offer the version
the user is already running (or hide a real one)."""

APP_VERSION = "0.9.3"
