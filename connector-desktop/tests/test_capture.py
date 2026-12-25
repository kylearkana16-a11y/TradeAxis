"""P2J-R1 automatic screenshots in TradeAxis Connector. Synthetic terminals, images and answers only; no MT5, no network."""

from __future__ import annotations

import hashlib
import re
from collections import namedtuple
from pathlib import Path

from fake_mt5 import Deal, FakeMT5, Recorder
from tradeaxis_connector import capture
from tradeaxis_connector.api import Answer
from tradeaxis_connector.readonly import ReadOnlyMT5
from tradeaxis_connector.store import AccountState, Settings, protect
from tradeaxis_connector.worker import TerminalWorker

EA = Path(__file__).resolve().parents[1] / "mql5" / "TradeAxisCapture.mq5"
T0 = 1_766_000_000
Term = namedtuple("Term", "build connected name tradeapi_disabled path data_path")
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + bytes(17) + b"synthetic chart"


def authorize(login="50001", server="Synthetic-Demo") -> AccountState:
    state = AccountState(login=login, server=server, currency="USD", terminal_path="C:/MT5/terminal64.exe", label=f"Synthetic {login}",
                         environment="demo", token=protect("tax1_" + "a" * 43))
    state.save()
    return state


def terminal_with_data(tmp_path: Path, name="t1") -> tuple[FakeMT5, Path]:
    fake = FakeMT5()
    data = tmp_path / name
    fake.term = Term(5100, True, "Synthetic MT5", False, "C:/MT5", str(data))
    return fake, data


def make_worker(fake: FakeMT5, rec: Recorder, keys: list[str], clock) -> TerminalWorker:
    w = TerminalWorker("C:/MT5/terminal64.exe", keys, Settings(), mt5=ReadOnlyMT5(fake), client=rec, report=lambda _s: None, clock=clock)
    w.is_running = lambda: True
    return w


def drop_capture(data: Path, deal="7001", side="entry", login="50001", server="Synthetic-Demo", image: bytes | None = PNG, status="ok", reason=""):
    folder = capture.capture_dir(str(data)) / "captures"
    folder.mkdir(parents=True, exist_ok=True)
    if image is not None:
        (folder / f"{deal}-{side}.png").write_bytes(image)
    (folder / f"{deal}-{side}.txt").write_text(
        f"v=1\r\nlogin={login}\r\nserver={server}\r\ndeal={deal}\r\norder=8001\r\nposition=9001\r\nsymbol=USDJPY\r\nside={side}\r\n"
        f"timeframe=M15\r\ncaptured={T0}\r\nstatus={status}\r\nreason={reason}\r\nfile={deal}-{side}.png\r\n", encoding="ascii")
    return folder


def consenting(rec: Recorder, entry=True, exit_=True):
    rec.answers = [Answer(200, {"ok": True, "status": "active", "ack": 1, "backfillDone": True, "poll": 60, "capture": {"entry": entry, "exit": exit_}})
                   for _ in range(20)]


# ---------- the Expert Advisor ----------

def test_capture_ea_never_trades_never_uses_the_network_and_writes_only_its_sandbox_folder():
    source = EA.read_text(encoding="utf-8")
    code = re.sub(r"//.*", "", source)
    for forbidden in ("OrderSend", "OrderSendAsync", "OrderCheck", "CTrade", "PositionClose", "PositionOpen", "OrderModify", "OrderDelete",
                      "WebRequest", "SocketCreate", "SocketConnect", "SendFTP", "SendMail", "SendNotification", "#import", "FILE_COMMON",
                      "TerminalClose", "ShellExecute"):
        assert forbidden not in code, forbidden
    # Every file path is one of the TradeAxis folder constants; nothing outside MQL5\Files\TradeAxis.
    for call in re.findall(r"File(?:Open|Move|IsExist)\(([^,)]+)", code):
        assert call.strip() in ("CONTROL", "HEARTBEAT", "tmp", "png", "Base(job"), call
    assert 'string Base(const Job &job) { return CAPTURES + ' in code
    assert re.search(r'string tmp = Base\(job\) \+ "\.tmp", txt = Base\(job\) \+ "\.txt"', code)
    assert re.search(r'string png = Base\(job\) \+ "\.png"', code)
    assert '#define DIR        "TradeAxis\\\\"' in source
    assert "ChartScreenShot(job.chart" in code and "TRADE_TRANSACTION_DEAL_ADD" in code
    # The connector's consent gate is checked before any chart is touched.
    assert code.index("Allowed(job.side)") < code.index("ChartOpen(")


