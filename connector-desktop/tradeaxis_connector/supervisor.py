"""The connector's manager process: one worker process per MT5 terminal, detection probes, browser authorization and disconnects.

Concurrency is bounded: at most MAX_TERMINALS worker processes and MAX_PROBES probes at once. A worker that dies is restarted with backoff;
the others keep running. Every account is independent: its own token, sequence, cursor, retries and status.
"""

from __future__ import annotations

import base64
import hashlib
import json
import multiprocessing
import os
import platform
import queue
import secrets
import time
import urllib.parse
import webbrowser
from dataclasses import dataclass, field
from typing import Any

from .api import Client
from .detect import Terminal, terminals
from .store import AccountState, Settings, account_key, forget_account, load_accounts, protect
from .worker import probe, run_terminal, same_path

MAX_TERMINALS = 8  # measured on the test PC; see docs/backend/desktop-connector.md "Resources"
MAX_PROBES = 4
CLAIM_MINUTES = 10


@dataclass
class Worker:
    path: str
    process: Any
    commands: Any
    keys: set[str]
    started: float
    restarts: int = 0


@dataclass
class Detected:
    terminal: Terminal
    identity: dict | None = None
    offset: int | None = None
    terminal_state: dict | None = None
    error: str = ""
    python_trading_disabled: bool | None = None
    connected_key: str | None = None

    @property
    def key(self) -> str | None:
        return account_key(self.identity["login"], self.identity["server"]) if self.identity else None


