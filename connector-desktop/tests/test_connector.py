"""TradeAxis Connector tests (P2J-R list letters in brackets). Synthetic MT5 data only; no terminal, no network."""

from __future__ import annotations

import ast
import hashlib
import json
import sys
from pathlib import Path

import pytest

from fake_mt5 import Deal, FakeMT5, HistoryOrder, Order, Position, Recorder, account
from tradeaxis_connector import payload
from tradeaxis_connector.api import Answer
from tradeaxis_connector.detect import installed_paths, terminals
from tradeaxis_connector.readonly import BLOCKED, ReadOnlyMT5, ReportingOnly
from tradeaxis_connector.store import AccountState, Settings, account_key, load_accounts, mask, protect, unprotect, valid_server
from tradeaxis_connector.supervisor import Authorization, Detected
from tradeaxis_connector.detect import Terminal
from tradeaxis_connector.worker import TerminalWorker

PKG = Path(__file__).resolve().parents[1] / "tradeaxis_connector"
T0 = 1_766_000_000  # an MT5 server time (seconds)


def authorize(login="50001", server="Synthetic-Demo", path="C:/MT5/terminal64.exe", currency="USD") -> AccountState:
    state = AccountState(login=login, server=server, currency=currency, terminal_path=path, label=f"Synthetic {login}", environment="demo",
                         token=protect("tax1_" + "a" * 43))
    state.save()
    return state


def worker(fake: FakeMT5, recorder: Recorder, keys: list[str], clock=None, settings=None) -> TerminalWorker:
    statuses: list[dict] = []
    w = TerminalWorker("C:/MT5/terminal64.exe", keys, settings or Settings(), mt5=ReadOnlyMT5(fake), client=recorder, report=statuses.append,
                       clock=clock or (lambda: float(T0)))
    w.is_running = lambda: True
    w.statuses = statuses
    return w


def deal(ticket, t, kind=0, entry=0, position=900, order=None, profit=0.0, symbol="EURUSD", volume=1.0, price=1.1, reason=0):
    return Deal(ticket=ticket, order=order or ticket + 1000, position_id=position, time=t, type=kind, entry=entry, reason=reason, symbol=symbol,
                volume=volume, price=price, profit=profit, commission=-3.5, swap=0.0, fee=0.0)


# ---------- payload: exactly as the EA ----------

def test_formatting_matches_the_expert_advisor():
    assert payload.num(1.10000, 5) == "1.1" and payload.num(0.10000000, 8) == "0.1" and payload.num(-0.0, 2) == "0"
    assert payload.money(12.5) == "12.50" and payload.money(-0.0) == "0.00" and payload.money(-3.456) == "-3.46"
    assert payload.level(0, 5) is None and payload.level(1.2345, 5) == "1.2345"
    assert payload.wall(0) == "1970.01.01 00:00:00"
    ident = payload.identity(account(trade_mode=2, margin_mode=0))
    assert ident == {"login": "50001", "server": "Synthetic-Demo", "company": "Synthetic Broker Ltd", "currency": "USD", "tradeMode": "real", "marginMode": "netting"}
    assert payload.account_state(account())["marginLevel"] is None  # no margin used: MT5's level is meaningless


def test_orders_and_deals_map_every_mt5_code():
    market = Order(1, "EURUSD", 0, 1, 1.0, 1.1, 0, 0, 0, T0, 0)  # a market order in execution is not a pending order
    assert payload.order(market, 5) is None
    limit = payload.order(Order(2, "EURUSD", 2, 1, 0.5, 1.05, 0, 1.04, 1.2, T0, 0), 5)
    assert limit["type"] == "buy_limit" and limit["state"] == "placed" and limit["sl"] == "1.04" and limit["expiration"] is None
    balance = payload.deal(deal(5, T0, kind=2, entry=0, position=0, order=0, profit=50000, symbol=""), 5)
    assert balance["type"] == "balance" and balance["entry"] is None and balance["symbol"] is None and balance["position"] is None
    assert payload.deal(deal(6, T0, kind=1, entry=1, reason=5), 5)["reason"] == "tp"
    assert payload.deal(deal(7, T0, reason=10), 5)["reason"] == "corporate_action"


# ---------- [AC] no trading execution paths ----------

