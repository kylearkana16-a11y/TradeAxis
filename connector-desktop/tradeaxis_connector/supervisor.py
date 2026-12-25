"""The connector's manager process: one worker process per MT5 terminal, detection probes, connection codes and disconnects.

P2J-R2: an account belongs to whichever terminal the owner opens it in. While an authorized account is not open anywhere the connector
knows, a worker without accounts watches each other running terminal; as soon as one of them is signed in to an authorized account, that
account is handed to that terminal's worker. The owner switches accounts in MT5; the connector only notices.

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
from dataclasses import asdict, dataclass, field
from typing import Any

from .api import Client
from .detect import Terminal, running_paths, terminals
from .store import AccountState, Settings, account_key, forget_account, load_accounts, protect
from .worker import probe, run_terminal, same_path

MAX_TERMINALS = 8  # measured on the test PC; see docs/backend/desktop-connector.md "Resources"
MAX_PROBES = 4
CLAIM_MINUTES = 10
LOOK_EVERY = 3  # seconds between looks for terminals that opened or closed
WATCH_IDLE = 30  # a watching worker ends this long after every account has its terminal
NOT_OPEN = "Open this account in MT5. The connector notices it by itself and never switches accounts."


@dataclass
class Worker:
    path: str
    process: Any
    commands: Any
    keys: set[str]
    started: float
    restarts: int = 0
    stopping: bool = False
    idle_since: float = 0.0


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
        self.moving: dict[str, tuple[str, float]] = {}  # account key -> (terminal it goes to, since)
        self.forgotten: dict[str, AccountState] = {}  # disconnected, its worker has not confirmed yet
        self.running: dict[str, str] = {}
        self.next_place = 0.0
        self.next_look = 0.0

    # ---------- workers ----------

    def start(self) -> None:
        for state in load_accounts():
            if state.device_token():
                self.status.setdefault(state.key, {**self.about(state), "status": "waiting", "detail": "Starting."})
            else:
                self.status[state.key] = {**self.about(state), "status": "revoked", "detail": "Not authorized. Connect it again."}
        self.place(force=True)

    @staticmethod
    def about(state: AccountState) -> dict:
        return {"key": state.key, "label": state.label, "login": state.login, "server": state.server, "company": state.company,
                "environment": state.environment, "currency": state.currency, "paused": state.paused, "awaiting": state.awaiting}

    def live_workers(self) -> dict[str, Worker]:
        return {k: w for k, w in self.workers.items() if w.process.is_alive() and not w.stopping}

    def ensure(self, path: str, keys: list[str]) -> bool:
        """The worker of the terminal at `path` serves `keys` (none: it only watches who is signed in)."""
        tkey = same_path(path)
        worker = self.workers.get(tkey)
        if worker and worker.process.is_alive():
            if worker.stopping:
                return False  # it ends within a moment; place() asks again
            for key in keys:
                if key not in worker.keys:
                    worker.keys.add(key)
                    worker.commands.put(("add", key, None))
            return True
        if len(self.workers) >= MAX_TERMINALS and tkey not in self.workers:
            watcher = next((w for w in self.workers.values() if not w.keys and not w.stopping), None)
            if watcher and keys:
                self.end(watcher)  # an account's own terminal goes before one that is only watched
            for key in keys:
                self.status[key] = {**self.status.get(key, {}), "key": key, "status": "failed",
                                    "detail": f"At most {MAX_TERMINALS} terminals run at once on this PC."}
            return False
        commands = self.ctx.Queue()
        keys = sorted(set(keys) | (worker.keys if worker else set()))
        process = self.ctx.Process(target=run_terminal, args=(path, keys, self.settings, commands, self.statuses), daemon=True,
                                   name=f"terminal:{os.path.basename(os.path.dirname(path))}")
        process.start()
        restarts = worker.restarts + 1 if worker else 0
        self.workers[tkey] = Worker(path, process, commands, set(keys), time.time(), restarts)
        return True

    @staticmethod
    def end(worker: Worker) -> None:
        worker.stopping = True
        worker.commands.put(("stop", None, None))

    def poll(self) -> None:
        """Drains worker statuses, gives every account its terminal and restarts a worker that died (backoff: 5 s doubling to 5 min)."""
        while True:
            try:
                item = self.statuses.get_nowait()
            except (queue.Empty, OSError, EOFError):
                break
            if isinstance(item, dict):
                self.receive(item)
        for tkey, worker in list(self.workers.items()):
            if worker.process.is_alive():
                continue
            self.signed_in.pop(tkey, None)
            if not worker.keys:
                del self.workers[tkey]
                continue
            delay = min(300, 5 * 2 ** min(worker.restarts, 6))
            wait = int(worker.started + delay - time.time())
            for key in list(worker.keys):
                self.status[key] = {**self.status.get(key, {}), **({
                    "status": "failed", "detail": f"This terminal's synchronization stopped unexpectedly (details in Help › logs). Restarting in {wait} s.",
                } if wait > 0 else {"status": "retrying", "detail": "Restarting this terminal's synchronization."})}
            if wait <= 0:
                worker.stopping = False
                self.ensure(worker.path, list(worker.keys))
        self.place()

    def receive(self, item: dict) -> None:
        if item.get("terminalPath"):
            tkey = same_path(item["terminalPath"])
            if item.get("removed"):
                self.removed(item["removed"])
            elif item.get("signedIn"):
                self.signed_in[tkey] = item
            else:
                self.signed_in.pop(tkey, None)
        elif item.get("key"):
            key = item["key"]
            worker = self.workers.get(same_path(item["terminal"])) if item.get("terminal") else None
            if worker is not None and key not in worker.keys:
                return  # a late word from the terminal the account has left
            if key in self.status:
                self.status[key] = {**self.status[key], **item}

    def open_in(self, key: str) -> str | None:
        """The terminal that is signed in to this account now, if a worker sees one. Its own terminal goes first."""
        found = [t for t, item in self.signed_in.items() if t in self.workers and account_key(item["signedIn"]["login"], item["signedIn"]["server"]) == key]
        return next((t for t in found if key in self.workers[t].keys), found[0] if found else None)

    def place(self, force: bool = False) -> None:
        """Every authorized account has at most one worker: the one of the terminal it is open in, else of the terminal it was last open in."""
        now = time.time()
        if not force and now < self.next_place:
            return
        self.next_place = now + 1
        states = [s for s in load_accounts() if s.device_token() and s.key not in self.moving]
        outstanding = bool(self.moving)
        for state in states:
            key = state.key
            holder = next((t for t, w in self.workers.items() if key in w.keys), None)
            target = self.open_in(key)
            if target and target != holder:
                if holder and self.workers[holder].process.is_alive():
                    # The old process stops writing this account's file before the new one starts.
                    self.moving[key] = (target, now)
                    self.workers[holder].keys.discard(key)
                    self.workers[holder].commands.put(("remove", key, None))
                else:
                    if holder:
                        self.workers[holder].keys.discard(key)
                    self.ensure(self.workers[target].path, [key])
            elif holder is None and state.terminal_path:
                self.ensure(state.terminal_path, [key])
            elif holder is None:
                self.status[key] = {**self.about(state), "status": "paused" if state.paused else "not_open", "detail": "Paused." if state.paused else NOT_OPEN}
            if not target and not state.paused:
                outstanding = True
        for key, (target, since) in list(self.moving.items()):
            if now - since > 30:  # the old process never answered: it is gone or frozen
                self.removed(key)
        self.watch(outstanding, now)

    def removed(self, key: str) -> None:
        """A worker let go of an account: hand it to its new terminal, or finish a disconnect."""
        if key in self.moving:
            target, _since = self.moving.pop(key)
            if target in self.workers:
                self.ensure(self.workers[target].path, [key])
        elif key in self.forgotten:
            state = self.forgotten.pop(key)
            current = next((s for s in load_accounts() if s.key == key), None)
            if current is not None and current.authorized_at == state.authorized_at:
                forget_account(current)  # the worker saved it once more while it was being disconnected

    def watch(self, outstanding: bool, now: float) -> None:
        """While an account waits to be opened, every other running terminal is watched; otherwise nothing extra runs."""
        if outstanding:
            for worker in self.workers.values():
                worker.idle_since = 0.0
            if now >= self.next_look:
                self.next_look = now + LOOK_EVERY
                self.running = {same_path(p): p for p in running_paths()}
                for tkey, path in self.running.items():
                    if tkey not in self.workers and len(self.workers) < MAX_TERMINALS:
                        self.ensure(path, [])
        for tkey, worker in self.workers.items():
            if worker.keys or worker.stopping:
                continue
            if outstanding and tkey in self.running:
                worker.idle_since = 0.0
            elif not worker.idle_since:
                worker.idle_since = now
            elif now - worker.idle_since > WATCH_IDLE:
                self.end(worker)

    def command(self, key: str, name: str) -> None:
        for worker in self.workers.values():
            if key in worker.keys and worker.process.is_alive():
                worker.commands.put((name, key, None))
                return
        state = next((s for s in load_accounts() if s.key == key), None)  # not open in any terminal yet: only pausing makes sense
        if state is not None and name in ("pause", "resume") and key not in self.moving:
            state.paused = name == "pause"
            state.save()
            self.next_place = 0

    def all(self, name: str) -> None:
        for state in load_accounts():
            if state.token:
                self.command(state.key, name)

    def sync_ready(self) -> None:
        """"Sync all": every account that is open in a terminal now and still waits for its first synchronization."""
        for key, status in list(self.status.items()):
            if status.get("status") == "ready":
                self.command(key, "sync")

    # ---------- P2J-R2: connection codes ----------

    def redeem(self, code: str) -> tuple[list[dict], list[dict], str]:
        """Exchanges a connection code for its accounts: (connected, refused, error). The network request; call it off the window's thread."""
        answer = self.client.connect(code)
        if not answer.ok:
            return [], [], answer.error
        accounts, refused = answer.body.get("accounts"), answer.body.get("refused")
        good = [a for a in accounts if isinstance(a, dict) and a.get("token") and a.get("login") and a.get("server")] if isinstance(accounts, list) else []
        return good, [x for x in refused if isinstance(x, dict)] if isinstance(refused, list) else [], ""

    def adopt(self, accounts: list[dict]) -> None:
        """Saves the authorizations of a redeemed code. A new account waits for "Sync This Account"; one that already synchronized on this
        PC goes on by itself, and sends its history again (TradeAxis keeps what it already has)."""
        known = {s.key: s for s in load_accounts()}
        for account in accounts:
            before = known.get(account_key(str(account["login"]), str(account["server"])))
            started = before is not None and not before.awaiting and before.backfill_done
            state = AccountState(
                login=str(account["login"]), server=str(account["server"]), currency=str(account.get("currency", "")),
                terminal_path=before.terminal_path if before else "", label=str(account.get("label", "")), environment=str(account.get("environment", "")),
                company=before.company if before else "", token=protect(str(account["token"])), server_url=self.settings.server_url,
                authorized_at=time.time(), account_id=str(account.get("id", "")), awaiting=not started,
            )
            self.forgotten.pop(state.key, None)
            self.status[state.key] = {**self.about(state), "status": "waiting" if state.terminal_path else "not_open",
                                      "detail": "Starting." if state.terminal_path else NOT_OPEN}
            holder = next((w for w in self.workers.values() if state.key in w.keys and w.process.is_alive()), None)
            if holder:
                holder.commands.put(("adopt", state.key, asdict(state)))
            else:
                state.save()
        self.place(force=True)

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
        busy = {same_path(w.path) for w in list(self.workers.values()) if w.process.is_alive()}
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
                if seen and seen.get("signedIn"):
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

    def release(self, key: str) -> str | None:
        """Ends one account on this PC at once: its worker drops it and the local state is removed. Returns its token, to be revoked."""
        state = next((s for s in load_accounts() if s.key == key), None)
        self.moving.pop(key, None)
        for worker in self.workers.values():
            if key in worker.keys:
                worker.keys.discard(key)
                if state is not None:
                    self.forgotten[key] = state
                worker.commands.put(("remove", key, None))
                if not worker.keys:
                    self.end(worker)
        token = state.device_token() if state is not None else None
        if state is not None:
            forget_account(state)
        self.status.pop(key, None)
        return token

    def revoke(self, token: str | None) -> str:
        """Tells TradeAxis that the authorization ended (network). Every synchronized record stays."""
        if not token:
            return "Disconnected on this PC."
        answer = self.client.revoke(token)
        return "Disconnected. TradeAxis keeps every synchronized record." if answer.ok or answer.status == 401 else (
            f"Disconnected on this PC, but TradeAxis could not be told ({answer.error}). Revoke it under Accounts > Connections.")

    def disconnect(self, key: str) -> str:
        """Disconnects one account: TradeAxis revokes its token (records stay), the local state is removed."""
        return self.revoke(self.release(key))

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
