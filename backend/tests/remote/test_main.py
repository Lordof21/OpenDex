"""What OpenDeX learns from the end of the control process (frontend/src-tauri/src/remote.rs)."""
from opendex_remote import __main__ as program


def test_a_crash_has_a_number_of_its_own(monkeypatch):
    monkeypatch.setattr(program, "main", lambda: 0)
    assert program.run() == 0

    def fails():
        raise RuntimeError("anything")

    monkeypatch.setattr(program, "main", fails)
    assert program.run() == program.CRASHED and program.CRASHED not in (0, 1), "1 is what the installer leaves"