def test_trading_functions_of_the_package_are_disabled():
    fake = FakeMT5()
    mt5 = ReadOnlyMT5(fake)
    for name in ("order_send", "order_check", "login", "symbol_select", "Buy"):
        with pytest.raises(ReportingOnly):
            getattr(mt5, name)
        if hasattr(fake, name):
            with pytest.raises(ReportingOnly):
                getattr(fake, name)()  # even the package object itself refuses now
    with pytest.raises(ReportingOnly):
        mt5.initialize(login=1, password="x", server="s")
    assert mt5.attach("C:/MT5/terminal64.exe") and fake.calls == ["initialize:0:['path', 'timeout']"]  # path and timeout only: no credentials


def test_connector_source_never_calls_a_trading_or_switching_function():
    for file in PKG.glob("*.py"):
        tree = ast.parse(file.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call) or file.name == "readonly.py":
                continue
            name = node.func.attr if isinstance(node.func, ast.Attribute) else node.func.id if isinstance(node.func, ast.Name) else None
            if name in BLOCKED:
                pytest.fail(f"{file.name}:{node.lineno} calls {name}")
            if name == "getattr" and any(isinstance(a, ast.Constant) and a.value in BLOCKED for a in node.args):
                pytest.fail(f"{file.name}:{node.lineno} looks up a blocked function")
            if name == "attach":
                assert not node.keywords or all(k.arg in ("timeout_ms",) for k in node.keywords)
        text = file.read_text(encoding="utf-8")
        assert "password=" not in text.replace('password="x"', "")  # [AB] the connector never passes a password anywhere


# ---------- [S][R][Q] backfill, incremental, restart ----------

def test_backfill_then_incremental_with_durable_sequence(isolated_home):
    fake = FakeMT5()
    fake.deals = [deal(1, T0 - 86_400, kind=2, entry=0, position=0, order=0, profit=50000, symbol=""),
                  deal(2, T0 - 3600, entry=0, position=900, order=7), deal(3, T0 - 600, kind=1, entry=1, position=900, profit=150, reason=5)]
    fake.history_orders = [HistoryOrder(7, 1.095, 1.115)]
    rec = Recorder()
    key = authorize().key
    w = worker(fake, rec, [key])
    w.step()
    first = rec.messages[-1]
    assert first["history"]["complete"] and [d["ticket"] for d in first["deals"]] == ["1", "2", "3"]
    entry = first["deals"][1]
    assert entry["sl"] == "1.095" and entry["tp"] == "1.115"  # the opening order's levels, at entry
    assert entry["riskMoney"] == "500.00" and entry["rewardMoney"] == "1500.00"  # same currency: MT5's own calculation
    assert first["deals"][2]["sl"] is None  # exit deals carry no planned levels
    state = load_accounts()[0]
    assert state.backfill_done and state.seq == first["seq"] == 1 and state.cursor >= T0 - 600

    fake.deals.append(deal(4, T0 + 10, entry=0, position=901))
    w.clock = lambda: float(T0 + 20)
    w.step()
    # incremental: from the cursor minus one hour, so the late deal 4 and its neighbours (repeats are ignored by the server)
    assert [d["ticket"] for d in rec.messages[-1]["deals"]] == ["2", "3", "4"] and rec.messages[-1]["seq"] == 2
    cursor = load_accounts()[0].cursor

    # restart: a new worker reads the saved state, never reuses a sequence number, and resends the last 7 days (server ignores repeats)
    rec2 = Recorder()
    w2 = worker(fake, rec2, [key], clock=lambda: float(T0 + 30))
    w2.step()
    assert rec2.messages[0]["seq"] == 3 and rec2.messages[0]["history"]["from"] == payload.wall(cursor - 7 * 86_400)
    assert [d["ticket"] for d in rec2.messages[0]["deals"]] == ["1", "2", "3", "4"]


def test_risk_is_unknown_when_conversion_rate_could_differ():
    fake = FakeMT5()
    fake.deals = [deal(2, T0 - 86_400, entry=0, position=900, order=7, symbol="EURGBP")]
    fake.history_orders = [HistoryOrder(7, 0.85, 0)]
    rec = Recorder()
    w = worker(fake, rec, [authorize().key])
    w.step()
    d = rec.messages[-1]["deals"][0]
    assert d["sl"] == "0.85" and d["riskMoney"] is None and d["tp"] is None and d["rewardMoney"] is None  # [V] N/A, never reconstructed


