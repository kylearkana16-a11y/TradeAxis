"""Settings and per-account state in %LOCALAPPDATA%\\TradeAxis Connector (never in the MT5 folders, never in the install folder).

Device tokens are encrypted with Windows DPAPI for the current Windows user (CryptProtectData), so another user of the PC, or a copy of the
files on another PC, cannot use them. Files are written atomically (temporary file + replace), so a crash never leaves half a state.
No broker password, browser password or TradeAxis password is ever stored: the connector never has one.
"""

from __future__ import annotations

import base64
import ctypes
import json
import os
import re
import sys
import tempfile
import time
from ctypes import wintypes
from dataclasses import asdict, dataclass, field
from pathlib import Path

ENTROPY = b"TradeAxis Connector device token v1"


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _blob(data: bytes) -> _Blob:
    buffer = ctypes.create_string_buffer(data, len(data))
    return _Blob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)))


def protect(secret: str) -> str:
    if sys.platform != "win32":  # tests on CI runners only; the app is Windows-only
        return "plain:" + base64.b64encode(secret.encode()).decode()
    out = _Blob()
    if not ctypes.windll.crypt32.CryptProtectData(ctypes.byref(_blob(secret.encode())), "TradeAxis", ctypes.byref(_blob(ENTROPY)), None, None,
                                                  0x1, ctypes.byref(out)):  # CRYPTPROTECT_UI_FORBIDDEN
        raise OSError("Windows could not protect the device token.")
    try:
        return "dpapi:" + base64.b64encode(ctypes.string_at(out.pbData, out.cbData)).decode()
    finally:
        ctypes.windll.kernel32.LocalFree(out.pbData)


def unprotect(stored: str) -> str | None:
    if not stored:
        return None
    if stored.startswith("plain:") and sys.platform != "win32":
        return base64.b64decode(stored[6:]).decode()
    if not stored.startswith("dpapi:") or sys.platform != "win32":
        return None
    out = _Blob()
    if not ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(_blob(base64.b64decode(stored[6:]))), None, ctypes.byref(_blob(ENTROPY)), None,
                                                    None, 0x1, ctypes.byref(out)):
        return None  # another Windows user, another PC, or damaged: the account must be authorized again
    try:
        return ctypes.string_at(out.pbData, out.cbData).decode()
    finally:
        ctypes.windll.kernel32.LocalFree(out.pbData)


def home() -> Path:
    base = os.environ.get("TRADEAXIS_CONNECTOR_HOME") or os.path.join(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir(), "TradeAxis Connector")
    path = Path(base)
    (path / "accounts").mkdir(parents=True, exist_ok=True)
    return path


def write_json(path: Path, value: dict) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f, indent=1)
        f.flush()
        os.fsync(f.fileno())
    # Windows refuses to replace a file while another process has it open (the window reads the states every second, antivirus scans them):
    # that is over within milliseconds, so the checkpoint is saved by trying again instead of failing the synchronization.
    for attempt in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(0.05)


def read_json(path: Path) -> dict | None:
    try:
        with open(path, encoding="utf-8") as f:
            value = json.load(f)
        return value if isinstance(value, dict) else None
    except (OSError, ValueError):
        return None


INTERVALS = {"positions": (2, 10), "account": (5, 30)}


@dataclass
class Settings:
    server_url: str = "http://localhost:3000"
    start_with_windows: bool = False
    auto_reconnect: bool = True
    positions_seconds: int = 3
    account_seconds: int = 10
    low_resource: bool = False
    theme: str = "dark"  # P2J-R2: "dark" (as TradeAxis) or "light"
    # Screenshots are configured in TradeAxis only (account page > Connection). This old field stays off, whatever a settings file says.
    screenshots: bool = False

    def bounded(self) -> "Settings":
        lo, hi = INTERVALS["positions"]
        self.positions_seconds = max(lo, min(hi, int(self.positions_seconds)))
        lo, hi = INTERVALS["account"]
        self.account_seconds = max(lo, min(hi, int(self.account_seconds)))
        self.screenshots = False
        self.theme = "light" if self.theme == "light" else "dark"
        return self

    @property
    def cadence(self) -> tuple[int, int]:
        """(positions, account) seconds; low-resource mode reports every 10 and 30 seconds."""
        return (10, 30) if self.low_resource else (self.positions_seconds, self.account_seconds)


def valid_server(url: str) -> bool:
    """https:// anywhere, or plain http only to this PC (the owner's local TradeAxis), as the EA allows."""
    return bool(re.fullmatch(r"https://[A-Za-z0-9.-]+(:\d{1,5})?", url) or re.fullmatch(r"http://(localhost|127\.0\.0\.1)(:\d{1,5})?", url))


def load_settings() -> Settings:
    raw = read_json(home() / "settings.json") or {}
    known = {k: v for k, v in raw.items() if k in Settings.__dataclass_fields__}
    settings = Settings(**known).bounded()
    if not valid_server(settings.server_url):
        settings.server_url = Settings.server_url
    return settings


def save_settings(settings: Settings) -> None:
    write_json(home() / "settings.json", asdict(settings.bounded()))


def server_key(server: str) -> str:
    return re.sub(r"[^a-z0-9]", "", server.lower())


def account_key(login: str, server: str) -> str:
    return f"{login}@{server_key(server)}"


@dataclass
class AccountState:
    login: str
    server: str
    currency: str
    terminal_path: str
    label: str = ""
    environment: str = ""
    company: str = ""
    trade_mode: str = ""
    token: str = ""  # DPAPI-protected
    seq: int = 0
    cursor: int = 0  # newest deal time confirmed, MT5 server seconds
    backfill_done: bool = False
    paused: bool = False
    server_url: str = ""
    authorized_at: float = 0.0
    account_id: str = ""  # P2J-R2: the account's id in TradeAxis, for the "Open in TradeAxis" link only
    awaiting: bool = False  # P2J-R2: authorized by a connection code; its first synchronization waits for "Sync This Account"
    extra: dict = field(default_factory=dict)

    @property
    def key(self) -> str:
        return account_key(self.login, self.server)

    def path(self) -> Path:
        return home() / "accounts" / (re.sub(r"[^A-Za-z0-9@_-]", "_", self.key) + ".json")

    def save(self) -> None:
        write_json(self.path(), asdict(self))

    def device_token(self) -> str | None:
        return unprotect(self.token)


def load_accounts() -> list[AccountState]:
    out = []
    for path in sorted((home() / "accounts").glob("*.json")):
        raw = read_json(path)
        if not raw:
            continue
        try:
            out.append(AccountState(**{k: v for k, v in raw.items() if k in AccountState.__dataclass_fields__}))
        except TypeError:
            continue
    return out


def adopt_state(value: dict) -> AccountState:
    """Saves the state a connection code gave an account, replacing the earlier one. The token in it is already protected."""
    state = AccountState(**{k: v for k, v in value.items() if k in AccountState.__dataclass_fields__})
    state.save()
    return state


def load_account(key: str) -> AccountState | None:
    return next((a for a in load_accounts() if a.key == key), None)


def forget_account(state: AccountState) -> None:
    try:
        state.path().unlink()
    except FileNotFoundError:
        pass


def mask(login: str) -> str:
    return "••••" + login[-4:] if len(login) > 4 else login
