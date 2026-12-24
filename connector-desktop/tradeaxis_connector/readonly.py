"""Reporting-only access to the MetaTrader5 Python package.

The package itself is NOT read-only: it can send, check and close orders (order_send, order_check, Buy, Sell, Close), sign a terminal in to
another account (login) and change the Market Watch (symbol_select). TradeAxis Connector enforces reporting-only behaviour itself:

1. Only the functions in READ are reachable through ReadOnlyMT5; anything else raises.
2. On import, every trading, account-switching and terminal-changing function of the package is replaced with one that raises, so not even
   the package's own helpers (Buy/Sell/Close call order_send) can trade from this process.
3. initialize() is called with the terminal path only: never a login, password or server, so it attaches to the account the owner already
   signed in to and never switches it.
4. tests/test_readonly.py scans the connector's source for any call of the blocked names.
"""

from __future__ import annotations

import importlib
from types import ModuleType
from typing import Any

READ = frozenset({
    "initialize", "shutdown", "last_error", "version", "account_info", "terminal_info", "positions_get", "positions_total", "orders_get",
    "orders_total", "history_deals_get", "history_deals_total", "history_orders_get", "symbol_info", "symbol_info_tick", "symbols_get",
    "order_calc_profit",
})
BLOCKED = frozenset({
    "order_send", "order_check", "Buy", "Sell", "Close", "_RawOrder", "login", "symbol_select", "market_book_add", "market_book_get",
    "market_book_release", "order_calc_margin",
})


class ReportingOnly(RuntimeError):
    pass


def _blocked(name: str):
    def refuse(*_args: Any, **_kwargs: Any):
        raise ReportingOnly(f"MetaTrader5.{name} is disabled: TradeAxis Connector is reporting-only and never trades or switches accounts.")
    refuse.__name__ = f"blocked_{name}"
    return refuse


def neutralize(module: ModuleType) -> ModuleType:
    for name in BLOCKED:
        if hasattr(module, name):
            setattr(module, name, _blocked(name))
    return module


class ReadOnlyMT5:
    """The only way the connector reaches MT5."""

    def __init__(self, module: ModuleType | None = None):
        self._m = neutralize(module if module is not None else importlib.import_module("MetaTrader5"))

    def attach(self, path: str, timeout_ms: int = 20_000) -> bool:
        """Attaches to the running terminal at `path`, signed in as it is. No credentials, ever."""
        return bool(self._m.initialize(path=path, timeout=timeout_ms))

    def __getattr__(self, name: str) -> Any:
        if name == "initialize":
            raise ReportingOnly("Use attach(path): initialize with credentials is never allowed.")
        if name in READ:
            return getattr(self._m, name)
        raise ReportingOnly(f"MetaTrader5.{name} is not available: TradeAxis Connector is reporting-only.")
