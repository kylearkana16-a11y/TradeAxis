"""One worker process per MT5 terminal.

The MetaTrader5 package connects a process to one terminal at a time, so every terminal gets its own process: one terminal failing, freezing
or closing never stops another, and no MT5 session is shared. A worker serves the TradeAxis accounts authorized for its terminal; only the
account the terminal is signed in to right now is read, and its identity (login + server) is checked before and after every read, so an
account switch in the terminal can never send one account's data as another's.

Per account it keeps its own device token, message sequence, history cursor, backoff and status (store.AccountState). The terminal's own
history is the durable queue: after any failure, restart or reconnect the worker resends from its cursor, and the server ignores what it
already has (insert-only deals, sequence numbers, batch ids).
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import queue
import random
import time
from datetime import datetime, timezone
from typing import Any, Callable

from . import payload
from .api import Answer, Client, PatientClient
from .capture import CaptureLink, CaptureState, installed
from .detect import running_paths
from .readonly import ReadOnlyMT5
from .log import setup as log_setup
from .store import AccountState, Settings, account_key, adopt_state, load_account, mask

log = logging.getLogger("tradeaxis")  # configured per process in its entry point (log_setup)

HEARTBEAT = 60  # seconds without any message
DEALS_CHECK = 5  # seconds between cheap "new deals?" checks
DEALS_FORCE = 300  # an incremental history pass at least every 5 minutes
ORDERS_EVERY = 60
OFFSET_EVERY = 600
# P2J-R1-R live figures (memory of TradeAxis only, for open pages). Synchronization (saved in the database) stays separate and slower.
LIVE_OPEN = 1.0  # seconds between looks at an account with positions or orders while a TradeAxis page is open
LIVE_FLAT = 2.0  # ... with nothing open, or in low-resource mode
LIVE_UNWATCHED = 5.0  # ... while no page is open
LIVE_CONFIRM = (5.0, 10.0)  # an unchanged account is confirmed this often: with something open, flat (the page calls 20 s without a message stale)
LIVE_SAVE = 31  # while live figures are accepted, moving prices are saved this often (the server keeps at most one snapshot per 30 s)
LIVE_DEALS_CHECK = 2  # ... and new deals are looked for this often
LATER = 2 * 86_400  # history queries end two days after "now", whatever the broker zone


def same_path(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def utc(seconds: float) -> datetime:
    return datetime.fromtimestamp(max(0, int(seconds)), timezone.utc)


def fingerprint(value: Any) -> str:
    return hashlib.sha1(json.dumps(value, sort_keys=True).encode()).hexdigest()


def same_account(after: Any, before: Any) -> bool:
    """Login, server and currency are unchanged since `before` was read."""
    return after is not None and (int(after.login), str(after.server), str(after.currency)) == (int(before.login), str(before.server), str(before.currency))


class Reader:
    """Reads one terminal. Every call goes through ReadOnlyMT5."""

    def __init__(self, mt5: ReadOnlyMT5, path: str):
        self.mt5, self.path = mt5, path
        self.attached = False
        self._digits: dict[str, int] = {}
        self._known: set[str] = set()  # P2J-R1: symbols whose digits MT5 reported (not the fallback)
        self._profit_ccy: dict[str, str] = {}
        self._offset: int | None = None
        self._offset_at = 0.0
        self._watch: list[str] = []
        self._watch_at = 0.0

    def attach(self) -> bool:
        self.attached = self.mt5.attach(self.path)
        return self.attached

    def detach(self) -> None:
        if self.attached:
            try:
                self.mt5.shutdown()
            finally:
                self.attached = False

    def account(self):
        info = self.mt5.account_info()
        return info if info is not None and int(info.login) > 0 else None

    def terminal(self):
        return self.mt5.terminal_info()

    def digits(self, symbol: str) -> int:
        if symbol not in self._digits:
            info = self.mt5.symbol_info(symbol) if symbol else None
            self._digits[symbol] = int(info.digits) if info is not None else 5
            self._profit_ccy[symbol] = str(info.currency_profit) if info is not None else ""
            if info is not None and 0 <= int(info.digits) <= 10:
                self._known.add(symbol)
        return self._digits[symbol]

    def profit_currency(self, symbol: str) -> str:
        self.digits(symbol)
        return self._profit_ccy.get(symbol, "")

    def offset(self, symbols: list[str], now: float) -> int | None:
        """Server time minus UTC in minutes, from the freshest tick of a few symbols; None when no tick is fresh (market closed)."""
        if now - self._offset_at < OFFSET_EVERY:
            return self._offset
        if now - self._watch_at > 3600:
            listed = self.mt5.symbols_get() or ()
            self._watch = [s.name for s in listed if getattr(s, "select", False)][:10]
            self._watch_at = now
        newest = None
        for symbol in list(dict.fromkeys([*symbols, *self._watch]))[:12]:
            tick = self.mt5.symbol_info_tick(symbol)
            if tick is not None and tick.time and (newest is None or tick.time > newest):
                newest = int(tick.time)
        offset = None
        if newest is not None:
            diff = newest - now
            rounded = round(diff / 900) * 900
            if abs(diff - rounded) <= 120 and abs(rounded) <= 14 * 3600:
                offset = int(rounded // 60)
        self._offset, self._offset_at = offset, now
        return offset

    def positions(self) -> list[dict]:
        return [payload.position(p, self.digits(p.symbol)) for p in (self.mt5.positions_get() or ())]

    def orders(self) -> list[dict]:
        out = []
        for o in self.mt5.orders_get() or ():
            item = payload.order(o, self.digits(o.symbol))
            if item:
                out.append(item)
        return out

    def deals_total(self, start: int, end: int) -> int:
        total = self.mt5.history_deals_total(utc(start), utc(end))
        return int(total) if total is not None else -1

    def deals(self, start: int, end: int, currency: str, server_now: int | None) -> tuple[list[dict], int]:
        """History deals in [start, end] as protocol records, oldest first, and the newest deal time. Entry deals carry their opening
        order's stop and target (the levels at entry: modifying a position later does not change its opening order) and the planned money."""
        raw = sorted(self.mt5.history_deals_get(utc(start), utc(end)) or (), key=lambda d: (int(d.time), int(d.ticket)))
        orders = {int(o.ticket): o for o in (self.mt5.history_orders_get(utc(max(0, start - 86_400)), utc(end)) or ())}
        out, newest = [], 0
        for d in raw:
            newest = max(newest, int(d.time))
            kind = int(d.type)
            sl = tp = None
            risk = reward = None
            symbol = d.symbol or ""
            if kind in (0, 1) and int(d.entry) == 0:
                opening = orders.get(int(d.order))
                if opening is not None:
                    sl, tp = opening.sl or None, opening.tp or None
                same = self.profit_currency(symbol) == currency
                risk = payload.planned_money(self.mt5, symbol, kind, d.volume, d.price, sl, int(d.time), same, server_now)
                reward = payload.planned_money(self.mt5, symbol, kind, d.volume, d.price, tp, int(d.time), same, server_now)
            item = payload.deal(d, self.digits(symbol) if symbol else 5, sl, tp, risk, reward)
            if item:
                out.append(item)
        return out, newest


