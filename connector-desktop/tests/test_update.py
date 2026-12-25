"""P2J-R1-FIX: closing for an update, checkpoints that survive a busy file, and one version number everywhere."""

from __future__ import annotations

import os
import re
import sys
import threading
from pathlib import Path

import pytest

from tradeaxis_connector import __version__, app, store

ROOT = Path(__file__).resolve().parents[1]


def test_one_version_number():
    text = (ROOT / "build" / "version.txt").read_text()
    assert re.findall(r"'(?:File|Product)Version', '([\d.]+)'", text) == [__version__, __version__]
    numbers = ", ".join([*__version__.split("."), "0"])
    assert text.count(f"({numbers})") == 2


def test_installer_and_app_agree_on_the_quit_request():
    script = (ROOT / "build" / "installer.iss").read_text(encoding="utf-8-sig")
    assert f"QuitEvent = '{app.QUIT_EVENT}'" in script
    # Restart Manager cannot close a tray app with windowless workers, and the user's data folder is never deleted wholesale.
    assert "CloseApplications=no" in script
    assert "UninstallLogMode=overwrite" in script
    assert not re.search(r'Type: filesandordirs; Name: "\{localappdata\}', script)
    assert "terminal64" not in script


@pytest.mark.skipif(sys.platform != "win32", reason="Windows events")
def test_quit_request_reaches_the_app(monkeypatch):
    import ctypes
    monkeypatch.setattr(app, "QUIT_EVENT", f"Local\\TradeAxisConnector.Test.{os.getpid()}")
    asked = threading.Event()
    app.on_quit_request(asked.set)
    kernel = ctypes.WinDLL("kernel32")
    kernel.OpenEventW.restype = ctypes.c_void_p
    kernel.SetEvent.argtypes = [ctypes.c_void_p]
    handle = kernel.OpenEventW(2, False, app.QUIT_EVENT)
    assert handle and not asked.is_set()
    kernel.SetEvent(handle)
    assert asked.wait(5)


def test_checkpoint_is_saved_when_the_file_is_busy_for_a_moment(monkeypatch, isolated_home):
    real, calls = os.replace, []

    def busy(src, dst):
        calls.append(dst)
        if len(calls) < 4:
            raise PermissionError(5, "Access is denied")
        real(src, dst)
    monkeypatch.setattr(store.os, "replace", busy)
    path = store.home() / "accounts" / "x.json"
    store.write_json(path, {"seq": 7})
    assert store.read_json(path) == {"seq": 7} and len(calls) == 4


def test_checkpoint_error_is_reported_when_it_never_ends(monkeypatch, isolated_home):
    def busy(_src, _dst):
        raise PermissionError(5, "Access is denied")
    monkeypatch.setattr(store.os, "replace", busy)
    monkeypatch.setattr(store.time, "sleep", lambda _s: None)
    with pytest.raises(PermissionError):
        store.write_json(store.home() / "accounts" / "x.json", {"seq": 7})