# ---------- control file and manifests ----------

def test_control_file_follows_consent_and_expires(tmp_path):
    link = capture.CaptureLink(str(tmp_path), Recorder())
    link.control("50001", True, False, T0, force=True)
    kv = capture.read_kv(capture.capture_dir(str(tmp_path)) / "control.txt")
    assert kv == {"login": "50001", "entry": "1", "exit": "0", "until": str(T0 + capture.CONTROL_VALID)}
    link.control("50001", False, False, T0 + 1, force=True)
    assert capture.read_kv(capture.capture_dir(str(tmp_path)) / "control.txt")["until"] == "0"
    link.off()
    assert capture.read_kv(capture.capture_dir(str(tmp_path)) / "control.txt")["login"] == "0"


def test_intake_accepts_only_this_login_and_server_and_bounds_the_queue(tmp_path):
    link = capture.CaptureLink(str(tmp_path), Recorder())
    folder = drop_capture(tmp_path, deal="1")
    drop_capture(tmp_path, deal="2", login="77777")  # another account signed in earlier: left for that account
    drop_capture(tmp_path, deal="3", server="Other-Server")  # same login on another server: never sent
    (folder / "4-entry.txt").write_text("garbage", encoding="ascii")
    drop_capture(tmp_path, deal="5", image=b"GIF89a not a png")  # not the PNG the EA writes: reported as unavailable, never uploaded
    assert link.intake("k", "50001", "Synthetic-Demo", T0) == 2
    q = link.queue("k")
    items = {i.deal: i for i in q.items()}
    assert set(items) == {"1", "5"}
    assert items["1"].sha256 == hashlib.sha256(PNG).hexdigest() and q.image(items["1"]).read_bytes() == PNG
    assert items["5"].sha256 is None and items["5"].reason == "capture_failed"
    assert sorted(p.name for p in folder.iterdir()) == ["2-entry.png", "2-entry.txt"]
    for n in range(capture.MAX_QUEUE + 5):
        drop_capture(tmp_path, deal=str(100 + n))
    link.intake("k", "50001", "Synthetic-Demo", T0)
    # P2J-R1 final: a burst never disappears. Images stay bounded; every capture beyond the bound is kept as an unavailable record.
    assert q.images() == capture.MAX_QUEUE
    assert q.size() == capture.MAX_QUEUE + 5 + 2
    full = [i for i in q.items() if i.reason == "queue_full"]
    assert len(full) == 6 and all(i.sha256 is None and not q.image(i).exists() for i in full)


# ---------- end to end through the worker ----------

def test_entry_capture_is_uploaded_once_with_a_single_use_ticket_and_removed_locally(tmp_path):
    state = authorize()
    fake, data = terminal_with_data(tmp_path)
    rec = Recorder()
    consenting(rec)
    now = [float(T0)]
    w = make_worker(fake, rec, [state.key], lambda: now[0])
    w.step()  # sync: the answer carries the consented switches
    kv = capture.read_kv(capture.capture_dir(str(data)) / "control.txt")
    assert kv["login"] == "50001" and kv["entry"] == "1" and kv["exit"] == "1"
    drop_capture(data)
    now[0] += 2
    w.step()
    assert [c["deal"] for c in rec.captures] == ["7001"]
    body = rec.captures[0]
    assert body["image"] == {"sha256": hashlib.sha256(PNG).hexdigest(), "size": len(PNG)} and body["unavailable"] is None
    assert body["login"] == "50001" and body["side"] == "entry" and body["capturedAt"].endswith("Z")
    assert rec.uploads[0][2] == PNG and rec.uploads[0][1].startswith("taup_")
    assert w.link.queue(state.key).items() == []
    assert w.runs[state.key].capture.status == "saved"


