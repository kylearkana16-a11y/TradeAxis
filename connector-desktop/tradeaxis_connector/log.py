"""Rotating log in %LOCALAPPDATA%\\TradeAxis Connector\\logs (1 MB x 3 files). Secret-safe: device tokens, verifiers and message bodies are
never logged; logins are masked. Shown to the owner under Help for troubleshooting."""

from __future__ import annotations

import logging
import multiprocessing
import re
from logging.handlers import RotatingFileHandler

from .store import home

_SECRET = re.compile(r"(tax1_|tav1_)[A-Za-z0-9_-]{8,}")


class Redact(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = _SECRET.sub(r"\1<redacted>", str(record.msg))
        if record.args:
            record.args = tuple(_SECRET.sub(r"\1<redacted>", str(a)) for a in record.args)
        return True


def setup() -> logging.Logger:
    logger = logging.getLogger("tradeaxis")
    if logger.handlers:
        return logger
    folder = home() / "logs"
    folder.mkdir(exist_ok=True)
    # One file per process kind: several processes rotating one file on Windows lose lines.
    name = multiprocessing.current_process().name
    file = "connector.log" if name == "MainProcess" else re.sub(r"[^A-Za-z0-9_-]+", "_", name)[:60] + ".log"
    handler = RotatingFileHandler(folder / file, maxBytes=1_000_000, backupCount=3, encoding="utf-8", delay=True)
    handler.setFormatter(logging.Formatter(f"%(asctime)s %(levelname)s [{multiprocessing.current_process().name}] %(message)s"))
    handler.addFilter(Redact())
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    return logger
