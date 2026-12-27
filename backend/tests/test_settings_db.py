"""Schema compatibility: a leftover settings.db with a foreign schema must be
backed up and rebuilt, never queried into 'no such column' errors (field bug)."""
import sqlite3

import pytest

from app.fs import store
from app.schemas import KnownDevice, ProjectSettings
from app.storage import settings_db


async def test_init_migrates_incompatible_legacy_db(tmp_path):
    db_path = tmp_path / "settings.db"
    # Legacy file from an earlier experiment: same table name, different columns.
    conn = sqlite3.connect(db_path)
    conn.execute("CREATE TABLE project_settings (key TEXT PRIMARY KEY, value TEXT)")
    conn.execute("INSERT INTO project_settings VALUES ('theme', 'dark')")
    conn.commit()
    conn.close()

    await settings_db.init(db_path)

    # Old file preserved as a backup, not destroyed.
    backups = list(tmp_path.glob("settings.db.bak-*"))
    assert len(backups) == 1

    # New schema fully functional end-to-end.
    settings = await settings_db.get_project_settings()
    assert settings == ProjectSettings()
    await settings_db.save_project_settings(
        ProjectSettings(dynamic_resolution_enabled=True)
    )
    assert (await settings_db.get_project_settings()).dynamic_resolution_enabled is True


async def test_init_keeps_compatible_db_and_its_data(tmp_path):
    db_path = tmp_path / "settings.db"
    await settings_db.init(db_path)
    await settings_db.save_project_settings(ProjectSettings(max_fps=30))

    await settings_db.init(db_path)  # re-init (app restart)

    assert list(tmp_path.glob("*.bak-*")) == []  # no false-positive migration
    assert (await settings_db.get_project_settings()).max_fps == 30


async def test_known_devices_crud(tmp_path):
    await settings_db.init(tmp_path / "settings.db")

    assert await settings_db.get_known_devices() == []
    assert await settings_db.get_known_device("abc123") is None

    older = KnownDevice(android_id="abc123", model="Pixel 8", last_seen_at=100.0, last_transport="usb")
    newer = KnownDevice(android_id="def456", model="Galaxy S24", last_seen_at=200.0, last_transport="wireless", last_known_ip="192.168.1.50")
    await settings_db.upsert_known_device(older)
    await settings_db.upsert_known_device(newer)

    devices = await settings_db.get_known_devices()
    assert [d.android_id for d in devices] == ["def456", "abc123"]  # most recently seen first

    fetched = await settings_db.get_known_device("abc123")
    assert fetched == older

    # Upsert overwrites the existing row for the same android_id.
    updated = older.model_copy(update={"last_seen_at": 300.0, "wireless_debugging_paired": True})
    await settings_db.upsert_known_device(updated)
    devices = await settings_db.get_known_devices()
    assert [d.android_id for d in devices] == ["abc123", "def456"]
    assert (await settings_db.get_known_device("abc123")).wireless_debugging_paired is True

    await settings_db.delete_known_device("abc123")
    assert await settings_db.get_known_device("abc123") is None
    assert [d.android_id for d in await settings_db.get_known_devices()] == ["def456"]


def test_audio_output_mode_speaks_the_route_words_and_reads_the_old_names():
    """Ses çıkışı ayarı rotalarla aynı sözlükte (pc = DeX, both = İkisi); eski kayıtlardaki "laptop"/"dual" okunurken çevrilir."""
    assert ProjectSettings().audio_output_mode == "pc"
    assert settings_db.load_project_settings('{"audio_output_mode": "laptop"}').audio_output_mode == "pc"
    assert settings_db.load_project_settings('{"audio_output_mode": "dual"}').audio_output_mode == "both"
    assert settings_db.load_project_settings('{"audio_output_mode": "phone"}').audio_output_mode == "phone"
    assert ProjectSettings(audio_output_mode="both").model_dump()["audio_output_mode"] == "both"      # saved in the new words
    # an unknown value still falls back to the default instead of failing every request that reads settings
    assert settings_db.load_project_settings('{"audio_output_mode": "speaker"}').audio_output_mode == "pc"


def test_the_default_route_of_an_app_follows_the_output_setting():
    from app.schemas.audio import default_route_for

    assert [default_route_for(m) for m in ("pc", "both", "phone")] == ["pc", "both", "phone"]
    assert default_route_for("both", enable_audio=False) == "phone"          # audio off: nothing to route
    assert default_route_for("whatever") == "pc"


def test_the_default_resolution_asks_for_the_real_resolution_and_fits_the_video_exactly():
    """A fresh install: "gerçek çözünürlük iste" is on, and the global resolution mode is dynamic fix (exact video fit)."""
    defaults = ProjectSettings()
    assert defaults.dynamic_resolution_enabled is True
    assert defaults.resolution_mode == "dynamic_fix"


def test_a_saved_opus_choice_is_read_as_raw():
    """The option was offered once and never worked; a database that holds it must still load."""
    from app.schemas import ProjectSettings
    assert ProjectSettings.model_validate({"audio_codec": "opus"}).audio_codec == "raw"


