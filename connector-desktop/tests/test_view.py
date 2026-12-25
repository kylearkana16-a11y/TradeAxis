"""P2J-R2: what the window says about an account, and the connection code field. No window is opened."""

import ast
from pathlib import Path

import pytest

from tradeaxis_connector.store import Settings
from tradeaxis_connector.view import DARK, LIGHT, clean_code, grouped, summary, view

NOW = 1_766_000_000.0


def row(status, **over):
    return {"status": status, "lastSuccess": NOW - 5, "paused": False, "awaiting": False, "detail": "x", **over}


@pytest.mark.parametrize("status,over,words,action,can,live", [
    ("ready", {"awaiting": True}, "Ready to sync", "Sync This Account", True, False),
    ("not_open", {"awaiting": True}, "Waiting for MT5", "Sync This Account", False, False),
    ("other_account", {}, "Waiting for MT5", "Sync Now", False, False),
    ("connected", {}, "Connected", "Sync Now", True, True),
    ("connected", {"lastSuccess": NOW - 600}, "Stale", "Sync Now", True, False),
    ("offline", {}, "Offline", "Sync Now", False, False),
    ("connected", {"paused": True}, "Paused", "Sync Now", False, False),
    ("failed", {}, "Sync failed", "Sync Now", True, False),
    ("revoked", {"paused": True}, "Not authorized", "Enter a new code", True, False),
])
def test_only_an_account_mt5_reports_now_is_live(status, over, words, action, can, live):
    v = view(row(status, **over), NOW)
    assert (v.words, v.action, v.can_act, v.live) == (words, action, can, live)


def test_the_code_field_takes_what_a_person_types():
    assert clean_code(" abcd-efgh jklm99 ") == "ABCDEFGHJKLM" and grouped("ABCDEFGHJKLM") == "ABCD-EFGH-JKLM" and grouped("ABCDE") == "ABCD-E"


def test_summary_counts_live_accounts_only():
    rows = [row("connected"), row("offline"), row("ready", awaiting=True)]
    assert summary(rows, NOW) == "1 of 3 accounts connected · 1 ready to sync" and summary([], NOW) == "Not connected yet"


def test_the_colors_are_the_dashboards():
    css = (Path(__file__).resolve().parents[2] / "src/app/v16.css").read_text(encoding="utf-8")
    light, dark = css.split("[data-theme=dark]")[0], css.split("[data-theme=dark]")[1].split("}")[0]
    for palette, text in ((LIGHT, light), (DARK, dark)):
        for name in ("canvas", "surface", "subtle", "text", "muted", "line", "positive", "negative", "warn", "primary"):
            value = palette[name]
            short = "#" + value[1:4] if value[1:4] * 2 == value[1:] else value
            assert f"--{name}: {value};" in text or f"--{name}: {short};" in text, name


def test_screenshots_have_no_settings_in_the_connector():
    source = (Path(__file__).resolve().parents[1] / "tradeaxis_connector/app.py").read_text(encoding="utf-8")
    settings = next(ast.get_source_segment(source, n) for n in ast.parse(source).body if isinstance(n, ast.ClassDef) and n.name == "SettingsDialog")
    assert "Automatic screenshots are set in TradeAxis only" in settings and "screenshots=" not in settings
    assert Settings(screenshots=True, theme="x").bounded().screenshots is False
