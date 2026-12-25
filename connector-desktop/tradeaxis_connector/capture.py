"""P2J-R1: automatic chart screenshots, the connector's part.

MT5's Python package cannot capture a chart, so a small MQL5 Expert Advisor (TradeAxis Capture, mql5/TradeAxisCapture.mq5) runs inside the
terminal: after each entry or exit deal it saves one image of that symbol's chart into the terminal's own MQL5\\Files\\TradeAxis folder,
with a manifest naming login, server, deal, order, position, symbol, side, timeframe and its own capture time. It never trades and never
uses the network. This module:

1. writes the control file the EA obeys: login + entry/exit switches + a validity of two minutes. The switches are exactly the ones the
   server answered for this account (the owner's consent in TradeAxis); while paused, without consent or with the connector closed the
   control file is off or stale, so nothing is captured;
2. takes finished manifests out of the terminal folder into a bounded queue per account under %LOCALAPPDATA%\\TradeAxis Connector,
   accepting only the login and server this account is authorized for (an image of another account is never sent under this token);
3. uploads one queued item at a time: a single-use ticket from the server for that exact deal, side, checksum and size, then the bytes.
   Not yet synchronized deals are retried with backoff for up to 7 days, then discarded. Nothing is ever uploaded without consent.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from .api import Client
from .store import home, mask

log = logging.getLogger("tradeaxis")

CONTROL_EVERY = 30  # seconds between control file refreshes
CONTROL_VALID = 120  # the EA ignores a control file older than this
HEARTBEAT_FRESH = 45  # the EA writes its heartbeat every 10 s
MAX_QUEUE = 50  # waiting screenshot IMAGES per account on this PC; beyond it a capture is kept as an "unavailable: queue_full" record
MAX_REPORTS = 2000  # waiting records in all (images + unavailable reports, a few hundred bytes each) per account: the hard bound
QUEUE_FULL_GIVE_UP = 86_400  # an image TradeAxis keeps refusing as queue_full for a day becomes an "unavailable: queue_full" record
MAX_BYTES = 3 * 1024 * 1024
KEEP_DAYS = 7  # a screenshot whose deal never synchronizes is discarded after this
STRAY_DAYS = 1  # manifests of logins no authorized account here claims
EA_NAME = "TradeAxisCapture"
PNG = b"\x89PNG\r\n\x1a\n"
TICKET = re.compile(r"^[0-9]{1,20}$")
SIDES = ("entry", "exit")
REASONS = ("chart_unavailable", "capture_failed", "timeout", "queue_full", "busy")


def capture_dir(data_path: str) -> Path:
    return Path(data_path) / "MQL5" / "Files" / "TradeAxis"


def experts_dir(data_path: str) -> Path:
    return Path(data_path) / "MQL5" / "Experts" / "TradeAxis"


def atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="ascii")
    for _ in range(5):  # the EA may be reading it for a moment
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.05)
    tmp.unlink(missing_ok=True)


def read_kv(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        raw = path.read_bytes()[:4096]
    except OSError:
        return out
    text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("ascii", "replace")
    for line in text.splitlines():
        key, sep, value = line.partition("=")
        if sep:
            out[key.strip()] = value.strip()
    return out


@dataclass
class Manifest:
    login: str
    server: str
    deal: str
    order: str | None
    position: str | None
    symbol: str
    side: str
    timeframe: str | None
    captured: int
    status: str
    reason: str | None
    image: Path | None


def parse_manifest(path: Path) -> Manifest | None:
    """A finished EA manifest, checked field by field; anything malformed is None (and discarded by the caller)."""
    kv = read_kv(path)
    if kv.get("v") != "1" or kv.get("side") not in SIDES or not TICKET.match(kv.get("deal", "")) or not TICKET.match(kv.get("login", "")):
        return None
    status = kv.get("status")
    if status not in ("ok", "unavailable"):
        return None
    reason = kv.get("reason") or None
    if status == "unavailable" and reason not in REASONS:
        return None
    try:
        captured = int(kv.get("captured", ""))
    except ValueError:
        return None
    order = kv.get("order") if TICKET.match(kv.get("order", "")) and kv.get("order") != "0" else None
    position = kv.get("position") if TICKET.match(kv.get("position", "")) and kv.get("position") != "0" else None
    timeframe = kv.get("timeframe") or None
    if timeframe is not None and not re.match(r"^(M[0-9]{1,2}|H[0-9]{1,2}|D1|W1|MN1)$", timeframe):
        timeframe = None
    image = path.with_name(f"{kv['deal']}-{kv['side']}.png") if status == "ok" else None
    return Manifest(kv["login"], kv.get("server", ""), kv["deal"], order, position, kv.get("symbol", ""), kv["side"], timeframe, captured,
                    status, reason if status == "unavailable" else None, image)


def server_key(server: str) -> str:
    return re.sub(r"[^a-z0-9]", "", server.lower())


@dataclass
class Item:
    """One queued screenshot (or unavailable report) of one account, saved as <deal>-<side>.json (+ .png) in the account's queue."""
    deal: str
    side: str
    order: str | None
    position: str | None
    symbol: str
    timeframe: str | None
    captured: int
    reason: str | None
    sha256: str | None = None
    size: int | None = None
    first_seen: float = 0.0
    attempts: int = 0
    next_try: float = 0.0
    capture_id: str | None = None
    ticket: str | None = None
    extra: dict = field(default_factory=dict)

    @property
    def name(self) -> str:
        return f"{self.deal}-{self.side}"


