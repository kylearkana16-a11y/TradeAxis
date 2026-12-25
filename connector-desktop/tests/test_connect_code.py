"""P2J-R2: connection codes, accounts opened one after another in one terminal, and several terminals at once. The real Supervisor and the
real TerminalWorker run here inside one process, over simulated MT5 terminals: no terminal, no network, no second process."""

from __future__ import annotations

import queue

import pytest

from fake_mt5 import Deal, FakeMT5, Position, Recorder, account
from tradeaxis_connector import supervisor as sup
from tradeaxis_connector.api import Answer
from tradeaxis_connector.readonly import ReadOnlyMT5
from tradeaxis_connector.store import Settings, load_accounts
from tradeaxis_connector.supervisor import Supervisor
from tradeaxis_connector.worker import TerminalWorker, same_path

T0 = 1_766_000_000
A, B, C = "C:/MT5/terminal64.exe", "D:/MT5b/terminal64.exe", "E:/MT5c/terminal64.exe"


class Pc:
    """A simulated PC: running terminals, and the connector's processes run step by step."""

    def __init__(self, monkeypatch, **terminals: FakeMT5):
        self.now = float(T0)
        self.terminals = {same_path(p): f for p, f in terminals.items()}
        self.paths = {same_path(p): p for p in terminals}
        self.closed: set[str] = set()
        self.recorders = {t: Recorder() for t in self.terminals}
        self.started: list[str] = []
        self.processes: list = []
        monkeypatch.setattr(sup, "running_paths", lambda: [p for t, p in self.paths.items() if t not in self.closed])
        monkeypatch.setattr(sup.time, "time", lambda: self.now)
        monkeypatch.setattr(sup.multiprocessing, "get_context", lambda _kind: self)
        self.app = Supervisor(Settings())
        self.app.client = self.server = Server()
        self.app.start()

    # the multiprocessing context
    Queue = staticmethod(queue.Queue)

    def Process(self, target, args, daemon, name):  # noqa: N802 - as multiprocessing
        pc = self

        class Process:
            def __init__(self):
                self.path, keys, settings, self.commands, statuses = args
                self.tkey, self.alive = same_path(self.path), False
                self.worker = TerminalWorker(self.path, keys, settings, mt5=ReadOnlyMT5(pc.terminals[self.tkey]), client=pc.recorders[self.tkey],
                                             report=statuses.put, clock=lambda: pc.now)
                self.worker.is_running = lambda: self.tkey not in pc.closed

            def start(self):
                self.alive = True
                pc.started.append(self.path)
                pc.processes.append(self)

            def is_alive(self):
                return self.alive

            def join(self, _timeout=None):
                pass

            def terminate(self):
                self.alive = False

            def step(self):
                while not self.commands.empty():
                    self.worker.command(*self.commands.get())
                if self.worker.stopped:
                    self.alive = False
                else:
                    self.worker.step()

        return Process()

    def run(self, seconds: int = 6) -> None:
        for _ in range(seconds):
            self.now += 1
            self.app.poll()
            for process in self.processes:
                if process.alive:
                    process.step()
        self.app.poll()

    def status(self, login: str) -> str:
        return next(s["status"] for s in self.app.status.values() if s["login"] == login)

    def sent(self, path: str) -> list[dict]:
        return self.recorders[same_path(path)].messages

    def connect(self, *logins: str, **over) -> None:
        good, refused, error = self.app.redeem(self.server.code)
        assert (refused, error) == ([], "")
        self.app.adopt([a for a in good if a["login"] in logins])

    def workers(self) -> list[str]:
        return sorted(p.path for p in self.processes if p.alive)


class Server(Recorder):
    code = "ABCDEFGHJKLM"

    def connect(self, code):
        if code != self.code:
            return Answer(410, {"ok": False, "code": "code", "error": "This code does not work."})
        return Answer(200, {"ok": True, "refused": [], "accounts": [
            {"id": f"id-{login}", "label": f"Synthetic {login}", "environment": "demo", "login": login, "server": "Synthetic-Demo", "currency": "USD",
             "token": "tax1_" + login[-1] * 43} for login in ("1001", "2002", "3003")]})


def mt5(login: int, **over) -> FakeMT5:
    fake = FakeMT5(account(login=login, **over))
    fake.deals = [Deal(ticket=login, order=1, position_id=1, time=T0 - 3600, type=0, entry=0, reason=0, symbol="EURUSD", volume=1.0, price=1.1,
                       profit=0.0, commission=0.0, swap=0.0, fee=0.0)]
    fake.positions = [Position(login, login, "EURUSD", 0, 1.0, 1.1, T0, 1.101, 0, 0, 10.0, 0.0)]
    return fake


def key(login: str) -> str:
    return f"{login}@syntheticdemo"


