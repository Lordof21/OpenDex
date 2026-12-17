"""Path and name helpers of the transfer engine."""
from __future__ import annotations


from ..names import phone_safe_name, windows_safe_name
from ..providers.base import FsProvider


def target_name(name: str, provider: FsProvider) -> str:
    """The name a file gets at `provider`: the destination's rules applied — a name is converted, never refused."""
    if provider.windows:
        return windows_safe_name(name)
    if provider.name == "phone":
        return phone_safe_name(name)
    return name


# ------------------------------------------------------------------------------------------------ helpers


def _parent_of(path: str) -> str:
    stripped = path.rstrip("/\\")
    cut = max(stripped.rfind("/"), stripped.rfind("\\"))
    return stripped[:cut] if cut > 0 else (stripped[: cut + 1] or "/")


def _same(a: str, b: str, provider: FsProvider) -> bool:
    fold = (lambda s: s.rstrip("/\\").casefold()) if provider.casefold else (lambda s: s.rstrip("/\\"))
    return fold(a) == fold(b)


def _inside(path: str, folder: str, provider: FsProvider) -> bool:
    """Is `path` the folder itself or somewhere under it? Compared the way the provider compares names."""
    fold = (lambda s: s.rstrip("/\\").casefold()) if provider.casefold else (lambda s: s.rstrip("/\\"))
    a, b = fold(path), fold(folder)
    return a == b or (a.startswith(b) and a[len(b):][:1] in ("/", "\\"))


def _human(size: int) -> str:
    value = float(size)
    for unit in ("B", "KB", "MB", "GB"):
        if value < 1024:
            return f"{value:.0f} {unit}" if unit == "B" else f"{value:.1f} {unit}"
        value /= 1024
    return f"{value:.1f} TB"
