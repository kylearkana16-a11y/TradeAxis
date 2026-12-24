"""Guided setup of another isolated MT5 terminal (tradeaxis_connector/terminals.py). Synthetic installations only; nothing touches a real MT5."""

import json
from pathlib import Path

import pytest

from tradeaxis_connector import terminals
from tradeaxis_connector.detect import terminals as detect_terminals
from tradeaxis_connector.terminals import SetupError


def installation(base: Path) -> Path:
    """A fake MT5 installation with program files AND the folders that must never be copied."""
    base.mkdir(parents=True)
    for name in ("terminal64.exe", "MetaEditor64.exe", "metatester64.exe", "Terminal.ico", "uninstall.exe"):
        (base / name).write_bytes(b"MZ" + name.encode())
    (base / "Sounds").mkdir()
    (base / "Sounds" / "ok.wav").write_bytes(b"RIFF")
    for secret in ("Config/accounts.dat", "Config/common.ini", "Config/servers.dat", "Profiles/Charts/Default/chart01.chr", "Bases/srv/history.hcc",
                   "MQL5/Experts/a.ex5", "logs/20261224.log"):
        (base / secret).parent.mkdir(parents=True, exist_ok=True)
        (base / secret).write_text("must not be copied")
    return base / "terminal64.exe"


def test_only_program_files_are_copied_into_a_portable_folder_of_its_own(tmp_path, isolated_home):
    source = installation(tmp_path / "Program Files" / "MetaTrader 5")
    before = {p: p.read_bytes() for p in source.parent.rglob("*") if p.is_file()}
    progress = []
    exe = terminals.create(str(source), "Account 2", lambda done, total: progress.append((done, total)))
    folder = Path(exe).parent
    assert folder == isolated_home / "Terminals" / "Account 2"
    copied = sorted(str(p.relative_to(folder)).replace("\\", "/") for p in folder.rglob("*") if p.is_file())
    assert copied == sorted(["MetaEditor64.exe", "Sounds/ok.wav", "Terminal.ico", "metatester64.exe", terminals.MARKER, "terminal64.exe"])
    assert progress[-1][0] == progress[-1][1]
    assert json.loads((folder / terminals.MARKER).read_text())["portable"] is True
    # The source installation is unchanged.
    assert {p: p.read_bytes() for p in source.parent.rglob("*") if p.is_file()} == before
    assert terminals.is_managed(exe) and not terminals.is_managed(str(source))


def test_an_existing_folder_is_never_overwritten(tmp_path, isolated_home):
    source = installation(tmp_path / "MT5")
    terminals.create(str(source), "Account 2")
    with pytest.raises(SetupError, match="already exists"):
        terminals.create(str(source), "Account 2")


def test_names_and_sources_are_checked(tmp_path):
    for bad in ("", "..", "a/b", "C:\\x", "con", "LPT1.txt", "x" * 41, "name."):
        with pytest.raises(SetupError):
            terminals.check_name(bad)
    assert terminals.check_name("  FTMO   100K ") == "FTMO 100K"
    empty = tmp_path / "empty"
    empty.mkdir()
    (empty / "terminal64.exe").write_bytes(b"MZ")
    with pytest.raises(SetupError, match="Pick an MT5 terminal"):
        terminals.program_files(str(empty / "other.exe"))


def test_a_failed_copy_leaves_nothing_behind(tmp_path, isolated_home, monkeypatch):
    source = installation(tmp_path / "MT5")
    calls = {"n": 0}
    real = terminals.shutil.copy2

    def flaky(src, dest):
        calls["n"] += 1
        if calls["n"] == 3:
            raise OSError("disk full")
        return real(src, dest)
    monkeypatch.setattr(terminals.shutil, "copy2", flaky)
    with pytest.raises(OSError):
        terminals.create(str(source), "Account 3")
    assert not (isolated_home / "Terminals" / "Account 3").exists()
    assert not (isolated_home / "Terminals" / "Account 3.partial").exists()


def test_only_managed_terminals_are_started_and_always_portable(tmp_path, isolated_home):
    source = installation(tmp_path / "MT5")
    exe = terminals.create(str(source), "Account 2")
    started = []
    terminals.launch(exe, popen=lambda args, **kw: started.append((args, kw["cwd"])))
    assert started == [([exe, "/portable"], str(Path(exe).parent))]
    with pytest.raises(SetupError):
        terminals.launch(str(source), popen=lambda *a, **k: pytest.fail("an owner-installed terminal was started"))


def test_detection_lists_managed_terminals_that_are_not_running(tmp_path, isolated_home):
    source = installation(tmp_path / "MT5")
    exe = terminals.create(str(source), "Account 2")
    found = detect_terminals(appdata=str(tmp_path / "no-appdata"), running=[])
    assert [(t.path, t.name, t.running) for t in found] == [(exe, "Account 2", False)]
    found = detect_terminals(appdata=str(tmp_path / "no-appdata"), running=[exe])
    assert [(t.name, t.running) for t in found] == [("Account 2", True)]