def test_a_code_authorizes_only_its_accounts_and_nothing_is_read_before_the_owner_clicks(monkeypatch, isolated_home):
    pc = Pc(monkeypatch, **{A: mt5(1001)})
    pc.connect("1001", "2002")
    pc.run()
    assert {s.login for s in load_accounts()} == {"1001", "2002"}
    assert (pc.status("1001"), pc.status("2002")) == ("ready", "other_account" if key("2002") in pc.app.workers[same_path(A)].keys else "not_open")
    assert pc.sent(A) == []  # detected, but the first synchronization waits for the owner
    pc.app.command(key("2002"), "sync")  # an account that is not open cannot be started
    pc.run()
    assert pc.sent(A) == [] and all(s.awaiting for s in load_accounts())
    raw = "".join(p.read_text() for p in (isolated_home / "accounts").glob("*.json"))
    assert "tax1_" not in raw and pc.server.code not in raw


def test_a_wrong_code_changes_nothing(monkeypatch):
    pc = Pc(monkeypatch, **{A: mt5(1001)})
    assert pc.app.redeem("WRONGWRONGWR") == ([], [], "This code does not work.")
    assert load_accounts() == []


def test_one_terminal_accounts_in_turn(monkeypatch):
    terminal = mt5(1001)
    pc = Pc(monkeypatch, **{A: terminal})
    pc.connect("1001", "2002")
    pc.run()
    pc.app.command(key("1001"), "sync")
    pc.run()
    assert pc.status("1001") == "connected" and {m["identity"]["login"] for m in pc.sent(A)} == {"1001"}
    first = len(pc.sent(A))

    second = mt5(2002)  # the owner signs in to the other account in the same MT5
    terminal.acct, terminal.deals, terminal.positions = second.acct, second.deals, second.positions
    pc.run()
    assert (pc.status("1001"), pc.status("2002")) == ("other_account", "ready") and len(pc.sent(A)) == first
    pc.app.command(key("2002"), "sync")
    pc.run()
    later = pc.sent(A)[first:]
    assert pc.status("2002") == "connected" and later and {m["identity"]["login"] for m in later} == {"2002"}
    assert {d["ticket"] for m in later for d in m.get("deals", [])} == {"2002"}  # never the other account's trades

    back = mt5(1001)  # and back: an account that already synchronized goes on by itself
    terminal.acct, terminal.deals, terminal.positions = back.acct, back.deals, back.positions
    count = len(pc.sent(A))
    pc.run()
    assert (pc.status("1001"), pc.status("2002")) == ("connected", "other_account")
    assert {m["identity"]["login"] for m in pc.sent(A)[count:]} == {"1001"}
    assert terminal.calls and all(c.startswith("initialize:0:") for c in terminal.calls)  # attached only; never a login


def test_several_terminals_are_found_and_stay_independent(monkeypatch):
    pc = Pc(monkeypatch, **{A: mt5(1001), B: mt5(2002), C: mt5(3003)})
    pc.connect("1001", "2002", "3003")
    pc.run(8)
    assert [pc.status(x) for x in ("1001", "2002", "3003")] == ["ready"] * 3
    pc.app.sync_ready()
    pc.run()
    for path, login in ((A, "1001"), (B, "2002"), (C, "3003")):
        assert pc.status(login) == "connected" and {m["identity"]["login"] for m in pc.sent(path)} == {login}
        assert next(s for s in load_accounts() if s.login == login).terminal_path == path
    counts = {p: len(pc.sent(p)) for p in (A, B, C)}
    pc.app.command(key("2002"), "pause")
    pc.closed.add(same_path(C))
    pc.terminals[same_path(C)].fail_account = True  # MT5 C is closed
    pc.run(70)
    assert (pc.status("1001"), pc.status("2002"), pc.status("3003")) == ("connected", "paused", "offline")
    assert len(pc.sent(A)) > counts[A] and len(pc.sent(B)) == counts[B] and len(pc.sent(C)) == counts[C]
    pc.app.command(key("2002"), "resume")
    pc.run()
    assert pc.status("2002") == "connected" and len(pc.sent(B)) > counts[B]


def test_pause_all_and_resume_all(monkeypatch):
    pc = Pc(monkeypatch, **{A: mt5(1001), B: mt5(2002)})
    pc.connect("1001", "2002", "3003")
    pc.run(8)
    pc.app.sync_ready()
    pc.run()
    pc.app.all("pause")
    pc.run()
    assert [pc.status(x) for x in ("1001", "2002", "3003")] == ["paused"] * 3 and all(s.paused for s in load_accounts())
    counts = len(pc.sent(A)) + len(pc.sent(B))
    pc.run(20)
    assert len(pc.sent(A)) + len(pc.sent(B)) == counts
    pc.app.all("resume")
    pc.run()
    assert [pc.status(x) for x in ("1001", "2002", "3003")] == ["connected", "connected", "not_open"]