def test_without_consent_nothing_is_controlled_on_queued_or_uploaded(tmp_path):
    state = authorize()
    fake, data = terminal_with_data(tmp_path)
    rec = Recorder()
    consenting(rec, entry=False, exit_=False)
    w = make_worker(fake, rec, [state.key], lambda: float(T0))
    w.step()
    drop_capture(data)
    w.step()
    assert capture.read_kv(capture.capture_dir(str(data)) / "control.txt")["until"] == "0"
    assert rec.captures == [] and rec.uploads == []
    assert w.link.queue(state.key).items() == []  # taken out of MT5's folder and discarded: consent is off
    assert w.runs[state.key].capture.status == "disabled"
    assert (None, "disabled") in rec.states


def test_unsynchronized_deal_waits_and_a_lost_upload_is_retried(tmp_path):
    state = authorize()
    fake, data = terminal_with_data(tmp_path)
    rec = Recorder()
    consenting(rec)
    now = [float(T0)]
    w = make_worker(fake, rec, [state.key], lambda: now[0])
    w.step()
    drop_capture(data)
    rec.capture_answers = [Answer(409, {"ok": False, "code": "not_synced", "error": "not yet"})]
    now[0] += 1
    w.step()
    assert len(rec.captures) == 1 and rec.uploads == []
    item = w.link.queue(state.key).items()[0]
    assert item.next_try == now[0] + 30 and item.attempts == 1
    now[0] += 5
    w.step()
    assert len(rec.captures) == 1  # not due yet
    rec.capture_answers = [Answer(0, {})]  # TradeAxis unreachable
    now[0] += 30
    w.step()
    assert w.link.queue(state.key).items()[0].attempts == 2
    now[0] += 600
    w.step()
    assert len(rec.uploads) == 1 and w.link.queue(state.key).items() == []
    # Abandoned after KEEP_DAYS: a deal that never synchronizes is discarded.
    drop_capture(data, deal="7002")
    rec.capture_answers = [Answer(409, {"ok": False, "code": "not_synced", "error": "not yet"})]
    now[0] += 700
    w.step()
    now[0] += capture.KEEP_DAYS * 86_400 + 700
    w.link.queue(state.key).cleanup(now[0])
    assert w.link.queue(state.key).items() == []


def test_refused_answers_discard_and_unavailable_is_reported(tmp_path):
    state = authorize()
    fake, data = terminal_with_data(tmp_path)
    rec = Recorder()
    consenting(rec)
    now = [float(T0)]
    w = make_worker(fake, rec, [state.key], lambda: now[0])
    w.step()
    drop_capture(data, deal="1")
    rec.capture_answers = [Answer(422, {"ok": False, "code": "mismatch", "error": "does not match"})]
    now[0] += 1
    w.step()
    assert w.link.queue(state.key).items() == [] and rec.uploads == []
    drop_capture(data, deal="2", side="exit", image=None, status="unavailable", reason="chart_unavailable")
    rec.capture_answers = [Answer(200, {"ok": True, "done": True, "status": "unavailable"})]
    now[0] += 1
    w.step()
    assert rec.captures[-1]["unavailable"] == "chart_unavailable" and rec.captures[-1]["image"] is None


