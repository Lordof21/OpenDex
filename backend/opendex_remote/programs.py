"""Which program a process is, as the user would name it."""
from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes
from pathlib import PureWindowsPath
from typing import Any, NamedTuple

import psutil

OPENDEX, OPENDEX_EXE = "opendex", "opendex.exe"
# They draw and play for whoever started them.
_ENGINES = frozenset(("msedgewebview2.exe", "webkitwebprocess"))
LONGEST = 60

_QUERY = 0x1000                             # PROCESS_QUERY_LIMITED_INFORMATION


class Program(NamedTuple):
    path: str
    package: str                            # the family name of an app from the Store, else empty
    name: str
    is_opendex: bool

    @property
    def key(self) -> str:
        """The same for every process of the program."""
        return self.package or self.path.lower()


def look(pid: int) -> Program | None:
    """None when it is gone, or keeps even its name from us."""
    try:
        process = psutil.Process(pid)
        path = process.exe()
        file = PureWindowsPath(path).name.lower()
        ours = (OPENDEX, OPENDEX_EXE)
        is_opendex = file in ours or (
            file in _ENGINES
            and any(parent.name().lower() in ours for parent in process.parents())
        )
    except psutil.Error:
        return None
    if not path:
        return None
    if sys.platform != "win32":
        return Program(path, "", PureWindowsPath(path).stem.capitalize()[:LONGEST], is_opendex)
    return Program(path, _package(pid), name_of(path), is_opendex)


def name_of(path: str) -> str:
    """What its maker calls it, else the name of the file."""
    return (_description(path) or PureWindowsPath(path).stem.capitalize())[:LONGEST]


def _package(pid: int) -> str:
    kernel32: Any = ctypes.WinDLL("kernel32")
    kernel32.OpenProcess.restype = wintypes.HANDLE
    process = wintypes.HANDLE(kernel32.OpenProcess(_QUERY, False, pid))
    if not process:
        return ""
    try:
        size, name = wintypes.UINT(256), ctypes.create_unicode_buffer(256)
        failed = kernel32.GetPackageFamilyName(process, ctypes.byref(size), name)
        return "" if failed else name.value
    finally:
        kernel32.CloseHandle(process)


def _description(path: str) -> str:
    """The field `FileDescription` of an .exe, in the first language that it has."""
    version: Any = ctypes.WinDLL("version")
    size = version.GetFileVersionInfoSizeW(path, None)
    about = ctypes.create_string_buffer(size or 1)
    if not size or not version.GetFileVersionInfoW(path, 0, size, about):
        return ""
    found, length = ctypes.c_void_p(), wintypes.UINT()

    def ask(what: str) -> int:
        if not version.VerQueryValueW(about, what, ctypes.byref(found), ctypes.byref(length)):
            return 0
        return length.value and (found.value or 0)

    languages = ask("\\VarFileInfo\\Translation")
    if not languages:
        return ""
    language, page = (ctypes.c_uint16 * 2).from_address(languages)
    words = ask(f"\\StringFileInfo\\{language:04x}{page:04x}\\FileDescription")
    return ctypes.wstring_at(words, length.value).rstrip("\0").strip() if words else ""
