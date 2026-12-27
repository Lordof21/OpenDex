"""What the packed remote control process needs and no import tells the packer.

The list of sounds was once empty on every phone: Windows' media interface reads a table beside each of its modules, those
tables were not packed, and nothing noticed before a phone asked.
"""
from __future__ import annotations

import ast
import subprocess
from pathlib import Path

import build_remote
import pytest

PACKAGE = Path(build_remote.__file__).parent / "opendex_remote"


def _winrt_modules(tree: ast.AST) -> set[str]:
    names = {alias.name for node in ast.walk(tree) if isinstance(node, ast.Import) for alias in node.names}
    names |= {node.module for node in ast.walk(tree) if isinstance(node, ast.ImportFrom) and node.module}
    return {name for name in names if name.startswith("winrt.")}


def _load_function() -> ast.AST:
    media = ast.parse((PACKAGE / "media.py").read_text(encoding="utf-8"))
    return next(node for node in media.body if isinstance(node, ast.FunctionDef) and node.name == "load")


def test_the_check_of_a_build_loads_every_part_of_windows_that_is_used() -> None:
    used = set().union(*(
        _winrt_modules(ast.parse(file.read_text(encoding="utf-8"))) for file in PACKAGE.rglob("*.py")))
    assert used and used == _winrt_modules(_load_function()), "media.load() is what `--parts` checks"


def test_the_check_of_a_build_loads_every_part_of_windows_that_is_installed() -> None:
    lines = (PACKAGE / "requirements.txt").read_text(encoding="utf-8").splitlines()
    installed = {line.partition("==")[0].lower().replace("-", ".") for line in lines if line.startswith("winrt-")}
    assert installed - {"winrt.runtime"} == _winrt_modules(_load_function())


def test_the_tables_are_packed_beside_their_modules(tmp_path: Path) -> None:
    libraries = tmp_path / "venv" / "Lib" / "site-packages"
    table = Path("winrt", "windows", "media", "control", "_table.pywinrt")
    (libraries / table).parent.mkdir(parents=True)
    (libraries / table).write_bytes(b"table")
    build_remote.add_winrt(tmp_path / "packed", tmp_path / "venv" / "Scripts" / "python.exe")
    assert (tmp_path / "packed" / table).read_bytes() == b"table"


def test_a_build_without_the_tables_fails(tmp_path: Path) -> None:
    with pytest.raises(build_remote.BuildError, match="no table"):
        build_remote.add_winrt(tmp_path / "packed", tmp_path / "Scripts" / "python.exe")


@pytest.mark.parametrize("broken", ["--version", "--parts", "--chain"])
def test_a_program_that_lacks_a_part_is_not_shipped(broken: str, monkeypatch: pytest.MonkeyPatch) -> None:
    def run(command: list[str], **_: object) -> subprocess.CompletedProcess[bytes]:
        return subprocess.CompletedProcess(command, int(command[1] == broken))

    monkeypatch.setattr(build_remote.subprocess, "run", run)
    with pytest.raises(build_remote.BuildError, match=broken):
        build_remote.check(Path("opendex-remote.exe"))