class Supervisor:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.ctx = multiprocessing.get_context("spawn")
        self.statuses = self.ctx.Queue()
        self.workers: dict[str, Worker] = {}
        self.status: dict[str, dict] = {}
        self.signed_in: dict[str, dict] = {}  # terminal key -> identity its worker sees signed in
        self.client = Client(settings.server_url)

    # ---------- workers ----------

    def start(self) -> None:
        groups: dict[str, list[str]] = {}
        for state in load_accounts():
            if state.device_token():
                groups.setdefault(same_path(state.terminal_path), []).append(state.key)
                self.status.setdefault(state.key, {"key": state.key, "status": "waiting", "detail": "Starting.", "label": state.label,
                                                   "login": state.login, "server": state.server, "company": state.company,
                                                   "environment": state.environment, "currency": state.currency, "paused": state.paused})
            else:
                self.status[state.key] = {"key": state.key, "status": "revoked", "detail": "Not authorized. Connect it again.",
                                          "label": state.label, "login": state.login, "server": state.server, "currency": state.currency}
        for path, keys in groups.items():
            state = next(s for s in load_accounts() if s.key == keys[0])
            self.ensure(state.terminal_path, keys)

    def ensure(self, path: str, keys: list[str]) -> None:
        tkey = same_path(path)
        worker = self.workers.get(tkey)
        if worker and worker.process.is_alive():
            for key in keys:
                if key not in worker.keys:
                    worker.keys.add(key)
                    worker.commands.put(("add", key, None))
            return
        if len(self.workers) >= MAX_TERMINALS and tkey not in self.workers:
            for key in keys:
                self.status[key] = {**self.status.get(key, {}), "key": key, "status": "failed",
                                    "detail": f"At most {MAX_TERMINALS} terminals run at once on this PC."}
            return
        commands = self.ctx.Queue()
        process = self.ctx.Process(target=run_terminal, args=(path, list(keys), self.settings, commands, self.statuses), daemon=True,
                                   name=f"terminal:{os.path.basename(os.path.dirname(path))}")
        process.start()
        restarts = worker.restarts + 1 if worker else 0
        self.workers[tkey] = Worker(path, process, commands, set(keys), time.time(), restarts)

    def poll(self) -> None:
        """Drains worker statuses and restarts a worker that died (backoff: 5 s doubling to 5 min)."""
        while True:
            try:
                item = self.statuses.get_nowait()
            except (queue.Empty, OSError, EOFError):
                break
            if isinstance(item, dict) and item.get("terminalPath"):
                self.signed_in[same_path(item["terminalPath"])] = item
            elif isinstance(item, dict) and item.get("key"):
                self.status[item["key"]] = {**self.status.get(item["key"], {}), **item}
        for tkey, worker in list(self.workers.items()):
            if not worker.process.is_alive() and worker.keys:
                delay = min(300, 5 * 2 ** min(worker.restarts, 6))
                wait = int(worker.started + delay - time.time())
                for key in worker.keys:
                    if wait > 0:
                        self.status[key] = {**self.status.get(key, {}), "status": "failed",
                                            "detail": f"This terminal's synchronization stopped unexpectedly (details in Help › logs). Restarting in {wait} s."}
                if wait <= 0:
                    for key in worker.keys:
                        self.status[key] = {**self.status.get(key, {}), "status": "retrying", "detail": "Restarting this terminal's synchronization."}
                    self.ensure(worker.path, list(worker.keys))

    def command(self, key: str, name: str) -> None:
        for worker in self.workers.values():
            if key in worker.keys and worker.process.is_alive():
                worker.commands.put((name, key, None))

    def all(self, name: str) -> None:
        for worker in self.workers.values():
            for key in worker.keys:
                worker.commands.put((name, key, None))

    def apply_settings(self, settings: Settings) -> None:
        self.settings = settings
        self.client = Client(settings.server_url)
        for worker in self.workers.values():
            worker.commands.put(("settings", None, settings))

    def stop(self) -> None:
        """Asks every worker to stop: it finishes its step, its checkpoint is already on disk (saved before each send), and it detaches from
        MT5. One still busy after 8 s is ended; only this connector's own processes are ever touched, never a terminal."""
        for worker in self.workers.values():
            try:
                worker.commands.put(("stop", None, None))
            except (OSError, ValueError):
                pass
        deadline = time.time() + 8
        for worker in self.workers.values():
            worker.process.join(max(0.1, deadline - time.time()))
            if worker.process.is_alive():
                worker.process.terminate()
        self.workers.clear()

    # ---------- detection ----------

    def detect(self, timeout: float = 45) -> list[Detected]:
        """Every MT5 terminal on this PC, and for each running one the account it is signed in to (asked from the terminal, read-only).
        Terminals already served by a worker are not probed again: their worker reports the signed-in account."""
        found = [Detected(t) for t in terminals()]
        busy = {same_path(w.path) for w in self.workers.values() if w.process.is_alive()}
        pending: dict[str, Detected] = {}
        results = self.ctx.Queue()
        processes = []
        for item in found:
            if not item.terminal.running:
                item.error = "Not running. Open this MT5 and sign in, then scan again."
                continue
            if item.terminal.key in busy:
                # Its worker is attached: use what the worker sees instead of attaching a second process to the same terminal.
                seen = self.signed_in.get(item.terminal.key)
                if seen:
                    item.identity, item.offset = seen["signedIn"], seen.get("offsetMinutes")
                    item.terminal_state = seen.get("terminal")
                else:
                    item.error = "This terminal is starting or not signed in. Scan again in a moment."
                continue
            pending[item.terminal.key] = item
        queue_ = list(pending.values())
        started = time.time()
        while (queue_ or processes) and time.time() - started < timeout:
            while queue_ and len(processes) < MAX_PROBES:
                item = queue_.pop(0)
                p = self.ctx.Process(target=probe, args=(item.terminal.path, results), daemon=True)
                p.start()
                processes.append(p)
            try:
                out = results.get(timeout=0.5)
                item = pending.get(same_path(out["path"]))
                if item:
                    item.identity = out.get("identity")
                    item.offset = out.get("offsetMinutes")
                    item.terminal_state = out.get("terminal")
                    item.error = out.get("error", "")
                    item.python_trading_disabled = out.get("pythonTradingDisabled")
            except queue.Empty:
                pass
            processes = [p for p in processes if p.is_alive()]
        for p in processes:
            p.terminate()
        for item in pending.values():
            if not item.identity and not item.error:
                item.error = "MT5 did not answer in time. Make sure it finished starting, then scan again."
        connected = {s.key for s in load_accounts() if s.device_token()}
        for item in found:
            if item.key and item.key in connected:
                item.connected_key = item.key
        return found

    # ---------- disconnect ----------

    def disconnect(self, key: str) -> str:
        """Disconnects one account: TradeAxis revokes its token (records stay), the local state is removed."""
        state = next((s for s in load_accounts() if s.key == key), None)
        for worker in self.workers.values():
            if key in worker.keys:
                worker.keys.discard(key)
                worker.commands.put(("remove", key, None))
                if not worker.keys:
                    worker.commands.put(("stop", None, None))
        message = "Disconnected on this PC."
        if state is not None:
            token = state.device_token()
            if token:
                answer = self.client.revoke(token)
                message = "Disconnected. TradeAxis keeps every synchronized record." if answer.ok or answer.status == 401 else (
                    f"Disconnected on this PC, but TradeAxis could not be told ({answer.error}). Revoke it under Accounts > Connections.")
            forget_account(state)
        self.status.pop(key, None)
        return message

    def disconnect_device(self) -> str:
        messages = [self.disconnect(s.key) for s in load_accounts()]
        self.stop()
        return "Every account on this PC is disconnected." if all(m.startswith("Disconnected.") or m == "Disconnected on this PC." for m in messages) else " ".join(set(messages))


