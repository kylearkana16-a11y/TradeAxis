"""HTTPS client for the TradeAxis connector API (standard library only). Every answer is JSON; nothing in an answer is ever executed:
the server can acknowledge, ask for a resend or report an error, never instruct a trade."""

from __future__ import annotations

import json
import ssl
import threading
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Callable

from . import __version__

TIMEOUT = 15
MAX_ANSWER = 2_000_000  # bytes; TradeAxis answers with a few hundred


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """The address the owner entered is the only one that ever receives a token: a redirect is an error answer, never followed."""

    def redirect_request(self, *_args, **_kwargs):
        return None


@dataclass
class Answer:
    status: int  # HTTP status; 0 = TradeAxis unreachable
    body: dict

    @property
    def ok(self) -> bool:
        return self.status in (200, 202) and bool(self.body.get("ok"))

    @property
    def error(self) -> str:
        return str(self.body.get("error") or ("TradeAxis is unreachable." if self.status == 0 else f"HTTP {self.status}"))


class Client:
    def __init__(self, base_url: str):
        self.base = base_url.rstrip("/")
        # Windows certificate store; certificates are always verified.
        self.opener = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=ssl.create_default_context()))

    def post(self, path: str, body: dict, token: str | None = None) -> Answer:
        return self.send("POST", path, json.dumps(body, separators=(",", ":")).encode(), "application/json", token)

    def send(self, method: str, path: str, data: bytes, content_type: str, token: str | None = None, extra: dict | None = None) -> Answer:
        headers = {"Content-Type": content_type, "User-Agent": f"TradeAxisConnector/{__version__}", **(extra or {})}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        request = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with self.opener.open(request, timeout=TIMEOUT) as response:
                return Answer(response.status, _json(response.read(MAX_ANSWER)))
        except urllib.error.HTTPError as error:
            if 300 <= error.code < 400:
                return Answer(error.code, {"error": "This address sends the connector somewhere else. Enter the exact TradeAxis address in Settings."})
            return Answer(error.code, _json(error.read(MAX_ANSWER)))
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError):
            return Answer(0, {})

    def sync(self, token: str, message: dict) -> Answer:
        return self.post("/api/connector/v1/sync", message, token)

    def live(self, token: str, message: dict) -> Answer:
        """The newest account figures, positions and orders for the pages open now. TradeAxis shows them and stores nothing."""
        return self.post("/api/connector/v1/live", message, token)

    def claim(self, verifier: str, terminals: list[dict]) -> Answer:
        return self.post("/api/connector/v1/desktop/claim", {"v": 1, "verifier": verifier, "terminals": terminals})

    def connect(self, code: str) -> Answer:
        """P2J-R2: redeems a connection code from the dashboard. The answer names only the accounts the owner selected for it."""
        return self.post("/api/connector/v1/connect", {"v": 1, "code": code})

    def revoke(self, token: str) -> Answer:
        return self.post("/api/connector/v1/revoke", {"v": 1}, token)

    # P2J-R1: screenshots and connection state. A ticket is single-use and names one deal, side, checksum and size.
    def capture(self, token: str, body: dict) -> Answer:
        return self.post("/api/connector/v1/captures", body, token)

    def capture_upload(self, token: str, capture_id: str, ticket: str, data: bytes) -> Answer:
        return self.send("PUT", f"/api/connector/v1/captures/{capture_id}", data, "image/png", token, {"X-TradeAxis-Upload-Ticket": ticket})

    def state(self, token: str, paused: bool | None, capture_status: str | None) -> Answer:
        return self.post("/api/connector/v1/state", {"v": 1, "paused": paused, "captureStatus": capture_status}, token)


class PatientClient(Client):
    """A client whose requests do not stop the worker: the request runs on a helper thread while `meanwhile` is called on the worker's own
    thread about every 0.1 s, which keeps the live figures moving during a slow synchronization. One request at a time, as before; only
    this class uses the helper thread, and MT5 is never called from it."""

    def __init__(self, base_url: str, meanwhile: Callable[[], None]):
        super().__init__(base_url)
        self.meanwhile = meanwhile

    def send(self, method: str, path: str, data: bytes, content_type: str, token: str | None = None, extra: dict | None = None) -> Answer:
        out: list[Answer] = []
        done = threading.Event()

        def run() -> None:
            try:
                out.append(Client.send(self, method, path, data, content_type, token, extra))
            finally:
                done.set()

        threading.Thread(target=run, daemon=True, name="request").start()
        while not done.wait(0.1):
            self.meanwhile()
        return out[0] if out else Answer(0, {})


def _json(raw: bytes) -> dict:
    try:
        value = json.loads(raw.decode("utf-8") or "{}")
        return value if isinstance(value, dict) else {}
    except (UnicodeDecodeError, ValueError):
        return {}