class CaptureQueue:
    """The waiting screenshots of one account on this PC. Bounded; every file is removed once settled."""

    def __init__(self, account_key: str):
        self.dir = home() / "captures" / hashlib.sha1(account_key.encode()).hexdigest()[:16]

    def items(self) -> list[Item]:
        out = []
        if not self.dir.exists():
            return out
        for meta in sorted(self.dir.glob("*.json")):
            try:
                raw = json.loads(meta.read_text(encoding="utf-8"))
                out.append(Item(**{k: v for k, v in raw.items() if k in Item.__dataclass_fields__}))
            except (OSError, ValueError, TypeError):
                meta.unlink(missing_ok=True)
        return out

    def save(self, item: Item) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.dir / f"{item.name}.json.tmp"
        tmp.write_text(json.dumps(item.__dict__), encoding="utf-8")
        os.replace(tmp, self.dir / f"{item.name}.json")

    def image(self, item: Item) -> Path:
        return self.dir / f"{item.name}.png"

    def drop(self, item: Item) -> None:
        self.image(item).unlink(missing_ok=True)
        (self.dir / f"{item.name}.json").unlink(missing_ok=True)

    def has(self, deal: str, side: str) -> bool:
        return (self.dir / f"{deal}-{side}.json").exists()

    def size(self) -> int:
        return len(list(self.dir.glob("*.json"))) if self.dir.exists() else 0

    def images(self) -> int:
        return len(list(self.dir.glob("*.png"))) if self.dir.exists() else 0

    def cleanup(self, now: float) -> None:
        """Interrupted writes and abandoned items: temporary files, images without metadata, items past KEEP_DAYS."""
        if not self.dir.exists():
            return
        for tmp in self.dir.glob("*.tmp"):
            tmp.unlink(missing_ok=True)
        for png in self.dir.glob("*.png"):
            if not png.with_suffix(".json").exists():
                png.unlink(missing_ok=True)
        for item in self.items():
            if now - item.first_seen > KEEP_DAYS * 86_400:
                log.info("screenshot %s discarded: its deal did not synchronize within %d days", item.name, KEEP_DAYS)
                self.drop(item)


@dataclass
class CaptureState:
    """Per account, in memory: the switches the server answered, the last status shown, and when things last happened."""
    entry: bool = False
    exit: bool = False
    status: str = "disabled"
    reported: str | None = None  # last status reported to the server
    detail: str = ""
    last_control: float = 0.0
    last_event: float = 0.0
    backoff: float = 0.0


def bundled_dir() -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
    return base / "mql5"


def installed(data_path: str) -> bool:
    return (experts_dir(data_path) / f"{EA_NAME}.ex5").exists()


