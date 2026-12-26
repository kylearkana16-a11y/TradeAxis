"""P2K.2: the device token goes only to the address the owner entered, and answers are bounded. Two local servers, no real address."""
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from tradeaxis_connector import api


def serve(answer):
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            self.rfile.read(int(self.headers.get("content-length") or 0))
            seen.append(self.headers.get("authorization"))
            answer(self)

        do_GET = do_POST

        def log_message(self, *_args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, seen


def reply(status, body=b"{}", **headers):
    def send(handler):
        handler.send_response(status)
        for name, value in headers.items():
            handler.send_header(name, value)
        handler.send_header("content-length", str(len(body)))
        handler.end_headers()
        handler.wfile.write(body)

    return send


@pytest.mark.parametrize("status", [301, 302, 303, 307, 308])
def test_a_redirect_is_an_error_and_the_token_is_not_sent_on(status):
    other, stolen = serve(reply(200, b'{"ok":true}'))
    first, seen = serve(reply(status, location=f"http://127.0.0.1:{other.server_port}/x"))
    try:
        answer = api.Client(f"http://127.0.0.1:{first.server_port}").post("/x", {}, "tax1_synthetic")
        assert answer.status == status
        assert "exact TradeAxis address" in answer.body["error"]
        assert seen == ["Bearer tax1_synthetic"]
        assert stolen == []
    finally:
        first.shutdown()
        other.shutdown()


def test_ordinary_and_error_answers_are_read_as_before(monkeypatch):
    good, _ = serve(reply(200, b'{"ok":true}'))
    bad, _ = serve(reply(409, b'{"code":"identity"}'))
    try:
        assert api.Client(f"http://127.0.0.1:{good.server_port}").post("/x", {}).body == {"ok": True}
        answer = api.Client(f"http://127.0.0.1:{bad.server_port}").post("/x", {})
        assert (answer.status, answer.body) == (409, {"code": "identity"})
        monkeypatch.setattr(api, "MAX_ANSWER", 5)
        assert api.Client(f"http://127.0.0.1:{good.server_port}").post("/x", {}).body == {}
    finally:
        good.shutdown()
        bad.shutdown()


def test_the_unused_image_expression_module_is_neither_imported_nor_shipped():
    """P2K.3: PIL.ImageMath has an advisory without a fixed version."""
    root = Path(__file__).resolve().parent.parent
    assert '"PIL.ImageMath"' in (root / "build" / "TradeAxisConnector.spec").read_text(encoding="utf-8").split("excludes=")[1].split("]")[0]
    for source in (root / "tradeaxis_connector").glob("*.py"):
        assert "ImageMath" not in source.read_text(encoding="utf-8"), source.name