class AccountRun:
    """Scheduling state of one account inside a worker (in memory; durable state lives in AccountState)."""

    def __init__(self, state: AccountState):
        self.state = state
        self.full = True  # start: resend from cursor - 7 days
        self.failures = 0
        self.next_try = 0.0
        self.last_sent = 0.0
        self.next_positions = 0.0
        self.next_account = 0.0
        self.next_deals_check = 0.0
        self.next_deals = 0.0
        self.next_orders = 0.0
        self.deals_seen = -1
        self.check_start = 0
        self.positions_fp = ""
        self.orders_fp = ""
        self.account_fp = ""
        self.last_success = 0.0
        self.status = "waiting"
        self.detail = "Starting."
        self.snapshot: dict = {}
        # P2J-R1
        self.capture = CaptureState()
        self.capture_known = False  # the server has answered this account's screenshot switches at least once
        self.pause_sent: bool | None = None  # last pause state the server accepted; None = not reported yet
        self.pause_next = 0.0
        self.digits_sent: set[str] = set()
        # P2J-R1-R
        self.live_next = 0.0
        self.live_sent = 0.0
        self.live_fp = ""
        self.live_shape = ""
        self.live_ok = False  # TradeAxis accepts live figures (an older one answers 404)
        self.live_failures = 0
        self.watched = True