def test_pause_turns_capture_off_reports_paused_and_resume_reports_back(tmp_path):
    state = authorize()
    fake, data = terminal_with_data(tmp_path)
    rec = Recorder()
    consenting(rec)
    now = [float(T0)]
    w = make_worker(fake, rec, [state.key], lambda: now[0])
    w.step()
    sent = len(rec.messages)
    w.command("pause", state.key)
    drop_capture(data)
    now[0] += 1
    w.step()
    assert (True, None) in rec.states
    assert capture.read_kv(capture.capture_dir(str(data)) / "control.txt")["until"] == "0"
    assert rec.captures == [] and len(rec.messages) == sent
    w.command("resume", state.key)
    now[0] += 1
    w.step()
    assert (False, None) in rec.states and len(rec.messages) > sent


def test_terminals_have_separate_folders_and_queues(tmp_path):
    a, b = authorize("50001"), authorize("60002", "Other-Demo")
    la = capture.CaptureLink(str(tmp_path / "A"), Recorder())
    lb = capture.CaptureLink(str(tmp_path / "B"), Recorder())
    drop_capture(tmp_path / "A", deal="1", login="50001")
    drop_capture(tmp_path / "B", deal="1", login="60002", server="Other-Demo")
    assert la.intake(a.key, "50001", "Synthetic-Demo", T0) == 1
    assert lb.intake(b.key, "60002", "Other-Demo", T0) == 1
    # Terminal A's folder never yields B's capture, even under B's identity.
    assert la.intake(b.key, "60002", "Other-Demo", T0) == 0
    assert la.queue(a.key).dir != lb.queue(b.key).dir


def test_symbol_digits_are_reported_once_and_only_when_mt5_knows_them(tmp_path):
    state = authorize()
    fake, _ = terminal_with_data(tmp_path)
    fake.positions = []
    fake.deals = [Deal(1, 1001, 900, T0 - 60, 0, 0, 0, "XAUUSD", 1.0, 2650.5, 0.0, -3.5, 0.0, 0.0), Deal(2, 1002, 901, T0 - 30, 0, 0, 0, "NOSUCH", 1.0, 1.0, 0.0, 0.0, 0.0, 0.0)]
    rec = Recorder()
    w = make_worker(fake, rec, [state.key], lambda: float(T0))
    w.step()
    symbols = [s for m in rec.messages for s in m.get("symbols", [])]
    assert {"symbol": "XAUUSD", "digits": 2} in symbols and all(s["symbol"] != "NOSUCH" for s in symbols)
    first = len(symbols)
    w.runs[state.key].full = True
    w.step()
    assert len([s for m in rec.messages for s in m.get("symbols", [])]) == first


def test_install_copies_only_its_own_files_into_the_terminal(tmp_path, monkeypatch):
    bundle = tmp_path / "bundle" / "mql5"
    bundle.mkdir(parents=True)
    (bundle / "TradeAxisCapture.mq5").write_text("// source", encoding="ascii")
    (bundle / "TradeAxisCapture.ex5").write_bytes(b"EX5")
    monkeypatch.setattr(capture, "bundled_dir", lambda: bundle)
    data = tmp_path / "terminal"
    other = data / "MQL5" / "Experts" / "Mine.ex5"
    other.parent.mkdir(parents=True)
    other.write_bytes(b"owner's own")
    message = capture.install(str(data))
    assert "Installed" in message and capture.installed(str(data))
    assert sorted(p.name for p in (data / "MQL5" / "Experts" / "TradeAxis").iterdir()) == ["TradeAxisCapture.ex5", "TradeAxisCapture.mq5"]
    assert other.read_bytes() == b"owner's own"


# ---------- P2J-R1 final corrections ----------

