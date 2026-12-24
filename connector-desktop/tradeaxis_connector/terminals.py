"""Guided setup of another, isolated MT5 terminal (one terminal stays signed in to one account; a second account needs a second terminal).

What it does, and only this:

1. Copies the PROGRAM files of an MT5 installation the owner picks (an allow-list: the terminal, MetaEditor, the tester, the icon and the
   sounds) into a new folder of its own under %LOCALAPPDATA%\\TradeAxis Connector\\Terminals\\<name>. Configuration, profiles, bases and every
   data folder are never copied, so no saved login, server list, chart or setting of the existing terminal reaches the new one. Nothing in
   the existing installation or its data folder is written.
2. Starts the copy in MT5's portable mode (/portable): all of its data (logins, history, logs) stays in its own folder, separate from every
   other terminal. Shortcuts that keep /portable are created, so reopening it later opens the same isolated terminal.
3. The owner signs in to the other account in the new MT5 window (File > Login to Trade Account). The connector never asks for, reads or
   stores a trading password; it only waits for the terminal to report which account it is signed in to, then offers to connect it.

No administrator rights are needed and the copy can be removed by deleting its folder and shortcuts.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from .detect import EXE

# Program files only. Anything else (Config, Profiles, Bases, MQL5, logs, *.dat, *.ini) is never copied.
PROGRAM_FILES = ("terminal64.exe", "MetaEditor64.exe", "metatester64.exe", "Terminal.ico")
PROGRAM_FOLDERS = ("Sounds",)
REQUIRED = ("terminal64.exe",)
MARKER = "tradeaxis-terminal.json"
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,39}$")
RESERVED = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(1, 10)), *(f"lpt{i}" for i in range(1, 10))}
SPARE_BYTES = 200 * 2**20  # room for the new terminal's own history and logs


class SetupError(ValueError):
    """A reason the setup cannot go on, written for the owner."""


def root() -> Path:
    from .store import home

    return home() / "Terminals"


def check_name(name: str) -> str:
    clean = " ".join(name.split())
    if not NAME.match(clean) or clean.rstrip(". ") != clean or clean.split(".")[0].lower() in RESERVED:
        raise SetupError("Use 1 to 40 letters, digits, spaces, dots, dashes, underscores or brackets, starting with a letter or digit.")
    return clean


def program_files(source_exe: str) -> list[tuple[Path, Path]]:
    """(source, relative target) of every file to copy from the installation of `source_exe`."""
    folder = Path(source_exe).parent
    if Path(source_exe).name.lower() != EXE or not folder.is_dir():
        raise SetupError("Pick an MT5 terminal (terminal64.exe).")
    out: list[tuple[Path, Path]] = []
    for name in PROGRAM_FILES:
        found = next((p for p in folder.iterdir() if p.is_file() and p.name.lower() == name.lower()), None)
        if found is None and name in REQUIRED:
            raise SetupError(f"{name} is missing from {folder}. Pick another MT5 installation.")
        if found is not None:
            out.append((found, Path(found.name)))
    for name in PROGRAM_FOLDERS:
        sub = folder / name
        if sub.is_dir() and not sub.is_symlink():
            for path in sorted(sub.rglob("*")):
                if path.is_file() and not path.is_symlink():
                    out.append((path, path.relative_to(folder)))
    return out


def target_of(name: str) -> Path:
    return root() / check_name(name)


def is_managed(exe: str) -> bool:
    try:
        Path(exe).resolve().relative_to(root().resolve())
    except ValueError:
        return False
    return (Path(exe).parent / MARKER).is_file()


def managed_paths() -> list[str]:
    base = root()
    if not base.is_dir():
        return []
    return [str(p / EXE) for p in sorted(base.iterdir()) if (p / EXE).is_file() and (p / MARKER).is_file()]


def create(source_exe: str, name: str, progress: Callable[[int, int], None] = lambda done, total: None) -> str:
    """Creates the isolated terminal and returns its terminal64.exe. Never overwrites: an existing folder is refused."""
    target = target_of(name)
    files = program_files(source_exe)
    if target.exists():
        raise SetupError(f"{target} already exists. Choose another name.")
    need = sum(src.stat().st_size for src, _ in files) + SPARE_BYTES
    target.parent.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(target.parent).free < need:
        raise SetupError(f"Not enough free disk space: about {need // 2**20} MB is needed.")
    partial = target.with_name(target.name + ".partial")
    if partial.exists():
        shutil.rmtree(partial)
    total = sum(src.stat().st_size for src, _ in files)
    done = 0
    try:
        for src, rel in files:
            dest = partial / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
            done += src.stat().st_size
            progress(done, total)
        (partial / MARKER).write_text(json.dumps({
            "createdBy": "TradeAxis Connector", "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "copiedFrom": str(Path(source_exe).parent), "files": [str(rel) for _, rel in files], "portable": True,
        }, indent=1), encoding="utf-8")
        partial.rename(target)
    except BaseException:
        shutil.rmtree(partial, ignore_errors=True)
        raise
    return str(target / EXE)


def launch(exe: str, popen: Callable[..., object] = subprocess.Popen) -> None:
    """Starts a managed terminal in portable mode. Only managed terminals are started; a terminal the owner installed is never started."""
    if not is_managed(exe):
        raise SetupError("Only a terminal created here is started by TradeAxis Connector. Open your other terminals yourself.")
    popen([exe, "/portable"], cwd=str(Path(exe).parent), close_fds=True)


def shortcut_targets(name: str) -> list[Path]:
    places = [os.environ.get("APPDATA", ""), os.path.join("Microsoft", "Windows", "Start Menu", "Programs")]
    start = Path(places[0]) / places[1] if places[0] else None
    desktop = Path(os.environ.get("USERPROFILE", "")) / "Desktop" if os.environ.get("USERPROFILE") else None
    label = f"MetaTrader 5 - {check_name(name)} (TradeAxis).lnk"
    return [p / label for p in (start, desktop) if p is not None and p.is_dir()]


def create_shortcuts(exe: str, name: str, run: Callable[..., object] = subprocess.run) -> list[str]:
    """Start-menu and desktop shortcuts that open the terminal with /portable. Built with Windows' own shell object, no extra package."""
    if sys.platform != "win32" or not is_managed(exe):
        return []
    made: list[str] = []
    for link in shortcut_targets(name):
        if link.exists():
            continue
        script = ("$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:TA_LINK); $s.TargetPath = $env:TA_EXE; $s.Arguments = '/portable'; "
                  "$s.WorkingDirectory = $env:TA_DIR; $s.Description = 'Isolated MT5 terminal created by TradeAxis Connector'; $s.Save()")
        env = {**os.environ, "TA_LINK": str(link), "TA_EXE": exe, "TA_DIR": str(Path(exe).parent)}
        result = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], env=env, capture_output=True, timeout=30,
                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if getattr(result, "returncode", 1) == 0 and link.exists():
            made.append(str(link))
    return made