class TerminalWorker:
    def __init__(self, path: str, keys: list[str], settings: Settings, mt5: ReadOnlyMT5 | None = None, client: Client | None = None,
                 live: Client | None = None, report: Callable[[dict], None] | None = None, clock: Callable[[], float] = time.time):
        self.path = path
        self.settings = settings
        self.reader = Reader(mt5 or ReadOnlyMT5(), path)
        self.client = client or PatientClient(settings.server_url, self.live)
        self.live_client = live or (None if client else Client(settings.server_url))
        self.nudged = False  # the live look saw a position or order appear, change or go: synchronize now
        self.report = report or (lambda _status: None)
        self.clock = clock
        self.runs: dict[str, AccountRun] = {}
        for key in keys:
            self.add(key)
        self.next_attach = 0.0
        self.attach_failures = 0
        self.stopped = False
        self.signed_in = ""
        self.link: CaptureLink | None = None  # P2J-R1: this terminal's screenshot folder, known once attached


    # ---------- commands from the supervisor ----------

    def add(self, key: str) -> None:
        state = load_account(key)
        if state is not None and state.device_token():
            if same_path(state.terminal_path or ".") != same_path(self.path):
                state.terminal_path = self.path  # P2J-R2: the owner opened this account in this terminal
                state.save()
            self.runs[key] = AccountRun(state)

    def command(self, name: str, key: str | None = None, value: Any = None) -> None:
        run = self.runs.get(key or "")
        if name == "stop":
            self.stopped = True
        elif name == "settings" and isinstance(value, Settings):
            self.settings = value
        elif name == "add" and key:
            self.add(key)
        elif name == "adopt" and key and isinstance(value, dict):
            # P2J-R2: a new connection code replaced this account's authorization. Saved here, by the only process that writes the file now.
            self.runs.pop(key, None)
            adopt_state(value)
            self.add(key)
        elif name == "remove" and key:
            self.runs.pop(key, None)
            self.report({"terminalPath": self.path, "removed": key})  # from now on this process never writes that account's file
        elif run and name in ("pause", "resume"):
            run.state.paused = name == "pause"
            run.state.save()
            run.pause_next = 0
            if run.state.paused and self.link is not None:
                self.link.off()  # no new screenshot while paused
            run.status, run.detail = ("paused", "Paused. TradeAxis shows this account as Paused until you resume.") if run.state.paused else ("waiting", "Resuming.")
            run.next_try = 0
            run.full = True
            self.emit(run)
        elif run and name == "sync" and run.state.awaiting:
            # The owner's "Sync This Account": only for the account that is open in this terminal at this moment.
            if self.signed_in == run.state.key:
                run.state.awaiting = False
                run.state.save()
                run.full, run.next_try, run.failures = True, 0, 0
                self.set(run, "synchronizing", "Reading the account from MT5.")
        elif run and name in ("sync", "reconnect"):
            run.full, run.next_try, run.failures = True, 0, 0
            if name == "reconnect":
                self.reader.detach()
                self.next_attach = 0

    # ---------- the loop ----------

    def emit(self, run: AccountRun) -> None:
        s = run.state
        self.report({
            "key": s.key, "terminal": self.path, "status": run.status, "detail": run.detail, "lastSuccess": run.last_success,
            "paused": s.paused, "label": s.label, "login": s.login, "server": s.server, "company": s.company, "environment": s.environment,
            "currency": s.currency, "awaiting": s.awaiting, **run.snapshot, "capture": run.capture.status, "captureDetail": run.capture.detail,
            "dataPath": self.link.data_path if self.link else "",
        })

    def set(self, run: AccountRun, status: str, detail: str) -> None:
        if (run.status, run.detail) != (status, detail):
            log.info("account %s: %s (%s)", mask(run.state.login), status, detail)
            run.status, run.detail = status, detail
            self.emit(run)

    def step(self) -> None:
        """One pass: attach if needed, then serve the signed-in account if it is one of ours. Without accounts (P2J-R2) it only reports who
        is signed in, so the supervisor notices when the owner opens an authorized account in this terminal."""
        now = self.clock()
        for run in list(self.runs.values()):
            self.report_pause(run, now)
        if not self.reader.attached:
            if now < self.next_attach:
                return
            if not self.attach_failures:
                log.info("attaching to %s", self.path)
            # Only attach to a running terminal: initialize() would otherwise start MT5, signed in to whatever account it saved.
            ok = self.is_running() and self.reader.attach()
            if not ok:
                self.seen(None)
                self.attach_failures = min(self.attach_failures + 1, 6)
                self.next_attach = now + (min(20, 5 * 2 ** self.attach_failures) if self.settings.auto_reconnect else 3600)
                for run in self.runs.values():
                    if not run.state.paused:
                        self.set(run, "offline", "MT5 is closed or not responding. Open it; the connector reconnects by itself.")
                return
            self.attach_failures = 0
            for run in self.runs.values():
                run.full = True
            data_path = str(getattr(self.reader.terminal(), "data_path", "") or "")
            self.link = CaptureLink(data_path, self.client, self.clock) if data_path else None
        try:
            info = self.reader.account()
        except Exception as error:  # the terminal froze or closed mid-call: detach, retry, and say so on every account it serves
            log.warning("terminal %s stopped answering: %s", self.path, type(error).__name__)
            self.reader.detach()
            self.next_attach = now + 5
            self.seen(None)
            for run in self.runs.values():
                if not run.state.paused:
                    self.fail(run, now, f"MT5 stopped answering ({type(error).__name__}). Retrying.")
            return
        if info is None:
            self.seen(None)
            for run in self.runs.values():
                if not run.state.paused:
                    self.set(run, "other_account", "MT5 is open but not signed in. Sign in to this account in MT5 to synchronize it.")
            self.reader.detach()
            self.next_attach = now + 5
            return
        key = account_key(str(int(info.login)), str(info.server))
        if key != self.signed_in:
            self.seen(info)
        for other, run in self.runs.items():
            if other != key and not run.state.paused:
                self.set(run, "other_account", f"MT5 is signed in to another account ({mask(str(int(info.login)))}). "
                         "Sign in to this account in MT5 to synchronize it; the connector never switches accounts.")
        run = self.runs.get(key)
        if run is None:
            return
        if run.state.paused:
            self.set(run, "paused", "Paused. TradeAxis shows this account as Paused until you resume.")
            return
        if info.currency != run.state.currency:
            self.set(run, "failed", "MT5 reports another account currency than the authorized one. Nothing is sent.")
            return
        if run.state.awaiting:
            self.set(run, "ready", "Open in MT5 now. Click Sync This Account to start.")
            return
        if now < run.next_try:
            return
        try:
            self.serve(run, info, now)
            self.screenshots(run, info, now)
        except Exception as error:  # a read failure: detach and retry; nothing half-built is sent
            log.exception("reading MT5 for %s failed", mask(run.state.login))
            self.reader.detach()
            self.next_attach = now + 5
            self.fail(run, now, f"Reading MT5 failed ({type(error).__name__}). Retrying.")

    def seen(self, info: Any) -> None:
        """Tells the supervisor which account this terminal is signed in to now; None when it is not signed in or does not answer."""
        key = account_key(str(int(info.login)), str(info.server)) if info is not None else ""
        if info is None and not self.signed_in:
            return
        self.signed_in = key
        self.report({"terminalPath": self.path, "signedIn": None} if info is None else {
            "terminalPath": self.path, "signedIn": payload.identity(info), "offsetMinutes": self.reader._offset,
            "terminal": payload.terminal_state(self.reader.terminal(), self.reader._offset)})

    def is_running(self) -> bool:
        return same_path(self.path) in {same_path(p) for p in running_paths()}

    # ---------- P2J-R1-R: live figures ----------

    def live(self) -> None:
        """One look at the signed-in account for the open pages. Sends it when something changed, or to confirm that nothing did; stores
        nothing and never touches the synchronization state. Runs between steps and while a synchronization request is under way."""
        run = self.runs.get(self.signed_in)
        now = self.clock()
        if self.live_client is None or run is None or run.state.paused or run.state.awaiting or not self.reader.attached or now < run.live_next:
            return
        token = run.state.device_token()
        if not token:
            return
        try:
            info = self.reader.account()
            if info is None or account_key(str(int(info.login)), str(info.server)) != run.state.key or info.currency != run.state.currency:
                run.live_next = now + 1  # the next step sorts out who is signed in
                return
            positions, orders = self.reader.positions(), self.reader.orders()
            terminal = payload.terminal_state(self.reader.terminal(), self.reader._offset)
            figures = payload.account_state(info)
            after = self.reader.account()
        except Exception as error:  # the next step detaches and reports it
            log.warning("live figures for %s: %s", mask(run.state.login), type(error).__name__)
            run.live_next = now + 5
            return
        if not same_account(after, info):
            run.live_next = now + 1
            return
        busy = bool(positions or orders)
        every = LIVE_FLAT if self.settings.low_resource or not busy else LIVE_OPEN
        run.live_next = now + (every if run.watched else LIVE_UNWATCHED)
        shape = fingerprint([[[p["ticket"], p["volume"], p["sl"], p["tp"]] for p in positions], orders])
        if shape != run.live_shape:
            self.nudged = bool(run.live_shape)
            run.live_shape = shape
        fp = fingerprint([figures, positions, orders, terminal["connected"]])
        if fp == run.live_fp and now - run.live_sent < LIVE_CONFIRM[0 if busy else 1] - 0.5:
            return
        message = payload.batch(1, now, payload.identity(info), terminal, figures, positions, orders)
        symbols = sorted({x["symbol"] for x in [*positions, *orders]} & self.reader._known)[:payload.PAGE]
        if symbols:
            message["symbols"] = [{"symbol": s, "digits": self.reader._digits[s]} for s in symbols]
        answer = self.live_client.live(token, message)
        if answer.ok:
            run.live_ok, run.live_failures = True, 0
            run.live_fp, run.live_sent = fp, now
            run.watched = answer.body.get("watched") is not False
            return
        # Refused or unreachable: synchronization goes on at its own cadence, and only it decides about the connection and its status.
        run.live_ok, run.live_fp = False, ""
        run.live_failures = min(run.live_failures + 1, 5)
        run.live_next = now + (600 if answer.status in (404, 405) else 2 ** run.live_failures * random.uniform(0.75, 1.25))  # not all connectors in step

    def serve(self, run: AccountRun, info: Any, now: float) -> None:
        state = run.state
        # Open pages get moving prices from the live figures, so saving them can be slower. New, changed and closed positions, orders and
        # deals are still synchronized as soon as they are seen.
        p_every, a_every = (LIVE_SAVE, LIVE_SAVE) if run.live_ok else self.settings.cadence
        term = self.reader.terminal()
        positions = self.reader.positions()
        symbols = [p["symbol"] for p in positions]
        # What a position is (not its moving price) decides an immediate send; prices and floating P&L follow the cadence.
        shape = fingerprint([[p["ticket"], p["volume"], p["sl"], p["tp"]] for p in positions])
        offset = self.reader.offset(symbols, now)
        server_now = int(now) + offset * 60 if offset is not None else None
        account = payload.account_state(info)
        acc_fp = fingerprint(account)

        if shape != run.positions_fp:
            run.next_deals_check = 0  # a position that changed or went has a deal: look now, not at the next check
        deals_due = run.full or not state.backfill_done or now >= run.next_deals
        if not deals_due and now >= run.next_deals_check:
            run.next_deals_check = now + (LIVE_DEALS_CHECK if run.live_ok else DEALS_CHECK)
            deals_due = self.reader.deals_total(run.check_start, (server_now or int(now)) + LATER) != run.deals_seen
        orders = self.reader.orders() if (deals_due or now >= run.next_orders or run.live_ok) else None
        orders_changed = orders is not None and fingerprint(orders) != run.orders_fp
        positions_due = shape != run.positions_fp or (bool(positions) and now >= run.next_positions)
        account_due = (acc_fp != run.account_fp and now >= run.next_account) or now - run.last_sent >= HEARTBEAT

        if not (deals_due or positions_due or orders_changed or account_due):
            return
        ident = payload.identity(info)
        terminal = payload.terminal_state(term, offset)

        def confirmed() -> bool:
            """The terminal must still be signed in to the same account after reading: otherwise nothing read now is sent."""
            return same_account(self.reader.account(), info)

        if deals_due:
            ok = self.sync_history(run, ident, terminal, account, positions, orders if orders is not None else self.reader.orders(), server_now, confirmed)
        else:
            if not confirmed():
                return
            answer = self.send(run, payload.batch(0, now, ident, terminal, account, positions if positions_due else None,
                                                  orders if orders_changed else None))
            ok = answer is not None and self.accept(run, answer, now)
        if ok:
            run.positions_fp, run.account_fp = shape, acc_fp
            if orders is not None:
                run.orders_fp = fingerprint(orders)
                run.next_orders = now + ORDERS_EVERY
            run.next_positions = now + p_every
            run.next_account = now + a_every
            floating = account["profit"]
            run.snapshot = {"positions": len(positions), "floating": floating, "balance": account["balance"], "equity": account["equity"]}
            self.set(run, "connected" if state.backfill_done else "synchronizing",
                     "Synchronizing." if state.backfill_done else "Loading the account history.")
            self.emit(run)

    def sync_history(self, run: AccountRun, ident: dict, terminal: dict, account: dict, positions: list, orders: list,
                     server_now: int | None, confirmed: Callable[[], bool]) -> bool:
        state = run.state
        now = self.clock()
        start = 0 if not state.backfill_done else max(0, state.cursor - (7 * 86_400 if run.full else 3600))
        # The "new deals?" count is taken before reading, over a window that stays fixed until the next pass, so a deal that arrives while
        # this pass runs changes the count and triggers the next pass.
        run.check_start = max(0, state.cursor - 3600)
        run.deals_seen = self.reader.deals_total(run.check_start, (server_now or int(now)) + LATER)
        deals, newest = self.reader.deals(start, (server_now or int(now)) + LATER, state.currency, server_now)
        if not confirmed():
            return False
        pages = [deals[i:i + payload.PAGE] for i in range(0, len(deals), payload.PAGE)] or [[]]
        end = max(server_now or 0, newest, start)
        for index, page in enumerate(pages):
            complete = index == len(pages) - 1
            last = max((int(datetime.strptime(d["time"], "%Y.%m.%d %H:%M:%S").replace(tzinfo=timezone.utc).timestamp()) for d in page), default=start)
            history = {"from": payload.wall(start), "to": payload.wall(end if complete else last), "complete": complete}
            answer = self.send(run, payload.batch(0, now, ident, terminal, account, positions, orders, page, history))
            if answer is None or not self.accept(run, answer, now):
                return False
            if complete:
                state.backfill_done = True
                state.cursor = max(state.cursor, end)
                state.save()
        run.full = False
        run.next_deals = now + DEALS_FORCE
        return True

    def send(self, run: AccountRun, message: dict) -> Answer | None:
        state = run.state
        token = state.device_token()
        if not token:
            self.set(run, "revoked", "This account's authorization is missing. Connect it again.")
            return None
        state.seq += 1
        state.save()  # saved before sending, so a restart never reuses a sequence number
        message["seq"] = state.seq
        # P2J-R1: the broker's own price precision of symbols not yet reported in this session (only digits MT5 reported).
        fresh = sorted(s for s in self.reader._known if s not in run.digits_sent)[:payload.PAGE]
        if fresh:
            message["symbols"] = [{"symbol": s, "digits": self.reader._digits[s]} for s in fresh]
        answer = self.client.sync(token, message)
        if fresh and answer.ok:
            run.digits_sent.update(fresh)
        return answer

    def accept(self, run: AccountRun, answer: Answer, now: float) -> bool:
        state = run.state
        if not answer.ok:
            log.warning("account %s: TradeAxis answered %s %s", mask(state.login), answer.status, answer.body.get("code", ""))
        if answer.ok:
            run.failures, run.last_sent, run.last_success = 0, now, now
            state.extra["lastSuccess"] = int(now)  # written with the next saved sequence number; shown after a restart
            if answer.body.get("syncRequested"):
                run.full = True
            switches = answer.body.get("capture")
            if isinstance(switches, dict):  # P2J-R1: exactly what the owner consented to for this account
                run.capture.entry, run.capture.exit = switches.get("entry") is True, switches.get("exit") is True
                run.capture_known = True
            if not state.paused:
                run.pause_sent = False  # the server ends a pause with any accepted message
            return True
        if answer.status == 401:
            state.token = ""
            state.save()
            run.status, run.detail = "revoked", f"Disconnected in TradeAxis ({answer.error}) Connect the account again to resume."
            self.emit(run)
            self.runs.pop(state.key, None)
            return False
        if answer.status == 409 and answer.body.get("code") == "sequence":
            state.seq += 1000  # a restored older state file: move past the server's last accepted number
            state.save()
        self.fail(run, now, answer.error if answer.status else "TradeAxis is unreachable. Retrying.")
        return False

    # ---------- P2J-R1: pause reporting and screenshots ----------

    def report_pause(self, run: AccountRun, now: float) -> None:
        """Tells TradeAxis that the owner paused or resumed this account, so the web shows Paused instead of Offline. Retried every 30 s."""
        if run.pause_sent == run.state.paused or now < run.pause_next:
            return
        if run.pause_sent is None and not run.state.paused:
            return  # never paused in this session: the next accepted message says enough
        token = run.state.device_token()
        if not token:
            return
        answer = self.client.state(token, run.state.paused, None)
        if answer.ok:
            run.pause_sent = run.state.paused
        else:
            run.pause_next = now + 30

    def screenshots(self, run: AccountRun, info: Any, now: float) -> None:
        """Control file, manifest intake and at most one upload for the signed-in account. Never blocks synchronization: errors here are
        shown as the screenshot status and retried."""
        link, cs = self.link, run.capture
        if link is None:
            return
        login, server = str(int(info.login)), str(info.server)
        # MT5's own ACCOUNT_TRADE_EXPERT: False when the broker disabled Expert Advisors for this account. Then the capture component is never
        # enabled for it, whatever TradeAxis answered (unknown counts as not disabled; the owner's broker confirmation still applies).
        permitted = getattr(info, "trade_expert", True) is not False
        on = (cs.entry or cs.exit) and not run.state.paused and permitted
        token = run.state.device_token()
        result = None
        try:
            cs.last_control = link.control(login, cs.entry and on, cs.exit and on, now, force=(cs.reported is None), last=cs.last_control)
            link.intake(run.state.key, login, server, now)
            if (run.capture_known and not (cs.entry or cs.exit)) or not permitted:
                link.drop_all(run.state.key)  # consent off or revoked, or EAs not permitted: nothing waiting is uploaded
            elif token and on:
                result = link.upload_one(run.state.key, token, login, server, now)
            stable = "not_permitted" if not permitted else "disabled" if not (cs.entry or cs.exit) else "not_installed" if not installed(link.data_path) else (
                "ready" if link.heartbeat(login, now) else "unavailable")
        except Exception as error:  # screenshots never stop synchronization: shown as the status and retried
            log.warning("screenshots for %s: %s", mask(run.state.login), type(error).__name__)
            stable, result = "failed", ("failed", f"Screenshot files could not be handled ({type(error).__name__}).")
        if result is not None:
            cs.last_event = now
            cs.status, cs.detail = result
        elif now - cs.last_event > 60 or stable in ("disabled", "not_installed", "not_permitted"):
            cs.status = stable
            cs.detail = {
                "disabled": "Automatic screenshots are off for this account in TradeAxis.",
                "not_installed": "Install the screenshot component: More > Install the screenshot component in this window.",
                "unavailable": "TradeAxis Capture is not running in MT5. Attach it to any chart.",
                "ready": "Ready: entry and exit charts are captured after each deal.",
                "failed": cs.detail,
                "not_permitted": "MT5 reports that the broker disabled Expert Advisors for this account, so automatic screenshots are not "
                                 "available. Use manual upload in the TradeAxis journal. Synchronization continues.",
            }.get(stable, "")
        if token and stable != cs.reported and stable in ("disabled", "not_installed", "ready", "unavailable", "failed", "not_permitted") and now >= cs.backoff:
            answer = self.client.state(token, None, stable)
            if answer.ok:
                cs.reported = stable
            else:
                cs.backoff = now + 60

    def fail(self, run: AccountRun, now: float, detail: str) -> None:
        run.failures = min(run.failures + 1, 6)
        run.next_try = now + min(600, 15 * 2 ** run.failures) + random.uniform(0, 15)  # exponential backoff with jitter, at most 10 min
        run.full = True
        self.set(run, "failed" if run.failures > 1 else "retrying", detail)

    def run_forever(self, commands: "queue.Queue | Any") -> None:
        import multiprocessing
        parent = multiprocessing.parent_process()
        while not self.stopped:
            if parent is not None and not parent.is_alive():
                break  # the app was closed or killed: never keep reading MT5 without it
            try:
                while True:
                    item = commands.get_nowait()
                    self.command(*item)
            except queue.Empty:
                pass
            except (EOFError, OSError):
                break
            self.nudged = False
            self.step()
            until = time.monotonic() + 1
            while not self.nudged and time.monotonic() < until:
                self.live()
                time.sleep(0.25)
        self.reader.detach()


