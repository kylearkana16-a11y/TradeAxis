"""P2J-R1-R live figures: what is sent for open pages, how often, and that they never disturb synchronization. Synthetic MT5 data only."""

from __future__ import annotations

import threading
import time

from fake_mt5 import FakeMT5, Order, Position, Recorder, account
from test_connector import T0, authorize, deal, worker
from tradeaxis_connector.api import Answer, Client, PatientClient
from tradeaxis_connector.store import Settings


class LiveRecorder:
    def __init__(self):
        self.messages: list[dict] = []
        self.answers: list[Answer] = []

    def live(self, token, message):
        self.messages.append(message)
        return self.answers.pop(0) if self.answers else Answer(200, {"ok": True, "watched": True})


def position(ticket=11, price=1.101, profit=10.0, volume=1.0, sl=0.0):
    return Position(ticket, ticket, "EURUSD", 0, volume, 1.1, T0, price, sl, 0, profit, 0.0)


def setup(settings=None, positions=None):
    fake, rec, live, now = FakeMT5(), Recorder(), LiveRecorder(), [float(T0)]
    fake.positions = [position()] if positions is None else positions
    w = worker(fake, rec, [authorize().key], clock=lambda: now[0], settings=settings)
    w.live_client = live
    w.step()
    w.live()
    return w, fake, rec, live, now


def move(fake, profit):
    fake.positions = [fake.positions[0]._replace(price_current=1.1 + profit / 100_000, profit=profit)]
    fake.acct = fake.acct._replace(profit=profit, equity=50000.0 + profit)


def test_a_moving_price_is_sent_every_second_with_figures_and_positions_of_one_message():
    w, fake, rec, live, now = setup()
    saved = len(rec.messages)
    for i in range(10):
        move(fake, 5.0 - i)  # from profit to loss
        now[0] += 1
        w.live()
    assert len(live.messages) == 11 and len(rec.messages) == saved
    last = live.messages[-1]
    assert last["account"]["profit"] == last["positions"][0]["profit"] == "-4.00" and last["orders"] == [] and last["deals"] == []
    assert "history" not in last and last["symbols"] == [{"symbol": "EURUSD", "digits": 5}]


def test_unchanged_prices_are_only_confirmed_and_a_flat_account_costs_less():
    w, fake, _rec, live, now = setup()
    first = len(live.messages)
    for _ in range(60):
        now[0] += 1
        w.live()
    assert 11 <= len(live.messages) - first <= 13  # every 5 s
    w, fake, _rec, live, now = setup(positions=[])
    first = len(live.messages)
    for _ in range(60):
        now[0] += 1
        w.live()
    assert 5 <= len(live.messages) - first <= 7  # every 10 s


def test_nobody_watching_slows_down_and_a_page_speeds_it_up_again():
    w, fake, _rec, live, now = setup()

    def sent_in(seconds):
        before = len(live.messages)
        for i in range(seconds):
            move(fake, float(i) + now[0] % 7)
            now[0] += 1
            w.live()
        return len(live.messages) - before

    live.answers = [Answer(200, {"ok": True, "watched": False})] * 5
    assert sent_in(21) == 5  # the first tells that nobody looks; then every 5 s
    assert sent_in(10) >= 6  # the next answer says a page is open: every second again


def test_low_resource_mode_looks_every_two_seconds():
    w, fake, _rec, live, now = setup(settings=Settings(low_resource=True))
    first = len(live.messages)
    for i in range(20):
        move(fake, float(i))
        now[0] += 1
        w.live()
    assert len(live.messages) - first == 10


def test_saving_moving_prices_slows_down_only_while_live_figures_are_accepted():
    w, fake, rec, live, now = setup()

    def saved_in(seconds):
        before = len(rec.messages)
        for i in range(seconds):
            move(fake, float(i % 7) + now[0] % 5)
            now[0] += 1
            w.step()
            w.live()
        return len(rec.messages) - before

    assert saved_in(62) <= 3
    live.answers = [Answer(404, {})]
    now[0] += 1
    move(fake, 77.0)
    w.live()
    count = len(live.messages)
    assert saved_in(60) >= 14 and len(live.messages) == count  # an older TradeAxis: the former 3-second cadence, and no live retries