# ---------- [O][H] account switching ----------

def test_account_switch_in_the_terminal_sends_nothing():
    fake = FakeMT5()
    rec = Recorder()
    w = worker(fake, rec, [authorize().key])
    fake.acct = account(login=77777)
    w.step()
    assert rec.messages == [] and w.statuses[-1]["status"] == "other_account"


def test_switch_during_a_read_discards_what_was_read():
    fake = FakeMT5()
    fake.positions = [Position(11, 11, "EURUSD", 0, 1.0, 1.1, T0, 1.101, 0, 0, 10.0, 0.0)]
    fake.switch_after_read = account(login=77777)  # signed in to another account between reading and sending
    rec = Recorder()
    w = worker(fake, rec, [authorize().key])
    w.step()
    assert rec.messages == []


# ---------- [L][M][N] concurrent accounts, independent failure ----------

def test_terminals_are_independent():
    a, b = FakeMT5(account(login=1001)), FakeMT5(account(login=2002, server="Other-Live", currency="EUR"))
    for fake in (a, b):
        fake.positions = [Position(11, 11, "EURUSD", 0, 1.0, 1.1, T0, 1.101, 0, 0, 10.0, 0.0)]
    ra, rb = Recorder(), Recorder()
    wa = worker(a, ra, [authorize("1001").key])
    wb = worker(b, rb, [authorize("2002", "Other-Live", "D:/MT5b/terminal64.exe", "EUR").key])
    wa.step(), wb.step()
    a.fail_account = True  # terminal A freezes
    wa.clock = wb.clock = lambda: float(T0 + 70)
    wa.step(), wb.step()
    assert wa.statuses[-1]["status"] == "retrying"
    assert len(rb.messages) == 2 and rb.messages[-1]["identity"]["login"] == "2002" and rb.messages[-1]["positions"][0]["profit"] == "10.00"
    assert all(m["identity"]["login"] == "1001" for m in ra.messages) and all(m["identity"]["login"] == "2002" for m in rb.messages)


def test_floating_prices_follow_the_cadence_but_a_new_position_is_sent_at_once():
    fake = FakeMT5()
    fake.positions = [Position(11, 11, "EURUSD", 0, 1.0, 1.1, T0, 1.101, 0, 0, 10.0, 0.0)]
    rec = Recorder()
    now = [float(T0)]
    w = worker(fake, rec, [authorize().key], clock=lambda: now[0])
    w.step()
    sent = len(rec.messages)
    fake.positions = [fake.positions[0]._replace(price_current=1.102, profit=20.0)]
    now[0] += 1
    w.step()
    assert len(rec.messages) == sent  # 1 s later, price only: waits for the 3-second cadence
    now[0] += 3
    w.step()
    assert len(rec.messages) == sent + 1 and rec.messages[-1]["positions"][0]["profit"] == "20.00"
    fake.positions.append(Position(12, 12, "XAUUSD", 1, 0.5, 2400.0, T0 + 4, 2400.5, 2410.0, 0, -25.0, 0.0))
    now[0] += 1
    w.step()
    assert len(rec.messages) == sent + 2 and len(rec.messages[-1]["positions"]) == 2


# ---------- [AA][P] revoked device, offline and recovery ----------

def test_revoked_authorization_stops_the_account_and_clears_its_token():
    fake = FakeMT5()
    rec = Recorder()
    rec.answers = [Answer(401, {"ok": False, "code": "revoked", "error": "This connector was revoked."})]
    key = authorize().key
    w = worker(fake, rec, [key])
    w.step()
    assert key not in w.runs and load_accounts()[0].device_token() is None and w.statuses[-1]["status"] == "revoked"


def test_unreachable_tradeaxis_backs_off_then_resends_everything():
    fake = FakeMT5()
    fake.deals = [deal(2, T0 - 3600)]
    rec = Recorder()
    rec.answers = [Answer(0, {})]
    now = [float(T0)]
    w = worker(fake, rec, [authorize().key], clock=lambda: now[0])
    w.step()
    run = next(iter(w.runs.values()))
    assert run.failures == 1 and run.next_try >= now[0] + 30 and not load_accounts()[0].backfill_done
    w.step()
    assert len(rec.messages) == 1  # waiting: no retry storm
    now[0] = run.next_try + 1
    w.step()
    assert rec.messages[-1]["history"]["complete"] and rec.messages[-1]["deals"][0]["ticket"] == "2"


