"""How this copy of OpenDeX was put on the computer — only to word the "Sürüm" line in the Güncellemeler app."""
from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class InstallInfo:
    kind: str          # "msi" (installed under Program Files) | "portable" (an unzipped folder) | "dmg" | "appimage" | "deb" | "rpm" | "dev" (run from the source tree)
    location: str      # the app's folder ("" for dev)


def detect(*, packaged: bool, executable: str | None = None, program_files: list[str] | None = None,
           platform: str = sys.platform) -> InstallInfo:
    if not packaged:
        return InstallInfo("dev", "")
    folder = Path(executable or sys.executable).resolve().parent
    if platform == "darwin":
        return InstallInfo("dmg", str(next((p for p in folder.parents if p.suffix == ".app"), folder)))
    if platform.startswith("linux"):
        image = os.environ.get("APPIMAGE")
        if image:
            return InstallInfo("appimage", image)
        return InstallInfo("rpm" if Path("/etc/redhat-release").exists() or Path("/etc/SuSE-release").exists() else "deb", str(folder))
    roots = program_files if program_files is not None else [
        v for v in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramW6432")) if v
    ]
    for root in roots:
        try:
            folder.relative_to(Path(root).resolve())
            return InstallInfo("msi", str(folder))
        except ValueError:
            continue
    return InstallInfo("portable", str(folder))
