"""Protocol v1 messages, built exactly as the MT5 Expert Advisor builds them (public/connector/TradeAxisConnector.mq5).

Pure functions over the MetaTrader5 package's records, so they are tested without a terminal. Amounts are exact decimal text, never
binary floats; times are MT5 server wall times ("YYYY.MM.DD HH:MM:SS"), never converted here: the server converts them with the broker
zone the owner confirmed. Unknown values are None (JSON null), never guessed.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

PROTOCOL = 1
PAGE = 1000  # deals per message (server LIMITS.deals)

DEAL_TYPES = {
    0: "buy", 1: "sell", 2: "balance", 3: "credit", 4: "charge", 5: "correction", 6: "bonus", 7: "commission", 8: "commission_daily",
    9: "commission_monthly", 10: "agent_commission_daily", 11: "agent_commission_monthly", 12: "interest", 13: "buy_canceled",
    14: "sell_canceled", 15: "dividend", 16: "dividend_franked", 17: "tax",
}
DEAL_ENTRIES = {0: "in", 1: "out", 2: "inout", 3: "outby"}
# 10 = DEAL_REASON_CORPORATE_ACTION in MQL5; the Python package does not name it.
DEAL_REASONS = {0: "client", 1: "mobile", 2: "web", 3: "expert", 4: "sl", 5: "tp", 6: "so", 7: "rollover", 8: "vmargin", 9: "split",
                10: "corporate_action"}
ORDER_TYPES = {2: "buy_limit", 3: "sell_limit", 4: "buy_stop", 5: "sell_stop", 6: "buy_stop_limit", 7: "sell_stop_limit"}
ORDER_STATES = {0: "started", 1: "placed", 3: "partial", 7: "request_add", 8: "request_modify", 9: "request_cancel"}
TRADE_MODES = {0: "demo", 1: "contest", 2: "real"}
MARGIN_MODES = {0: "netting", 1: "exchange", 2: "hedging"}


def num(value: float, digits: int) -> str:
    """DoubleToString(value, digits) without trailing zeros, as the EA's Num()."""
    text = f"{value:.{max(0, min(digits, 8))}f}"
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


def money(value: float) -> str:
    """DoubleToString(value, 2). MT5 money is already in account currency cents."""
    text = f"{value:.2f}"
    return "0.00" if text == "-0.00" else text


def level(value: float | None, digits: int) -> str | None:
    """A stop or target level; MT5 reports "none" as 0."""
    return num(value, digits) if value and value > 0 else None


def wall(seconds: int) -> str:
    """An MT5 time (seconds, server wall clock written as if it were UTC) as MT5 prints it."""
    return datetime.fromtimestamp(int(seconds), timezone.utc).strftime("%Y.%m.%d %H:%M:%S")


def iso_now(now: float) -> str:
    return datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def identity(account: Any) -> dict:
    return {
        "login": str(int(account.login)),
        "server": str(account.server),
        "company": str(account.company or ""),
        "currency": str(account.currency),
        "tradeMode": TRADE_MODES.get(int(account.trade_mode), "real"),
        "marginMode": MARGIN_MODES.get(int(account.margin_mode), "exchange"),
    }


def terminal_state(terminal: Any, offset_minutes: int | None) -> dict:
    return {"build": int(terminal.build), "connected": bool(terminal.connected), "offsetMinutes": offset_minutes}


def account_state(account: Any) -> dict:
    return {
        "balance": money(account.balance), "equity": money(account.equity), "profit": money(account.profit), "margin": money(account.margin),
        "freeMargin": money(account.margin_free), "marginLevel": money(account.margin_level) if account.margin > 0 else None,
        "credit": money(account.credit),
    }


def position(p: Any, digits: int) -> dict:
    return {
        "ticket": str(int(p.identifier)), "symbol": p.symbol, "type": "buy" if int(p.type) == 0 else "sell", "volume": num(p.volume, 8),
        "priceOpen": num(p.price_open, digits), "time": wall(p.time), "priceCurrent": num(p.price_current, digits),
        "sl": level(p.sl, digits), "tp": level(p.tp, digits), "profit": money(p.profit), "swap": money(p.swap),
    }


def order(o: Any, digits: int) -> dict | None:
    """A pending order; market orders in execution and close-by orders are not pending orders (None)."""
    kind, state = ORDER_TYPES.get(int(o.type)), ORDER_STATES.get(int(o.state))
    if not kind or not state:
        return None
    return {
        "ticket": str(int(o.ticket)), "symbol": o.symbol, "type": kind, "volume": num(o.volume_current, 8), "price": num(o.price_open, digits),
        "stopLimit": level(o.price_stoplimit, digits), "sl": level(o.sl, digits), "tp": level(o.tp, digits), "state": state,
        "time": wall(o.time_setup), "expiration": wall(o.time_expiration) if o.time_expiration and o.time_expiration > 0 else None,
    }


def deal(d: Any, digits: int, sl: float | None = None, tp: float | None = None, risk: str | None = None, reward: str | None = None) -> dict | None:
    """One history deal. `sl`/`tp` are the opening order's levels (entry deals only); `risk`/`reward` from planned_money()."""
    kind = DEAL_TYPES.get(int(d.type))
    if not kind:
        return None
    trade = kind in ("buy", "sell")
    reason = DEAL_REASONS.get(int(d.reason))
    return {
        "ticket": str(int(d.ticket)), "order": str(int(d.order)) if d.order > 0 else None,
        "position": str(int(d.position_id)) if d.position_id > 0 else None, "time": wall(d.time), "type": kind,
        "entry": DEAL_ENTRIES.get(int(d.entry), "outby") if trade else None, "symbol": d.symbol if trade else None,
        "volume": num(d.volume, 8), "price": num(d.price, digits), "profit": money(d.profit), "commission": money(d.commission),
        "swap": money(d.swap), "fee": money(d.fee), "sl": level(sl, digits), "tp": level(tp, digits), "reason": reason,
        "riskMoney": risk, "rewardMoney": reward,
    }


def planned_money(mt5: Any, symbol: str, deal_type: int, volume: float, price: float, target: float | None, when: int,
                  same_currency: bool, server_now: int | None) -> str | None:
    """MT5's own money to the order's stop or target (OrderCalcProfit), only when reliable: the symbol's profit currency is the account
    currency (no conversion rate involved), or the deal happened in the last 2 minutes (today's rate is the entry rate). As the EA."""
    if not target or target <= 0:
        return None
    if not same_currency and (server_now is None or server_now - when > 120):
        return None
    result = mt5.order_calc_profit(0 if deal_type == 0 else 1, symbol, volume, price, target)
    if result is None:
        return None
    result = abs(result)
    return money(result) if result >= 0.01 else None


def batch(seq: int, now: float, ident: dict, term: dict, account: dict | None, positions: list | None = None, orders: list | None = None,
          deals: list | None = None, history: dict | None = None) -> dict:
    message = {"v": PROTOCOL, "batchId": str(uuid.uuid4()), "seq": seq, "sentAt": iso_now(now), "identity": ident, "terminal": term,
               "account": account, "deals": deals or []}
    if positions is not None:
        message["positions"] = positions
    if orders is not None:
        message["orders"] = orders
    if history is not None:
        message["history"] = history
    return message