def test_a_closed_or_changed_position_synchronizes_at_once_with_its_deal():
    w, fake, rec, _live, now = setup()
    fake.deals = [deal(5, T0 + 1, kind=1, entry=1, position=11, profit=10.0, reason=5)]
    fake.positions = []
    now[0] += 1
    w.live()
    assert w.nudged
    w.step()
    sent = rec.messages[-1]
    assert sent["positions"] == [] and [d["ticket"] for d in sent["deals"]] == ["5"] and sent["deals"][0]["reason"] == "tp"


def test_a_deal_that_mt5_lists_after_the_position_went_is_found_at_the_next_check():
    w, fake, rec, _live, now = setup()
    fake.positions = []
    now[0] += 1
    w.live()
    w.step()
    assert rec.messages[-1]["positions"] == [] and not rec.messages[-1]["deals"]
    fake.deals = [deal(6, T0 + 1, kind=1, entry=1, position=11, profit=10.0)]
    for _ in range(3):
        now[0] += 1
        w.live()
        w.step()
    assert [d["ticket"] for d in rec.messages[-1]["deals"]] == ["6"]


def test_partial_close_stop_change_and_pending_order_are_each_noticed():
    w, fake, rec, live, now = setup()
    for change in (lambda: setattr(fake, "positions", [position(volume=0.4)]), lambda: setattr(fake, "positions", [position(volume=0.4, sl=1.09)]),
                   lambda: setattr(fake, "orders", [Order(2, "EURUSD", 2, 1, 0.5, 1.05, 0, 1.04, 1.2, T0, 0)])):
        change()
        now[0] += 1
        w.nudged = False
        before = len(rec.messages)
        w.live()
        w.step()
        assert w.nudged and len(rec.messages) == before + 1
    assert live.messages[-1]["positions"][0]["sl"] == "1.09" and live.messages[-1]["orders"][0]["type"] == "buy_limit"


def test_live_failures_back_off_and_never_change_the_connection():
    w, fake, _rec, live, now = setup()
    status = w.statuses[-1]["status"]
    live.answers = [Answer(0, {})] * 50
    first = len(live.messages)
    for i in range(60):
        move(fake, float(i))
        now[0] += 1
        w.live()
    run = next(iter(w.runs.values()))
    assert len(live.messages) - first <= 6 and run.failures == 0 and run.status == status and run.state.device_token()
    live.answers = [Answer(401, {"code": "revoked"})]
    now[0] += 60
    w.live()
    assert run.state.device_token()  # only a synchronization answer ends the authorization


def test_paused_switched_and_closed_terminals_send_nothing_live():
    w, fake, _rec, live, now = setup()
    count = len(live.messages)
    key = next(iter(w.runs))
    w.command("pause", key)
    move(fake, 3.0)
    now[0] += 5
    w.live()
    w.command("resume", key)
    fake.acct = account(login=60002)
    now[0] += 5
    w.live()
    fake.fail_account = True
    now[0] += 5
    w.live()
    assert len(live.messages) == count


def test_live_figures_continue_while_a_slow_synchronization_waits(monkeypatch):
    main = threading.current_thread()
    looks: list[bool] = []

    def slow(self, method, path, data, content_type, token=None, extra=None):
        assert threading.current_thread() is not main
        time.sleep(0.55)
        return Answer(200, {"ok": True, "path": path})

    monkeypatch.setattr(Client, "send", slow)
    client = PatientClient("http://localhost:1", lambda: looks.append(threading.current_thread() is main))
    assert client.sync("tax1_x", {}).body["path"].endswith("/sync")
    assert len(looks) >= 3 and all(looks)  # MT5 is only ever read from the worker's own thread


def test_a_failing_request_thread_is_an_unreachable_answer(monkeypatch):
    monkeypatch.setattr(Client, "send", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("x")))
    monkeypatch.setattr(threading, "excepthook", lambda _args: None)
    assert PatientClient("http://localhost:1", lambda: None).sync("t", {}).status == 0