@dataclass
class Authorization:
    """One browser authorization (device sign-in) for one or more detected accounts. Only the verifier is secret; it never leaves this
    process except to TradeAxis itself, over the connection the settings name."""

    settings: Settings
    picks: list[Detected]
    verifier: str = field(default_factory=lambda: "tav1_" + base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("="))
    started: float = field(default_factory=time.time)
    done: dict[str, dict] = field(default_factory=dict)

    @property
    def challenge(self) -> str:
        return hashlib.sha256(self.verifier.encode()).hexdigest()

    @property
    def code(self) -> str:
        return f"{self.challenge[:4]}-{self.challenge[4:8]}".upper()

    @property
    def expired(self) -> bool:
        return time.time() - self.started > CLAIM_MINUTES * 60

    def url(self) -> str:
        detected = [{"identity": d.identity, "offsetMinutes": d.offset, "terminal": d.terminal.name[:100]} for d in self.picks if d.identity]
        encoded = base64.urlsafe_b64encode(json.dumps(detected, separators=(",", ":")).encode()).decode().rstrip("=")
        device = (platform.node() or "this PC")[:40]
        return f"{self.settings.server_url}/connector/authorize?c={self.challenge}&a={encoded}&n={urllib.parse.quote(device)}"

    def open(self) -> None:
        webbrowser.open(self.url())

    def poll(self, client: Client) -> list[dict]:
        """Claims what the owner approved so far. Returns the per-terminal answers; saves every newly active account."""
        waiting = [d for d in self.picks if d.identity and d.key not in self.done]
        if not waiting:
            return []
        answer = client.claim(self.verifier, [{"identity": d.identity, "terminal": d.terminal_state or {"build": 1, "connected": True, "offsetMinutes": d.offset}} for d in waiting])
        if not answer.ok:
            return [{"status": "error", "error": answer.error}]
        out = []
        for result in answer.body.get("terminals", []):
            item = next((d for d in waiting if d.identity["login"] == result.get("login") and d.identity["server"] == result.get("server")), None)
            if item is None:
                continue
            if result.get("status") == "active" and result.get("token"):
                account = result.get("account") or {}
                state = AccountState(
                    login=item.identity["login"], server=item.identity["server"], currency=item.identity["currency"], terminal_path=item.terminal.path,
                    label=str(account.get("label", "")), environment=str(account.get("environment", "")), company=item.identity.get("company", ""),
                    trade_mode=item.identity.get("tradeMode", ""), token=protect(result["token"]), server_url=self.settings.server_url,
                    authorized_at=time.time(),
                )
                state.save()
                self.done[item.key] = result | {"token": "<stored>"}
            elif result.get("status") == "refused":
                self.done[item.key] = result
            out.append({k: v for k, v in result.items() if k != "token"})
        return out
