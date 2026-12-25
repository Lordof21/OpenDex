"""The graphics cards and the screens on them, in the order FFmpeg counts them."""
from __future__ import annotations

import ctypes
from ctypes import HRESULT, POINTER, c_void_p, wintypes
from typing import Any

import comtypes
from comtypes import COMMETHOD, GUID, IUnknown

from .chain import Card, Output

SOFTWARE = 2            # DXGI_ADAPTER_FLAG_SOFTWARE
UPRIGHT = (0, 1)        # DXGI_MODE_ROTATION: unspecified, identity


class _OutputDesc(ctypes.Structure):
    _fields_ = [
        ("DeviceName", wintypes.WCHAR * 32), ("DesktopCoordinates", wintypes.RECT),
        ("AttachedToDesktop", wintypes.BOOL), ("Rotation", ctypes.c_uint),
        ("Monitor", c_void_p),
    ]


class _AdapterDesc(ctypes.Structure):
    _fields_ = [
        ("Description", wintypes.WCHAR * 128), ("VendorId", wintypes.UINT),
        ("DeviceId", wintypes.UINT), ("SubSysId", wintypes.UINT), ("Revision", wintypes.UINT),
        ("DedicatedVideoMemory", ctypes.c_size_t), ("DedicatedSystemMemory", ctypes.c_size_t),
        ("SharedSystemMemory", ctypes.c_size_t), ("AdapterLuid", ctypes.c_byte * 8),
        ("Flags", wintypes.UINT),
    ]


def _unused(*names: str) -> list[Any]:
    """Places in the interface's table that only have to be there."""
    return [COMMETHOD([], HRESULT, name) for name in names]


class _Object(IUnknown):  # type: ignore[misc]
    _iid_ = GUID("{aec22fb8-76f3-4639-9be0-28eb43a67a2e}")
    _methods_ = _unused("SetPrivateData", "SetPrivateDataInterface", "GetPrivateData", "GetParent")


class _Output(_Object):
    _iid_ = GUID("{ae02eedb-c735-4690-8d52-5a8dc20213aa}")
    _methods_ = [COMMETHOD([], HRESULT, "GetDesc", (["in"], POINTER(_OutputDesc), "desc"))]


class _Adapter(_Object):
    _iid_ = GUID("{29038f61-3839-4626-91fd-086879011a05}")    # IDXGIAdapter1
    _methods_ = [
        COMMETHOD([], HRESULT, "EnumOutputs", (["in"], wintypes.UINT, "index"),
                  (["in"], POINTER(POINTER(_Output)), "output")),
        *_unused("GetDesc", "CheckInterfaceSupport"),
        COMMETHOD([], HRESULT, "GetDesc1", (["in"], POINTER(_AdapterDesc), "desc")),
    ]


class _Factory(_Object):
    _iid_ = GUID("{770aae78-f26f-4dba-a829-253c83d1b387}")    # IDXGIFactory1
    _methods_ = [
        *_unused("EnumAdapters", "MakeWindowAssociation", "GetWindowAssociation",
                 "CreateSwapChain", "CreateSoftwareAdapter"),
        COMMETHOD([], HRESULT, "EnumAdapters1", (["in"], wintypes.UINT, "index"),
                  (["in"], POINTER(POINTER(_Adapter)), "adapter")),
    ]


def cards() -> list[Card]:
    """Without the one that Windows draws with when there is none: it cannot encode."""
    create = ctypes.WinDLL("dxgi").CreateDXGIFactory1
    create.argtypes = (POINTER(GUID), POINTER(POINTER(_Factory)))
    create.restype = HRESULT
    factory: Any = POINTER(_Factory)()
    create(ctypes.byref(_Factory._iid_), ctypes.byref(factory))
    found: list[Card] = []
    for index, adapter in enumerate(_each(factory.EnumAdapters1, _Adapter)):
        desc = _AdapterDesc()
        adapter.GetDesc1(ctypes.byref(desc))
        if not desc.Flags & SOFTWARE:
            found.append(Card(index, desc.VendorId, _outputs(adapter)))
    return found


def _outputs(adapter: Any) -> list[Output]:
    found: list[Output] = []
    for index, output in enumerate(_each(adapter.EnumOutputs, _Output)):
        desc = _OutputDesc()
        output.GetDesc(ctypes.byref(desc))
        if desc.AttachedToDesktop:
            at = desc.DesktopCoordinates
            found.append(Output(index, desc.Monitor or 0, (at.left, at.top, at.right, at.bottom),
                                desc.Rotation not in UPRIGHT))
    return found


def _each(ask: Any, kind: type[Any]) -> list[Any]:
    """Asks for one after another, until there is none."""
    found: list[Any] = []
    while True:
        one = POINTER(kind)()
        try:
            ask(len(found), ctypes.byref(one))
        except comtypes.COMError:
            return found
        found.append(one)