def run_terminal(path: str, keys: list[str], settings: Settings, commands: Any, statuses: Any) -> None:
    """Process entry point (multiprocessing)."""
    log_setup()
    log.info("worker for %s starting with %d account(s)", path, len(keys))
    try:
        worker = TerminalWorker(path, keys, settings, report=statuses.put)
        log.info("worker for %s serves %d authorized account(s)", path, len(worker.runs))
        worker.run_forever(commands)
    except Exception:
        log.exception("worker for %s stopped", path)
        raise
    log.info("worker for %s stopped", path)


def probe(path: str, results: Any) -> None:
    """Process entry point: which account the running terminal at `path` is signed in to. Read-only; detaches afterwards."""
    log_setup()
    out: dict = {"path": path}
    try:
        if same_path(path) not in {same_path(p) for p in running_paths()}:
            out["error"] = "MT5 is not running."
        else:
            reader = Reader(ReadOnlyMT5(), path)
            if not reader.attach():
                out["error"] = "MT5 did not answer. Make sure it finished starting."
            else:
                try:
                    info, term = reader.account(), reader.terminal()
                    if info is None:
                        out["error"] = "MT5 is not signed in to an account."
                    else:
                        out["identity"] = payload.identity(info)
                        out["offsetMinutes"] = reader.offset([p["symbol"] for p in reader.positions()], time.time())
                        out["terminal"] = payload.terminal_state(term, out["offsetMinutes"])
                        out["name"] = str(getattr(term, "name", "") or "")
                        out["pythonTradingDisabled"] = bool(getattr(term, "tradeapi_disabled", False))
                        out["brokerConnected"] = bool(term.connected)
                        out["accountName"] = str(getattr(info, "name", "") or "")
                finally:
                    reader.detach()
    except Exception as error:  # the MetaTrader5 package missing or failing: reported, never raised into the app
        out["error"] = f"Could not read MT5 ({type(error).__name__})."
    results.put(out)
