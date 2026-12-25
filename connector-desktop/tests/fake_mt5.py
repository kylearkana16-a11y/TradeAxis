"""A stand-in for the MetaTrader5 package: the same record fields as the real package (checked against MetaTrader5 5.0.6231), synthetic values."""

from __future__ import annotations

from collections import namedtuple
from datetime import datetime
from types import ModuleType

Account = namedtuple("Account", "login server company currency trade_mode margin_mode balance equity profit margin margin_free margin_level credit name")
TerminalInfo = namedtuple("TerminalInfo", "build connected name tradeapi_disabled path")
Position = namedtuple("Position", "ticket identifier symbol type volume price_open time price_current sl tp profit swap")
Order = namedtuple("Order", "ticket symbol type state volume_current price_open price_stoplimit sl tp time_setup time_expiration")
Deal = namedtuple("Deal", "ticket order position_id time type entry reason symbol volume price profit commission swap fee")
HistoryOrder = namedtuple("HistoryOrder", "ticket sl tp")
SymbolInfo = namedtuple("SymbolInfo", "name digits currency_profit select")
Tick = namedtuple("Tick", "time bid ask")


def account(login=50001, server="Synthetic-Demo", currency="USD", **over):
    base = dict(login=login, server=server, company="Synthetic Broker Ltd", currency=currency, trade_mode=0, margin_mode=2, balance=50000.0,
                equity=50000.0, profit=0.0, margin=0.0, margin_free=50000.0, margin_level=0.0, credit=0.0, name="Synthetic Trader")
    base.update(over)
    return Account(**base)


class FakeMT5(ModuleType):
    def __init__(self, acct=None):
        super().__init__("MetaTrader5")
        self.acct = acct or account()
        self.term = TerminalInfo(build=5100, connected=True, name="Synthetic MT5", tradeapi_disabled=False, path="C:/MT5")
        self.positions: list = []
        self.orders: list = []
        self.deals: list = []
        self.history_orders: list = []
        self.symbols = {"EURUSD": SymbolInfo("EURUSD", 5, "USD", True), "XAUUSD": SymbolInfo("XAUUSD", 2, "USD", True),
                        "EURGBP": SymbolInfo("EURGBP", 5, "GBP", True)}
        self.tick_time: int | None = None
        self.calls: list[str] = []
        self.initialized = False
        self.fail_account = False
        self.switch_after_read = None  # an Account to sign in after the next positions read (account switch mid-read)
        self.order_send = lambda *a, **k: "TRADED"
        self.order_check = lambda *a, **k: "CHECKED"
        self.login = lambda *a, **k: True
        self.symbol_select = lambda *a, **k: True

    def Buy(self, *a, **k):  # noqa: N802 - as the package; calls order_send like the real helper
        return self.order_send()

    def initialize(self, *args, **kwargs):
        self.calls.append(f"initialize:{len(args)}:{sorted(kwargs)}")
        self.initialized = True
        return True

    def shutdown(self):
        self.initialized = False

    def last_error(self):
        return (1, "ok")

    def version(self):
        return (500, 5100, "")

    def account_info(self):
        if self.fail_account:
            raise RuntimeError("terminal froze")
        return self.acct

    def terminal_info(self):
        return self.term

    def positions_get(self):
        if self.switch_after_read is not None:
            self.acct, self.switch_after_read = self.switch_after_read, None
        return tuple(self.positions)

    def orders_get(self):
        return tuple(self.orders)

    def _window(self, a: datetime, b: datetime):
        return [d for d in self.deals if a.timestamp() <= d.time <= b.timestamp()]

    def history_deals_get(self, date_from, date_to):
        return tuple(self._window(date_from, date_to))

    def history_deals_total(self, date_from, date_to):
        return len(self._window(date_from, date_to))

    def history_orders_get(self, date_from, date_to):
        return tuple(self.history_orders)

    def symbol_info(self, symbol):
        return self.symbols.get(symbol)

    def symbol_info_tick(self, symbol):
        return Tick(self.tick_time, 1.0, 1.0) if self.tick_time else None

    def symbols_get(self):
        return tuple(self.symbols.values())

    def order_calc_profit(self, action, symbol, volume, price_open, price_close):
        # 1 lot EURUSD: $100,000 per 1.0 move; sign as MT5 (loss to a stop is negative)
        move = (price_close - price_open) * (1 if action == 0 else -1)
        return round(move * 100_000 * volume, 2)


class Recorder:
    """Stands in for api.Client: records messages and answers like TradeAxis would."""

    def __init__(self):
        self.messages: list[dict] = []
        self.answers: list = []
        self.revoked: list[str] = []

    def sync(self, token, message):
        from tradeaxis_connector.api import Answer
        self.messages.append(message)
        if self.answers:
            return self.answers.pop(0)
        return Answer(200, {"ok": True, "status": "active", "ack": message["seq"], "backfillDone": True, "poll": 60})

    def revoke(self, token):
        from tradeaxis_connector.api import Answer
        self.revoked.append(token)
        return Answer(200, {"ok": True})

    # P2J-R1
    states: list = []
    captures: list = []
    uploads: list = []
    capture_answers: list = []

    def state(self, token, paused, capture_status):
        from tradeaxis_connector.api import Answer
        self.states = [*self.states, (paused, capture_status)]
        return Answer(200, {"ok": True, "paused": bool(paused), "capture": {"entry": False, "exit": False}})

    def capture(self, token, body):
        from tradeaxis_connector.api import Answer
        self.captures = [*self.captures, body]
        if self.capture_answers:
            return self.capture_answers.pop(0)
        return Answer(200, {"ok": True, "captureId": "00000000-0000-4000-8000-000000000001", "uploadTicket": "taup_" + "b" * 43})

    def capture_upload(self, token, capture_id, ticket, data):
        from tradeaxis_connector.api import Answer
        self.uploads = [*self.uploads, (capture_id, ticket, data)]
        return Answer(200, {"ok": True, "status": "received"})
