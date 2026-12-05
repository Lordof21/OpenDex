"""Version strings: "0.9.3", "v0.9.4", "0.9.5-beta.1". Anything that is not one of those is not a release (None)."""
from __future__ import annotations

import re
from dataclasses import dataclass

_VERSION = re.compile(
    r"^[vV]?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z][0-9A-Za-z.-]*))?(?:\+[0-9A-Za-z.-]+)?$"
)


@dataclass(frozen=True)
class Version:
    nums: tuple[int, int, int, int]
    pre: tuple[str, ...]          # () = a final release

    @property
    def text(self) -> str:
        nums = list(self.nums)
        while len(nums) > 3 and nums[-1] == 0:
            nums.pop()
        base = ".".join(str(n) for n in nums)
        return f"{base}-{'.'.join(self.pre)}" if self.pre else base

    def key(self) -> tuple:
        """Ordering: numbers first; a final release beats any pre-release of the same numbers; pre-release parts compare the
        semver way (numbers numerically, words alphabetically, numbers before words)."""
        pre = tuple((0, int(p), "") if p.isdigit() else (1, 0, p) for p in self.pre)
        return (self.nums, 1 if not self.pre else 0, pre)


def parse_version(text: str | None) -> Version | None:
    match = _VERSION.match((text or "").strip())
    if not match:
        return None
    nums = tuple(int(match.group(i) or 0) for i in range(1, 5))
    pre = tuple(match.group(5).split(".")) if match.group(5) else ()
    return Version(nums, pre)  # type: ignore[arg-type]


def is_newer(candidate: Version, current: Version) -> bool:
    return candidate.key() > current.key()