async def test_companion_answers_are_per_phone(tmp_path):
    await settings_db.init(tmp_path / "settings.db")
    assert await settings_db.get_companion_answers("abc123") == {}
    await settings_db.set_companion_answers("abc123", {"never": True})
    await settings_db.set_companion_answers("abc123", {"card_no": True, "later_until": 5.0})
    await settings_db.set_companion_answers("def456", {"later_version": 7})
    assert await settings_db.get_companion_answers("abc123") == {"card_no": True, "later_until": 5.0}
    await settings_db.delete_companion_answers("abc123")
    assert await settings_db.get_companion_answers("abc123") == {}
    assert await settings_db.get_companion_answers("def456") == {"later_version": 7}


# ---------------------------------------------------------------- a table that gets another shape


def _version_of(path):
    conn = sqlite3.connect(path)
    try:
        return conn.execute("PRAGMA user_version").fetchone()[0]
    finally:
        conn.close()


@pytest.fixture
def next_version(monkeypatch):
    """A later OpenDeX: favourites have a colour as well, and that takes two steps."""
    def installed():
        monkeypatch.setattr(settings_db, "_SCHEMA", settings_db._SCHEMA.replace("    position INTEGER NOT NULL\n", "    position INTEGER NOT NULL,\n    color TEXT NOT NULL DEFAULT ''\n"))
        monkeypatch.setitem(settings_db._EXPECTED_COLUMNS, "fs_favorites", settings_db._EXPECTED_COLUMNS["fs_favorites"] | {"color"})
        monkeypatch.setattr(settings_db, "_MIGRATIONS", [
            (2, ["ALTER TABLE fs_favorites ADD COLUMN color TEXT NOT NULL DEFAULT ''"]), (3, ["UPDATE fs_favorites SET color = 'blue'"]),
        ])

    return installed


async def _old_file(path):
    await settings_db.init(path)
    await settings_db.save_project_settings(ProjectSettings(max_fps=30))
    await store.FsStore().add_favorite("pc", None, "C:/Resimler", "Resimler")
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA user_version = 0")          # as every file from before 0.9.7
    conn.commit()
    conn.close()


async def test_an_old_file_is_brought_up_to_date_and_nothing_is_lost(tmp_path, next_version):
    path = tmp_path / "settings.db"
    await _old_file(path)
    next_version()
    await settings_db.init(path)
    assert (await settings_db.get_project_settings()).max_fps == 30
    assert [f["name"] for f in await store.FsStore().favorites()] == ["Resimler"]
    conn = sqlite3.connect(path)
    assert conn.execute("SELECT color FROM fs_favorites").fetchall() == [("blue",)]
    conn.close()
    assert _version_of(path) == 3
    copies = list(tmp_path.glob("settings.db.v1-*"))
    assert len(copies) == 1 and _version_of(copies[0]) == 0
    await settings_db.init(path)                     # the next start has nothing to do
    assert len(list(tmp_path.glob("settings.db.*"))) == 1


async def test_a_step_that_fails_changes_nothing_and_the_file_is_kept(tmp_path, next_version, monkeypatch):
    path = tmp_path / "settings.db"
    await _old_file(path)
    next_version()
    monkeypatch.setattr(settings_db, "_MIGRATIONS", [(2, ["ALTER TABLE fs_favorites ADD COLUMN color TEXT", "THIS IS NO SQL"])])
    await settings_db.init(path)
    kept = list(tmp_path.glob("settings.db.bak-*"))
    assert len(kept) == 1
    conn = sqlite3.connect(kept[0])
    assert conn.execute("SELECT name FROM fs_favorites").fetchall() == [("Resimler",)]
    assert "color" not in {row[1] for row in conn.execute("PRAGMA table_info(fs_favorites)")}
    conn.close()


async def test_a_file_of_a_newer_opendex_keeps_its_number(tmp_path):
    path = tmp_path / "settings.db"
    await _old_file(path)
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA user_version = 9")
    conn.commit()
    conn.close()
    await settings_db.init(path)
    assert _version_of(path) == 9 and (await settings_db.get_project_settings()).max_fps == 30


async def test_a_new_file_has_todays_version(tmp_path):
    await settings_db.init(tmp_path / "settings.db")
    assert _version_of(tmp_path / "settings.db") == settings_db._version()


async def test_two_changes_at_the_same_moment_are_both_kept(tmp_path):
    import asyncio

    await settings_db.init(tmp_path / "settings.db")
    changes = [("clipboard_mode", "auto"), ("device_load_monitor", False), ("max_fps", 30), ("adb_tcpip_on_exit", "keep")]
    await asyncio.gather(*(
        settings_db.update_project_settings(lambda now, k=key, v=value: now.model_copy(update={k: v})) for key, value in changes))
    now = await settings_db.get_project_settings()
    assert [getattr(now, key) for key, _ in changes] == [value for _, value in changes]
