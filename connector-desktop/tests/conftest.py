import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@pytest.fixture(autouse=True)
def isolated_home(tmp_path, monkeypatch):
    """Every test gets its own connector data folder; nothing touches the real %LOCALAPPDATA%."""
    monkeypatch.setenv("TRADEAXIS_CONNECTOR_HOME", str(tmp_path / "home"))
    return tmp_path / "home"
