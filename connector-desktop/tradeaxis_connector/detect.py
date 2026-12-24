"""Finds MT5 terminals on this PC without touching their files or settings.

* Running terminals: terminal64.exe processes and their executable paths (Windows process list; read-only).
* Installed terminals: every %APPDATA%\\MetaQuotes\\Terminal\\<id>\\origin.txt names the installation folder of that data folder.
* Terminals created by the guided setup (terminals.py): portable copies under %LOCALAPPDATA%\\TradeAxis Connector\\Terminals, which keep
  their data in their own folder and so have no origin.txt.

Only the executable path and the folder name are read. Configuration, account and credential files (config\\*.ini, *.dat, accounts) are
never opened. Which account a running terminal is signed in to is asked from the terminal itself (worker.probe), never read from disk.
"""

from __future__ import annotations

import ctypes
import os
import sys
from ctypes import wintypes
from dataclasses import dataclass
from pathlib import Path

EXE = "terminal64.exe"


@dataclass(frozen=True)
class Terminal:
    path: str  # full path of terminal64.exe
    name: str  # installation folder name, e.g. "ACG Markets MetaTrader 5"
    running: bool

    @property
    def key(self) -> str:
        return os.path.normcase(os.path.abspath(self.path))


def running_paths() -> list[str]:
    if sys.platform != "win32":
        return []
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [("dwSize", wintypes.DWORD), ("cntUsage", wintypes.DWORD), ("th32ProcessID", wintypes.DWORD),
                    ("th32DefaultHeapID", ctypes.c_size_t), ("th32ModuleID", wintypes.DWORD), ("cntThreads", wintypes.DWORD),
                    ("th32ParentProcessID", wintypes.DWORD), ("pcPriClassBase", ctypes.c_long), ("dwFlags", wintypes.DWORD),
                    ("szExeFile", ctypes.c_wchar * 260)]

    k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    snap = k32.CreateToolhelp32Snapshot(0x2, 0)  # TH32CS_SNAPPROCESS
    if snap in (0, wintypes.HANDLE(-1).value):
        return []
    paths: list[str] = []
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        ok = k32.Process32FirstW(snap, ctypes.byref(entry))
        while ok:
            if entry.szExeFile.lower() == EXE:
                handle = k32.OpenProcess(0x1000, False, entry.th32ProcessID)  # PROCESS_QUERY_LIMITED_INFORMATION
                if handle:
                    try:
                        size = wintypes.DWORD(1024)
                        buffer = ctypes.create_unicode_buffer(size.value)
                        if k32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
                            paths.append(buffer.value)
                    finally:
                        k32.CloseHandle(handle)
            ok = k32.Process32NextW(snap, ctypes.byref(entry))
    finally:
        k32.CloseHandle(snap)
    return paths


def installed_paths(appdata: str | None = None) -> list[str]:
    root = Path(appdata or os.environ.get("APPDATA", "")) / "MetaQuotes" / "Terminal"
    found: list[str] = []
    if not root.is_dir():
        return found
    for origin in root.glob("*/origin.txt"):
        try:
            raw = origin.read_bytes()
            text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8", "replace")
        except OSError:
            continue
        folder = text.strip().strip("\ufeff")
        exe = Path(folder) / EXE
        if folder and exe.is_file():
            found.append(str(exe))
    return found


def terminals(appdata: str | None = None, running: list[str] | None = None) -> list[Terminal]:
    live = {os.path.normcase(os.path.abspath(p)) for p in (running if running is not None else running_paths())}
    seen: dict[str, Terminal] = {}
    from .terminals import managed_paths

    for path in [*(running if running is not None else running_paths()), *installed_paths(appdata), *managed_paths()]:
        key = os.path.normcase(os.path.abspath(path))
        if key not in seen:
            seen[key] = Terminal(path=path, name=Path(path).parent.name, running=key in live)
    return sorted(seen.values(), key=lambda t: (not t.running, t.name.lower()))