def test_burst_beyond_every_queue_is_recorded_unavailable_never_dropped_or_made_up(tmp_path):
    state = authorize()
    fake, data = terminal_with_data(tmp_path)
    rec = Recorder()
    consenting(rec)
    now = [float(T0)]
    w = make_worker(fake, rec, [state.key], lambda: now[0])
    w.step()
    # The EA's own overflow records (it ran out of capture slots, or could not capture within 60 s) reach TradeAxis as unavailable.
    drop_capture(data, deal="11", image=None, status="unavailable", reason="queue_full")
    drop_capture(data, deal="12", side="exit", image=None, status="unavailable", reason="busy")
    rec.capture_answers = [Answer(200, {"ok": True, "done": True, "status": "unavailable"})] * 2
    for _ in range(2):
        now[0] += 1
        w.step()
    sent = {(c["deal"], c["unavailable"]) for c in rec.captures}
    assert sent == {("11", "queue_full"), ("12", "busy")}
    assert all(c["image"] is None for c in rec.captures) and rec.uploads == []


def test_server_queue_full_for_a_day_turns_the_image_into_an_unavailable_record(tmp_path):
    link = capture.CaptureLink(str(tmp_path), Recorder())
    drop_capture(tmp_path, deal="21")
    link.intake("k", "50001", "Synthetic-Demo", T0)
    q = link.queue("k")
    link.client.capture_answers = [Answer(429, {"ok": False, "code": "queue_full", "error": "full"})]
    link.upload_one("k", "tok", "50001", "Synthetic-Demo", T0 + 10)
    assert q.items()[0].sha256 is not None  # retried later, image kept
    later = T0 + capture.QUEUE_FULL_GIVE_UP + 3600
    item = q.items()[0]
    item.next_try = 0
    q.save(item)
    link.client.capture_answers = [Answer(429, {"ok": False, "code": "queue_full", "error": "full"})]
    link.upload_one("k", "tok", "50001", "Synthetic-Demo", later)
    item = q.items()[0]
    assert item.sha256 is None and item.reason == "queue_full" and not q.image(item).exists()
    link.client.capture_answers = [Answer(200, {"ok": True, "done": True, "status": "unavailable"})]
    link.upload_one("k", "tok", "50001", "Synthetic-Demo", later + 1)
    assert link.client.captures[-1]["unavailable"] == "queue_full" and q.items() == []


def test_broker_disabled_expert_advisors_turn_capture_off_and_keep_synchronizing(tmp_path):
    state = authorize()
    fake, data = terminal_with_data(tmp_path)
    rec = Recorder()
    consenting(rec)
    now = [float(T0)]
    w = make_worker(fake, rec, [state.key], lambda: now[0])
    WithExperts = namedtuple("WithExperts", fake.acct._fields + ("trade_expert",))
    fake.acct = WithExperts(*fake.acct, False)  # MT5's ACCOUNT_TRADE_EXPERT, as the broker set it
    drop_capture(data, deal="31")
    w.step()
    now[0] += 1
    w.step()
    assert capture.read_kv(capture.capture_dir(str(data)) / "control.txt")["until"] == "0"
    assert rec.captures == [] and rec.uploads == []
    assert (None, "not_permitted") in rec.states
    assert rec.messages  # ordinary synchronization continued
    assert capture.describe("not_permitted") == "Not permitted by the broker"


def test_two_terminals_pause_one_the_other_keeps_capturing(tmp_path):
    a, b = authorize("50001"), authorize("50002")
    fa, da = terminal_with_data(tmp_path, "ta")
    fb, db = terminal_with_data(tmp_path, "tb")
    from fake_mt5 import account
    fb.acct = account(login=50002)
    rec = Recorder()
    consenting(rec)
    rec.answers = rec.answers * 2
    now = [float(T0)]
    wa = make_worker(fa, rec, [a.key], lambda: now[0])
    wb = make_worker(fb, rec, [b.key], lambda: now[0])
    wb.path = "C:/MT5b/terminal64.exe"
    wa.step()
    wb.step()
    wa.command("pause", a.key)
    now[0] += 1
    wa.step()
    wb.step()
    assert capture.read_kv(capture.capture_dir(str(da)) / "control.txt")["until"] == "0"
    assert int(capture.read_kv(capture.capture_dir(str(db)) / "control.txt")["until"]) > now[0]
    assert wb.runs[b.key].status != "paused" and not b.paused