def install(data_path: str, terminal_path: str | None = None) -> str:
    """Copies TradeAxis Capture into this terminal's MQL5\\Experts\\TradeAxis folder (compiled; the source beside it). Never overwrites
    anything but its own two files, never touches another folder, never starts or attaches anything. Returns a message for the owner."""
    source = bundled_dir()
    target = experts_dir(data_path)
    target.mkdir(parents=True, exist_ok=True)
    mq5 = source / f"{EA_NAME}.mq5"
    if mq5.exists():
        shutil.copyfile(mq5, target / f"{EA_NAME}.mq5")
    ex5 = source / f"{EA_NAME}.ex5"
    if ex5.exists():
        shutil.copyfile(ex5, target / f"{EA_NAME}.ex5")
    elif terminal_path:
        import subprocess
        editor = Path(terminal_path) / "MetaEditor64.exe"
        if editor.exists() and (target / f"{EA_NAME}.mq5").exists():
            subprocess.run([str(editor), f"/compile:{target / (EA_NAME + '.mq5')}", f"/log:{target / 'compile.log'}"], timeout=120, check=False,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if not installed(data_path):
        return "The capture component could not be installed in this terminal. Nothing else was changed."
    return ("Installed. In MT5: open the Navigator (Ctrl+N), right-click Expert Advisors > Refresh, then drag TradeAxis > TradeAxis Capture "
            "onto any chart and click OK. Algo Trading can stay off: it never trades.")


class CaptureLink:
    """The screenshot flow of one terminal: control file, manifest intake and uploads for the accounts its worker serves."""

    def __init__(self, data_path: str, client: Client, clock=time.time):
        self.data_path = data_path
        self.folder = capture_dir(data_path)
        self.client = client
        self.clock = clock
        self.queues: dict[str, CaptureQueue] = {}
        self.last_cleanup = 0.0

    def queue(self, key: str) -> CaptureQueue:
        return self.queues.setdefault(key, CaptureQueue(key))

    # ---------- the EA side ----------

    def control(self, login: str, entry: bool, exit_: bool, now: float, force: bool = False, last: float = 0.0) -> float:
        """Writes the control file when due (or when forced); returns the time written."""
        if not force and now - last < CONTROL_EVERY:
            return last
        until = int(now) + CONTROL_VALID if (entry or exit_) else 0
        atomic_write(self.folder / "control.txt", f"login={login}\r\nentry={int(entry)}\r\nexit={int(exit_)}\r\nuntil={until}\r\n")
        return now

    def off(self) -> None:
        atomic_write(self.folder / "control.txt", "login=0\r\nentry=0\r\nexit=0\r\nuntil=0\r\n")

    def heartbeat(self, login: str, now: float) -> bool:
        kv = read_kv(self.folder / "capture-heartbeat.txt")
        try:
            return kv.get("login") == login and now - int(kv.get("time", "0")) <= HEARTBEAT_FRESH
        except ValueError:
            return False

    def intake(self, key: str, login: str, server: str, now: float) -> int:
        """Moves finished manifests of this login into the account's queue. Returns how many were taken."""
        folder = self.folder / "captures"
        if not folder.exists():
            return 0
        taken = 0
        q = self.queue(key)
        for txt in sorted(folder.glob("*.txt")):
            m = parse_manifest(txt)
            if m is None:
                self._discard(txt, None, "malformed manifest")
                continue
            if m.login != login:
                # Another account's capture (the terminal was switched): never sent under this account's token. Left for that account,
                # removed after a day if no account here claims it.
                if now - txt.stat().st_mtime > STRAY_DAYS * 86_400:
                    self._discard(txt, m.image, "manifest of another login")
                continue
            if server_key(m.server) != server_key(server):
                self._discard(txt, m.image, "manifest of another server")
                continue
            if q.has(m.deal, m.side):
                self._discard(txt, m.image, None)
                continue
            if q.size() >= MAX_REPORTS:
                # The hard bound (MAX_REPORTS waiting records): only reachable if TradeAxis is unreachable for a very long burst. Logged.
                self._discard(txt, m.image, f"{MAX_REPORTS} records already wait for TradeAxis")
                continue
            item = Item(m.deal, m.side, m.order, m.position, m.symbol, m.timeframe, m.captured, m.reason, first_seen=now)
            if m.image is not None and q.images() >= MAX_QUEUE:
                # A burst filled the image queue: the image is not kept, but the execution still gets its "unavailable" record.
                log.info("screenshot %s-%s kept as unavailable: %d images already wait", m.deal, m.side, MAX_QUEUE)
                item.reason = "queue_full"
            elif m.image is not None:
                data = self._read_image(m.image)
                if data is None:
                    item.reason = "capture_failed"
                else:
                    q.dir.mkdir(parents=True, exist_ok=True)
                    q.image(item).write_bytes(data)
                    item.sha256, item.size = hashlib.sha256(data).hexdigest(), len(data)
            q.save(item)
            self._discard(txt, m.image, None)
            taken += 1
        return taken

    @staticmethod
    def _read_image(path: Path) -> bytes | None:
        try:
            data = path.read_bytes()
        except OSError:
            return None
        return data if PNG == data[:8] and 0 < len(data) <= MAX_BYTES else None

    @staticmethod
    def _discard(txt: Path, image: Path | None, why: str | None) -> None:
        if why:
            log.info("screenshot manifest %s discarded: %s", txt.name, why)
        txt.unlink(missing_ok=True)
        if image is not None:
            image.unlink(missing_ok=True)

    # ---------- the server side ----------

    def upload_one(self, key: str, token: str, login: str, server: str, now: float) -> tuple[str, str] | None:
        """Sends at most one due item. Returns (status, detail) for the account's screenshot status, or None when nothing was due."""
        q = self.queue(key)
        if now - self.last_cleanup > 600:
            self.last_cleanup = now
            q.cleanup(now)
        due = [i for i in q.items() if i.next_try <= now]
        if not due:
            return None
        item = min(due, key=lambda i: (i.attempts, i.first_seen))
        body = {
            "v": 1, "login": login, "server": server, "deal": item.deal, "order": item.order, "position": item.position, "symbol": item.symbol,
            "side": item.side, "timeframe": item.timeframe, "capturedAt": datetime.fromtimestamp(item.captured, timezone.utc).isoformat().replace("+00:00", "Z"),
            "image": {"sha256": item.sha256, "size": item.size} if item.sha256 else None,
            "unavailable": None if item.sha256 else (item.reason or "capture_failed"),
        }
        answer = self.client.capture(token, body)
        code = str(answer.body.get("code", ""))
        if answer.ok and answer.body.get("done"):
            q.drop(item)
            return ("saved", "Screenshot saved in TradeAxis.") if answer.body.get("status") != "unavailable" else ("unavailable", "MT5 could not capture a chart.")
        if answer.ok and answer.body.get("captureId") and item.sha256:
            data = q.image(item).read_bytes() if q.image(item).exists() else b""
            if hashlib.sha256(data).hexdigest() != item.sha256:
                q.drop(item)  # the local file changed or vanished: never send something else under this checksum
                return ("failed", "A queued screenshot was damaged on this PC and was discarded.")
            sent = self.client.capture_upload(token, str(answer.body["captureId"]), str(answer.body["uploadTicket"]), data)
            if sent.ok:
                q.drop(item)
                return ("saved", "Screenshot saved in TradeAxis.")
            return self._later(q, item, now, sent.status, str(sent.body.get("code", "")), sent.error)
        return self._later(q, item, now, answer.status, code, answer.error)

    def _later(self, q: CaptureQueue, item: Item, now: float, status: int, code: str, error: str) -> tuple[str, str]:
        final = status in (403, 413, 422) or (status == 409 and code in ("conflict", "identity", "account", "missing", "used"))
        if final:
            log.info("screenshot %s not saved (%s %s); discarded", item.name, status, code)
            q.drop(item)
            return ("disabled" if code == "consent" else "failed", error)
        item.attempts += 1
        if code == "queue_full" and item.sha256 and now - item.first_seen > QUEUE_FULL_GIVE_UP:
            # TradeAxis has held its maximum for a day (nobody opened it to publish): keep the record, not the image.
            q.image(item).unlink(missing_ok=True)
            item.sha256, item.size, item.reason, item.attempts = None, None, "queue_full", 0
            item.next_try = now
            q.save(item)
            return ("uploading", "TradeAxis is full of waiting screenshots; this one is recorded as unavailable.")
        wait = 30 if code == "not_synced" else min(600, 15 * 2 ** min(item.attempts, 6))
        item.next_try = now + wait
        q.save(item)
        return ("uploading", error if status else "TradeAxis is unreachable. The screenshot waits on this PC.")

    def drop_all(self, key: str) -> None:
        """Consent revoked: nothing waiting is uploaded."""
        q = self.queue(key)
        for item in q.items():
            q.drop(item)


def describe(status: str) -> str:
    return {
        "disabled": "Off", "not_installed": "Not installed", "ready": "Ready", "capturing": "Capturing", "uploading": "Uploading",
        "saved": "Saved", "unavailable": "Unavailable", "failed": "Failed", "not_permitted": "Not permitted by the broker",
    }.get(status, status)


__all__ = ["CaptureLink", "CaptureQueue", "CaptureState", "Item", "Manifest", "describe", "install", "installed", "parse_manifest", "mask"]