def test_an_account_moves_to_the_terminal_it_is_opened_in(monkeypatch):
    pc = Pc(monkeypatch, **{A: mt5(1001), B: mt5(7777)})
    pc.connect("1001")
    pc.run()
    pc.app.command(key("1001"), "sync")
    pc.run()
    other, seq = pc.terminals[same_path(A)], load_accounts()[0].seq
    other.acct = account(login=8888)
    pc.run(8)
    assert pc.status("1001") == "other_account"
    pc.terminals[same_path(B)].acct = account(login=1001)
    pc.run(8)
    state = load_accounts()[0]
    assert pc.status("1001") == "connected" and state.terminal_path == B and pc.sent(B)[0]["seq"] == seq + 1
    assert {m["identity"]["login"] for m in pc.sent(B)} == {"1001"}


def test_nothing_extra_runs_once_every_account_has_its_terminal(monkeypatch):
    pc = Pc(monkeypatch, **{A: mt5(1001), B: mt5(7777)})
    pc.connect("1001")
    pc.run()
    assert pc.workers() == [A, B]  # B is watched while the account could be opened there
    pc.app.command(key("1001"), "sync")
    pc.run(40)
    assert pc.workers() == [A] and pc.sent(B) == []


@pytest.mark.parametrize("change", [{"currency": "EUR"}, {"server": "Other-Demo"}, {"login": 9}])
def test_login_server_and_currency_are_checked_again_after_reading(monkeypatch, change):
    terminal = mt5(1001)
    pc = Pc(monkeypatch, **{A: terminal})
    pc.connect("1001")
    pc.run()
    terminal.switch_after_read = account(**{"login": 1001, **change})
    pc.app.command(key("1001"), "sync")
    pc.run()
    assert pc.sent(A) == []


def test_signing_out_of_mt5_is_not_shown_as_connected(monkeypatch):
    terminal = mt5(1001)
    pc = Pc(monkeypatch, **{A: terminal})
    pc.connect("1001")
    pc.run()
    pc.app.command(key("1001"), "sync")
    pc.run()
    terminal.acct = None
    pc.run()
    assert pc.status("1001") == "other_account"


def test_a_new_code_replaces_the_token_and_a_synchronized_account_goes_on(monkeypatch):
    pc = Pc(monkeypatch, **{A: mt5(1001)})
    pc.connect("1001")
    pc.run()
    pc.app.command(key("1001"), "sync")
    pc.run()
    good, _, _ = pc.app.redeem(pc.server.code)
    pc.app.adopt([{**good[0], "token": "tax1_" + "z" * 43}])
    count = len(pc.sent(A))
    pc.run()
    state = load_accounts()[0]
    assert state.device_token() == "tax1_" + "z" * 43 and not state.awaiting and pc.status("1001") == "connected"
    assert pc.sent(A)[count]["seq"] == 1 and pc.sent(A)[count]["history"]["from"].startswith("1970")


def test_disconnect_removes_one_account_only(monkeypatch):
    pc = Pc(monkeypatch, **{A: mt5(1001), B: mt5(2002)})
    pc.connect("1001", "2002")
    pc.run(8)
    pc.app.sync_ready()
    pc.run()
    assert pc.app.disconnect(key("1001")).startswith("Disconnected.") and pc.server.revoked == ["tax1_" + "1" * 43]
    pc.run()
    assert [s.login for s in load_accounts()] == ["2002"] and pc.status("2002") == "connected"
    assert key("1001") not in pc.app.status


def test_an_upgrade_keeps_authorizations_and_goes_on_without_a_code(monkeypatch, isolated_home):
    from test_connector import authorize
    authorize("1001", path=A)  # as Connector 1.2.0 saved it: no account id, nothing awaited
    file = next((isolated_home / "accounts").glob("*.json"))
    import json
    raw = {k: v for k, v in json.loads(file.read_text()).items() if k not in ("account_id", "awaiting")}
    file.write_text(json.dumps({**raw, "seq": 41, "backfill_done": True, "cursor": T0 - 60}))
    pc = Pc(monkeypatch, **{A: mt5(1001)})
    pc.run()
    assert pc.status("1001") == "connected" and pc.sent(A)[0]["seq"] == 42 and pc.workers() == [A]


def test_live_figures_wait_for_the_first_synchronization(monkeypatch):
    pc = Pc(monkeypatch, **{A: mt5(1001)})
    pc.connect("1001")
    pc.run()
    worker = pc.processes[0].worker

    class Live:
        sent: list = []

        def live(self, _token, message):
            self.sent.append(message)
            return Answer(200, {"ok": True, "watched": True})
    worker.live_client = Live()
    worker.live()
    assert Live.sent == []
    pc.app.command(key("1001"), "sync")
    pc.run(2)
    worker.live()
    assert len(Live.sent) == 1