def test_paused_account_sends_nothing():
    fake = FakeMT5()
    rec = Recorder()
    key = authorize().key
    w = worker(fake, rec, [key])
    w.command("pause", key)
    w.step()
    assert rec.messages == [] and load_accounts()[0].paused
    w.command("resume", key)
    w.step()
    assert len(rec.messages) == 1


def test_closed_terminal_is_never_started():
    fake = FakeMT5()
    w = worker(fake, Recorder(), [authorize().key])
    w.is_running = lambda: False
    w.step()
    assert fake.calls == [] and w.statuses[-1]["status"] == "offline"


# ---------- [C][D] browser authorization ----------

def test_authorization_link_carries_only_the_challenge_and_saves_tokens_protected(isolated_home):
    det = Detected(Terminal("C:/MT5/terminal64.exe", "Synthetic MT5", True), identity=payload.identity(account()), offset=120,
                   terminal_state={"build": 5100, "connected": True, "offsetMinutes": 120})
    auth = Authorization(Settings(), [det])
    url = auth.url()
    assert auth.verifier not in url and f"c={hashlib.sha256(auth.verifier.encode()).hexdigest()}" in url
    assert len(auth.verifier) == 48 and auth.verifier.startswith("tav1_")

    class Server:
        def claim(self, verifier, terminals):
            assert verifier == auth.verifier
            return Answer(200, {"ok": True, "terminals": [{"login": "50001", "server": "Synthetic-Demo", "status": "active",
                                                           "token": "tax1_" + "b" * 43, "account": {"label": "ACG 50K", "environment": "demo"}}]})
    results = auth.poll(Server())
    assert results == [{"login": "50001", "server": "Synthetic-Demo", "status": "active", "account": {"label": "ACG 50K", "environment": "demo"}}]
    saved = (isolated_home / "accounts").glob("*.json")
    raw = "".join(p.read_text() for p in saved)
    assert "tax1_" not in raw  # [AB] the token is never written in clear
    state = load_accounts()[0]
    assert state.device_token() == "tax1_" + "b" * 43 and state.label == "ACG 50K"
    assert auth.poll(Server()) == []  # claimed once; nothing left to ask


# ---------- storage, settings, detection ----------

def test_settings_are_bounded_and_https_only():
    s = Settings(positions_seconds=0, account_seconds=999, screenshots=True).bounded()
    assert (s.positions_seconds, s.account_seconds, s.screenshots) == (2, 30, False)
    assert Settings(low_resource=True).cadence == (10, 30)
    assert valid_server("https://tradeaxis.example.com") and valid_server("http://127.0.0.1:3000")
    assert not valid_server("http://tradeaxis.example.com") and not valid_server("https://x.com/path")
    assert mask("12345678") == "••••5678" and account_key("1", "ACG-Demo Server") == "1@acgdemoserver"


@pytest.mark.skipif(sys.platform != "win32", reason="DPAPI is Windows-only")
def test_dpapi_round_trip_and_tamper():
    stored = protect("tax1_secret")
    assert stored.startswith("dpapi:") and "tax1_secret" not in stored and unprotect(stored) == "tax1_secret"
    assert unprotect("dpapi:" + "A" * 40) is None


def test_installed_terminals_from_origin_files(tmp_path):
    install = tmp_path / "Broker MT5"
    install.mkdir()
    (install / "terminal64.exe").write_bytes(b"")
    data = tmp_path / "MetaQuotes" / "Terminal" / "ABCDEF"
    data.mkdir(parents=True)
    (data / "origin.txt").write_bytes("\ufeff".encode("utf-16-le") + str(install).encode("utf-16-le"))
    assert installed_paths(str(tmp_path)) == [str(install / "terminal64.exe")]
    found = terminals(str(tmp_path), running=[])
    assert len(found) == 1 and not found[0].running and found[0].name == "Broker MT5"


def test_protocol_messages_are_json_with_exact_text_amounts():
    message = payload.batch(1, T0, payload.identity(account()), {"build": 1, "connected": True, "offsetMinutes": None}, payload.account_state(account()))
    text = json.dumps(message)
    assert '"balance": "50000.00"' in text and '"offsetMinutes": null' in text and "positions" not in message
