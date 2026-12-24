"""HTTPS client for the TradeAxis connector API (standard library only). Every answer is JSON; nothing in an answer is ever executed:
the server can acknowledge, ask for a resend or report an error, never instruct a trade."""

from __future__ import annotations

import json
import ssl
import urllib.error
import urllib.request
from dataclasses import dataclass

from . import __version__

TIMEOUT = 15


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
        self.context = ssl.create_default_context()  # Windows certificate store; certificates are always verified

    def post(self, path: str, body: dict, token: str | None = None) -> Answer:
        return self.send("POST", path, json.dumps(body, separators=(",", ":")).encode(), "application/json", token)

    def send(self, method: str, path: str, data: bytes, content_type: str, token: str | None = None, extra: dict | None = None) -> Answer:
        headers = {"Content-Type": content_type, "User-Agent": f"TradeAxisConnector/{__version__}", **(extra or {})}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        request = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT, context=self.context if self.base.startswith("https") else None) as response:
                return Answer(response.status, _json(response.read()))
        except urllib.error.HTTPError as error:
            return Answer(error.code, _json(error.read()))
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError):
            return Answer(0, {})

    def sync(self, token: str, message: dict) -> Answer:
        return self.post("/api/connector/v1/sync", message, token)

    def claim(self, verifier: str, terminals: list[dict]) -> Answer:
        return self.post("/api/connector/v1/desktop/claim", {"v": 1, "verifier": verifier, "terminals": terminals})

    def revoke(self, token: str) -> Answer:
        return self.post("/api/connector/v1/revoke", {"v": 1}, token)

    # P2J-R1: screenshots and connection state. A ticket is single-use and names one deal, side, checksum and size.
    def capture(self, token: str, body: dict) -> Answer:
        return self.post("/api/connector/v1/captures", body, token)

    def capture_upload(self, token: str, capture_id: str, ticket: str, data: bytes) -> Answer:
        return self.send("PUT", f"/api/connector/v1/captures/{capture_id}", data, "image/png", token, {"X-TradeAxis-Upload-Ticket": ticket})

    def state(self, token: str, paused: bool | None, capture_status: str | None) -> Answer:
        return self.post("/api/connector/v1/state", {"v": 1, "paused": paused, "captureStatus": capture_status}, token)


def _json(raw: bytes) -> dict:
    try:
        value = json.loads(raw.decode("utf-8") or "{}")
        return value if isinstance(value, dict) else {}
    except (UnicodeDecodeError, ValueError):
        return {}
