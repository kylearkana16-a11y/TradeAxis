import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields, toAccount } from "@/lib/accounts/account-input";
import { monthTotals } from "@/lib/analytics/calendar";
import { monthlyValues } from "@/lib/analytics/monthly";
import { rateBook, toReportingTrades } from "@/lib/finance/fx";
import { overviewData } from "@/lib/finance/overview";
import { applySettlements } from "@/lib/finance/settlement";
import { buildReport } from "@/lib/report-builder";
import type { ReportSettings } from "@/lib/reports";
import { parseBatch, type SyncDeal } from "@/lib/connector/protocol";
import { realizedR, summarizeR } from "@/lib/finance/r-multiple";
import { suggestDealMapping, type Mt5Options } from "@/lib/mt5-import";

/*
 * P2J database tests: the real connector code (pairing, approval, ingestion, rebuild) as the restricted app role, under row level security, on
 * a disposable database created by tests/db/setup.ts. Accounts, tickets and amounts are synthetic. Letters refer to the P2J acceptance list.
 */

type Connector = typeof import("@/server/dal/connector");
const admin = new Client(inject("adminUrl"));
let connector: Connector;
let sha256: (s: string) => string;
let accounts: typeof import("@/server/dal/accounts");
let imports: typeof import("@/server/dal/imports");
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
let trading: typeof import("@/server/dal/trading");
let analytics: typeof import("@/server/dal/analytics");
let currency: typeof import("@/server/dal/currency");

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  connector = await import("@/server/dal/connector");
  ({ sha256 } = await import("@/server/connector-auth"));
  accounts = await import("@/server/dal/accounts");
  imports = await import("@/server/dal/imports");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  trading = await import("@/server/dal/trading");
  analytics = await import("@/server/dal/analytics");
  currency = await import("@/server/dal/currency");
  await admin.connect();
});
afterAll(() => admin.end());

type Viewer = { sub: string };
type Account = { id: string; login: string; server: string };
const count = async (sql: string, args: unknown[] = []) => Number((await admin.query(sql, args)).rows[0].n);

async function newUser() {
  const viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  return { viewer, workspace: workspace.id };
}
async function addAccount(viewer: Viewer, raw: Record<string, string> = {}): Promise<Account> {
  const parsed = parseAccountFields(
    {
      type: "Personal Live", provider: "Synthetic Broker", label: `Demo ${Math.random()}`, login: String(100_000 + Math.floor(Math.random() * 1e8)),
      server: "Synthetic-Demo", status: "Active", size: "", openedOn: "2026-11-01", openingBalance: "", ...raw,
    },
    "2026-12-23",
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return (await accounts.createAccount(viewer, parsed.value, firmKey(parsed.value.providerName))).account;
}

const terminal = { build: 5000, connected: true, offsetMinutes: 0 };
const identityOf = (a: Pick<Account, "login" | "server">, over: Record<string, string> = {}) =>
  ({ login: a.login, server: a.server, company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging", ...over }) as const;

interface Device {
  token: string;
  hash: string;
  deviceId: string;
  seq: number;
  account: Account;
}
async function pair(viewer: Viewer, account: Account, over: Record<string, string> = {}) {
  const { code, deviceId } = await connector.createPairing(viewer);
  const answer = await connector.pairConnector({ v: 1, code, identity: identityOf(account, over) as never, terminal });
  expect(answer.status).toBe(200);
  const token = (answer.body as { token: string }).token;
  return { token, hash: sha256(token), deviceId, seq: 0, account } satisfies Device;
}
async function connect(viewer: Viewer, account: Account, zone = "UTC") {
  const device = await pair(viewer, account);
  await connector.approveDevice(viewer, device.deviceId, zone);
  return device;
}

const deal = (over: Partial<SyncDeal>): SyncDeal => ({
  ticket: "1", order: null, position: null, time: "2026.12.01 09:00:00", type: "buy", entry: "in", symbol: "XAUUSD", volume: "0.50", price: "2650.12",
  profit: "0.00", commission: "-3.50", swap: "0.00", fee: "0.00", sl: null, tp: null, reason: "client", riskMoney: null, rewardMoney: null, ...over,
});
/** One closed position of two deals, the same broker values as the P2I CSV test file position(n): net +266.65. */
const closed = (n: number, o: { day?: string; risk?: string | null; reward?: string | null; profit?: string; reason?: SyncDeal["reason"] } = {}): SyncDeal[] => {
  const day = o.day ?? "2026.12.01";
  const position = String(9000 + n);
  return [
    deal({ ticket: String(1000 + 2 * n), order: String(5000 + 2 * n), position, time: `${day} 09:00:00`, sl: "2640.00", tp: "2680.00", riskMoney: o.risk === undefined ? "500.00" : o.risk, rewardMoney: o.reward === undefined ? "1500.00" : o.reward }),
    deal({ ticket: String(1001 + 2 * n), order: String(5001 + 2 * n), position, time: `${day} 10:30:00`, type: "sell", entry: "out", price: "2655.62", fee: "-0.25", swap: "-1.10", profit: o.profit ?? "275.00", reason: o.reason ?? "tp" }),
  ];
};
const account = { balance: "50000.00", equity: "50010.00", profit: "10.00", margin: "120.00", freeMargin: "49890.00", marginLevel: "41675.00", credit: "0.00" };
function message(device: Device, over: Record<string, unknown> = {}) {
  device.seq++;
  return {
    v: 1, batchId: randomUUID(), seq: device.seq, sentAt: new Date().toISOString(), identity: identityOf(device.account), terminal, account,
    positions: [], orders: [], deals: [], history: { from: "1970.01.01 00:00:00", to: "2026.12.20 00:00:00", complete: true }, ...over,
  };
}
const send = (device: Device, over: Record<string, unknown> = {}) => connector.ingestBatch(device.hash, parseBatch(message(device, over)));
const tradesOf = async (accountId: string) =>
  (await admin.query("SELECT * FROM app.trades WHERE account_id = $1 AND voided_at IS NULL ORDER BY external_key", [accountId])).rows;

describe("P2J pairing and authorization", () => {
  test("A: invalid, expired and reused codes are refused; a paired device waits for approval and stores nothing", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    expect((await connector.pairConnector({ v: 1, code: "ABCDEFGH23", identity: identityOf(a) as never, terminal })).status).toBe(401);
    const expired = await connector.createPairing(viewer);
    await admin.query("UPDATE app.connector_devices SET pairing_expires_at = now() - interval '1 second' WHERE id = $1", [expired.deviceId]);
    expect((await connector.pairConnector({ v: 1, code: expired.code, identity: identityOf(a) as never, terminal })).status).toBe(401);

    const device = await pair(viewer, a);
    const { code } = await connector.createPairing(viewer);
    await connector.pairConnector({ v: 1, code, identity: identityOf(a) as never, terminal });
    expect((await connector.pairConnector({ v: 1, code, identity: identityOf(a) as never, terminal })).status).toBe(401);
    const pending = await send(device, { deals: closed(1) });
    expect(pending).toMatchObject({ status: 202, body: { status: "pending" } });
    expect(await count("SELECT count(*) n FROM app.trade_deals WHERE account_id = $1", [a.id])).toBe(0);
    // Only hashes are stored.
    const stored = (await admin.query("SELECT token_hash FROM app.connector_devices WHERE id = $1", [device.deviceId])).rows[0];
    expect(stored.token_hash).toBe(device.hash);
    expect(JSON.stringify((await admin.query("SELECT * FROM app.connector_devices")).rows)).not.toContain(device.token);
  });

  test("B: a device whose account is unknown cannot be approved; wrong login or currency is refused and stores nothing", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const orphan = await pair(viewer, { ...a, login: "424242" });
    await expect(connector.approveDevice(viewer, orphan.deviceId, "UTC")).rejects.toThrow(/No account in your workspace matches/);
    await expect(connector.approveDevice(viewer, (await pair(viewer, a)).deviceId, "Not/AZone")).rejects.toThrow(/time zone/);

    const device = await connect(viewer, a);
    const switched = await connector.ingestBatch(device.hash, parseBatch({ ...message(device), identity: identityOf({ login: "777777", server: a.server }) }));
    expect(switched).toMatchObject({ status: 409, body: { code: "identity" } });
    const currency = await connector.ingestBatch(device.hash, parseBatch({ ...message(device), identity: identityOf(a, { currency: "EUR" }) }));
    expect(currency.status).toBe(409);
    expect(await count("SELECT count(*) n FROM app.trade_deals WHERE account_id = $1", [a.id])).toBe(0);
    const data = await connector.listConnectorData(viewer);
    expect(data.sync[a.id]).toMatchObject({ state: "failed" });
  });

  test("O + P: revocation stops the token at once and keeps the data; another workspace can neither see nor approve nor write", async () => {
    const owner = await newUser();
    const stranger = await newUser();
    const a = await addAccount(owner.viewer);
    const device = await connect(owner.viewer, a);
    expect((await send(device, { deals: closed(1) })).status).toBe(200);
    expect(await tradesOf(a.id)).toHaveLength(1);

    const waiting = await pair(owner.viewer, a);
    await expect(connector.approveDevice(stranger.viewer, waiting.deviceId, "UTC")).rejects.toThrow(/no longer waiting/);
    await expect(connector.revokeDevice(stranger.viewer, device.deviceId)).rejects.toThrow(/no longer exists/);
    await expect(connector.liveAccount(stranger.viewer, a.id)).resolves.toMatchObject({ positions: [], snapshot: null });
    expect((await connector.listConnectorData(stranger.viewer)).devices).toEqual([]);
    // A stranger's own connector is bound to the stranger's workspace and cannot reach the owner's account.
    const theirs = await connect(stranger.viewer, await addAccount(stranger.viewer));
    const intruder = await connector.ingestBatch(theirs.hash, parseBatch({ ...message(theirs), identity: identityOf(a) }));
    expect(intruder.status).toBe(409);

    await connector.revokeDevice(owner.viewer, device.deviceId);
    expect((await send(device, { deals: closed(2) })).status).toBe(401);
    expect(await tradesOf(a.id)).toHaveLength(1);
    // The paired device still waiting for approval belongs to no account yet, so the account itself is disconnected.
    expect((await connector.listConnectorData(owner.viewer)).sync[a.id]).toMatchObject({ state: "disconnected" });
    await connector.disconnectAccount(owner.viewer, a.id);
    expect((await connector.listConnectorData(owner.viewer)).devices.filter((d) => d.status !== "revoked")).toEqual([expect.objectContaining({ status: "pending" })]);
    expect((await connector.listConnectorData(owner.viewer)).sync[a.id]).toMatchObject({ state: "disconnected" });
  });
});

describe("P2J synchronization", () => {
  test("C, D, E: two accounts stay apart; positions, orders and MT5 floating P&L are replaced as reported; unchanged figures write nothing", async () => {
    const { viewer } = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const [da, db] = [await connect(viewer, a), await connect(viewer, b)];
    const position = { ticket: "8801", symbol: "EURUSD", type: "buy", volume: "1.00", priceOpen: "1.10000", time: "2026.12.20 08:00:00", priceCurrent: "1.10100", sl: "1.09500", tp: null, profit: "100.00", swap: "-2.00" };
    const order = { ticket: "8802", symbol: "EURUSD", type: "buy_limit", volume: "0.50", price: "1.09000", stopLimit: null, sl: null, tp: null, state: "placed", time: "2026.12.20 08:05:00", expiration: null };
    expect((await send(da, { positions: [position], orders: [order], account: { ...account, profit: "98.00" } })).status).toBe(200);
    expect((await send(db, { deals: closed(1) })).status).toBe(200);

    const live = await connector.liveAccount(viewer, a.id);
    expect(live.positions).toEqual([expect.objectContaining({ ticket: "8801", direction: "Buy", profit: "100.00", stopLoss: "1.095", takeProfit: null })]);
    expect(live.orders).toEqual([expect.objectContaining({ ticket: "8802", type: "buy_limit" })]);
    expect(live.snapshot).toMatchObject({ balance: "50000.00", equity: "50010.00", floatingPl: "98.00", marginLevel: "41675.00" });
    expect(await tradesOf(a.id)).toHaveLength(0);
    expect(await tradesOf(b.id)).toHaveLength(1);
    expect((await connector.liveAccount(viewer, b.id)).positions).toEqual([]);

    const snapshots = await count("SELECT count(*) n FROM app.account_snapshots WHERE account_id = $1", [a.id]);
    await send(da, { positions: [position], orders: [order], account: { ...account, profit: "98.00" } });
    expect(await count("SELECT count(*) n FROM app.account_snapshots WHERE account_id = $1", [a.id])).toBe(snapshots);
    // P2J-R: a floating-only change is stored at most every 30 seconds; the last snapshot is made older than that.
    await admin.query("UPDATE app.account_snapshots SET observed_at = observed_at - interval '31 seconds' WHERE account_id = $1", [a.id]);
    await send(da, { positions: [], orders: [] });
    expect(await connector.liveAccount(viewer, a.id)).toMatchObject({ positions: [], orders: [] });
    // The account page reads MT5's own profit, never equity minus balance.
    const record = (await accounts.listAccountData(viewer)).accounts.find((r) => r.id === a.id)!;
    expect(record.snapshot).toMatchObject({ source: "sync", floatingPl: "10.00" });
    expect(record.connection?.sync).toMatchObject({ state: "connected", current: true });
    // The confirmed zone reaches the account record: the MT5 import page offers it before the zone of an earlier import.
    expect(record.connection?.brokerTimezone).toBe("UTC");
  });

  test("F, G, H, T: partial closes, costs, close reasons and MT5 entry risk give exact net and realized R; events are unique", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a, "MT5/NewYork+7");
    const p = "9100";
    const deals = [
      deal({ ticket: "2001", order: p, position: p, time: "2026.12.02 10:00:00", volume: "1.00", sl: "2640.00", tp: "2665.00", riskMoney: "50.00", rewardMoney: "150.00" }),
      deal({ ticket: "2002", order: "2102", position: p, time: "2026.12.02 11:00:00", type: "sell", entry: "out", volume: "0.40", price: "2660.00", profit: "60.00", commission: "-1.00", reason: "client" }),
      deal({ ticket: "2003", order: "2103", position: p, time: "2026.12.02 12:00:00", type: "sell", entry: "out", volume: "0.60", price: "2665.00", profit: "99.00", commission: "-1.50", swap: "-2.00", reason: "tp" }),
    ];
    expect((await send(device, { deals })).status).toBe(200);
    const [trade] = await tradesOf(a.id);
    // 60 + 99 − 3.50 − 1.00 − 1.50 − 2.00 = 151.00; opened 10:00 NY+7 in December = 08:00 UTC.
    expect(trade).toMatchObject({ external_key: "POSITION:9100", source_timezone: "MT5/NewYork+7", import_batch_id: null });
    expect(trade.recorded_net).toBe("151.00");
    expect(trade.original_risk).toBe("50.00");
    expect(trade.opened_at.toISOString()).toBe("2026-12-02T08:00:00.000Z");
    const saved = (await trading.listTrading(viewer)).trades.find((t) => t.id === trade.id)!;
    expect(saved).toMatchObject({ source: "Sync", initialRisk: 50, riskSource: "mt5", plannedRr: 3, stopLoss: 2640, takeProfit: 2665 });
    expect(realizedR(saved)).toBeCloseTo(3.02, 10);

    const kinds = async () => (await admin.query("SELECT kind, count(*)::int n FROM app.trading_events WHERE account_id = $1 GROUP BY 1 ORDER BY 1", [a.id])).rows;
    expect(await kinds()).toEqual([{ kind: "full_close", n: 1 }, { kind: "partial_close", n: 1 }, { kind: "position_opened", n: 1 }, { kind: "tp_executed", n: 1 }]);
    // I: the same deals again (a retry or an overlapping resend) change nothing.
    await send(device, { deals });
    expect(await tradesOf(a.id)).toHaveLength(1);
    expect(await count("SELECT count(*) n FROM app.trade_deals WHERE account_id = $1", [a.id])).toBe(3);
    expect(await kinds()).toHaveLength(4);
  });

  test("T, U: R uses signed trade values; a loss of half the risk is −0.5R; without MT5 risk R is N/A, never −1R", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    // net = profit − 3.50 − 3.50 − 0.25 − 1.10; profits chosen for nets of −25.00, −75.00 and +150.00 against 50.00 of risk.
    await send(device, { deals: [...closed(1, { risk: "50.00", profit: "-16.65", reason: "client" }), ...closed(2, { risk: "50.00", profit: "-66.65", reason: "sl" }), ...closed(3, { risk: "50.00", profit: "158.35" }), ...closed(4, { risk: null, reward: null, profit: "-41.65", reason: "sl" })] });
    const trades = (await trading.listTrading(viewer)).trades.filter((t) => t.account === a.id).sort((x, y) => x.ticket!.localeCompare(y.ticket!));
    expect(trades.map((t) => t.net)).toEqual([-25, -75, 150, -50]);
    expect(trades.map(realizedR)).toEqual([-0.5, -1.5, 3, null]);
    expect(summarizeR(trades)).toEqual({ total: 1, covered: 3, count: 4 });
    expect(trades[3]).toMatchObject({ initialRisk: null, plannedRr: null });
  });

  test("I, J, N: replays and older sequences are refused; out-of-order deals and paged backfill rebuild the trade once", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    const [opening, closing] = closed(1);
    const first = message(device, { deals: [closing], history: { from: "1970.01.01 00:00:00", to: "2026.12.01 10:30:00", complete: false } });
    expect((await connector.ingestBatch(device.hash, parseBatch(first))).status).toBe(200);
    expect(await tradesOf(a.id)).toHaveLength(0);
    expect((await connector.listConnectorData(viewer)).sync[a.id]).toMatchObject({ state: "synchronizing" });
    // The identical message again is acknowledged as a duplicate; an older sequence with another id is refused.
    expect(await connector.ingestBatch(device.hash, parseBatch(first))).toMatchObject({ status: 200, body: { duplicate: true } });
    expect((await connector.ingestBatch(device.hash, parseBatch({ ...first, batchId: randomUUID() }))).status).toBe(409);
    expect((await send(device, { deals: [opening] })).status).toBe(200);
    const [trade] = await tradesOf(a.id);
    expect(trade.recorded_net).toBe("266.65");
    expect(await count("SELECT count(*) n FROM app.trade_deals WHERE trade_id = $1", [trade.id])).toBe(2);
    expect((await connector.listConnectorData(viewer)).sync[a.id]).toMatchObject({ state: "connected" });
  });

  test("M: offline and stale are derived from real messages; values stay with their time", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await send(device);
    await send(device, { terminal: { ...terminal, connected: false } });
    expect((await connector.listConnectorData(viewer)).sync[a.id]).toMatchObject({ state: "stale", current: false });
    await admin.query("UPDATE app.connector_devices SET last_seen_at = now() - interval '10 minutes' WHERE id = $1", [device.deviceId]);
    const offline = (await connector.listConnectorData(viewer)).sync[a.id];
    expect(offline).toMatchObject({ state: "offline", current: false });
    expect(offline.lastSuccessAt).not.toBeNull();
    await send(device);
    expect((await connector.listConnectorData(viewer)).sync[a.id]).toMatchObject({ state: "connected" });
    expect(await count("SELECT count(*) n FROM app.trading_events WHERE account_id = $1 AND kind IN ('connection_lost', 'connection_restored', 'sync_stale')", [a.id])).toBe(3);
  });
});

describe("P2J reconciliation, journal and ledger", () => {
  const HEADER = ["Time", "Deal", "Order", "Position", "Symbol", "Type", "Direction", "Volume", "Price", "S / L", "T / P", "Commission", "Fee", "Swap", "Profit", "Comment"];
  const options: Mt5Options = { headerLine: 2, timeZone: "UTC", dateOrder: "ymd", decimal: "." };
  const csvOf = (a: Account, deals: SyncDeal[]) =>
    [
      `Account:,"${a.login} (USD, ${a.server}, demo, Hedge)"`, HEADER.join(","),
      ...deals.map((d) => [d.time, d.ticket, d.order, d.position, d.symbol, d.type, d.entry, d.volume, d.price, d.sl ?? "", "", d.commission, d.fee, d.swap, d.profit, ""].join(",")),
    ].join("\r\n");
  const importCsv = async (viewer: Viewer, a: Account, deals: SyncDeal[]) => {
    const data = { fileName: "deals.csv", format: "csv" as const, text: csvOf(a, deals), bytes: null, mapping: suggestDealMapping(HEADER), options };
    const preview = await imports.previewImport(viewer, data);
    return { preview, result: await imports.confirmImport(viewer, data, preview.digest, {}) };
  };

  test("K: import first, sync afterwards: same trade id, journal and strategy kept, missing deals linked, nothing duplicated", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    await importCsv(viewer, a, closed(1));
    const [imported] = await tradesOf(a.id);
    await trading.saveJournalEntry(viewer, imported.id, { strategyId: null, notes: "Held to target", lesson: "Patience", improvements: "", initialRisk: "100.00", plannedRr: "", plannedRisk: "", plannedReward: "" });
    const device = await connect(viewer, a);
    await send(device, { deals: closed(1) });
    const after = await tradesOf(a.id);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: imported.id, import_batch_id: imported.import_batch_id, recorded_net: "266.65", initial_risk: "100.00", original_risk: "500.00" });
    expect((await admin.query("SELECT notes, lesson FROM app.journal_entries WHERE trade_id = $1", [imported.id])).rows[0]).toEqual({ notes: "Held to target", lesson: "Patience" });
  });

  test("K2: a closing deal the import did not keep arrives by sync: linked to the imported trade and recorded as a full close", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    await importCsv(viewer, a, closed(2));
    const [imported] = await tradesOf(a.id);
    // An MT5 report import can leave a closing deal unstored (identical closes it cannot pair, P2I-R); the trade itself is recorded.
    await admin.query("DELETE FROM app.trade_deals WHERE account_id = $1 AND entry = 'out'", [a.id]);
    const device = await connect(viewer, a);
    await send(device, { deals: closed(2) });
    expect(await tradesOf(a.id)).toEqual([expect.objectContaining({ id: imported.id, recorded_net: "266.65" })]);
    const linked = await admin.query("SELECT count(*)::int n FROM app.trade_deals WHERE account_id = $1 AND trade_id = $2", [a.id, imported.id]);
    expect(linked.rows[0].n).toBe(2);
    const events = await admin.query("SELECT kind FROM app.trading_events WHERE account_id = $1 AND kind LIKE '%close' ORDER BY kind", [a.id]);
    expect(events.rows).toEqual([{ kind: "full_close" }]);
  });

  test("L: sync first, import afterwards: the import reports a duplicate and adds nothing", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    await send(await connect(viewer, a), { deals: closed(1) });
    const { preview, result } = await importCsv(viewer, a, closed(1));
    expect(preview.review.positions[0].status).toBe("duplicate");
    expect(result.counts).toMatchObject({ imported: 0, duplicate: 1 });
    expect(await tradesOf(a.id)).toHaveLength(1);
  });

  test("a synchronized position that resembles a historical manual trade waits for the owner; it is never merged automatically", async () => {
    const { viewer, workspace } = await newUser();
    const a = await addAccount(viewer);
    const manual = randomUUID();
    await admin.query(
      "INSERT INTO app.trades (id, workspace_id, account_id, trading_day, symbol, direction, recorded_net) VALUES ($1, $2, $3, '2026-12-01', 'XAUUSD', 'Buy', '250.00')",
      [manual, workspace, a.id],
    );
    const device = await connect(viewer, a);
    await send(device, { deals: [...closed(1), ...closed(2, { day: "2026.12.03" })] });
    expect((await tradesOf(a.id)).map((t) => t.external_key)).toEqual(["POSITION:9002", null]);
    const live = await connector.liveAccount(viewer, a.id);
    expect(live.candidates).toEqual([expect.objectContaining({ position: "9001", manualTradeIds: [manual] })]);
    await connector.resolveCandidate(viewer, a.id, "9001", "same", manual);
    expect((await connector.liveAccount(viewer, a.id)).candidates).toEqual([]);
    expect(await count("SELECT count(*) n FROM app.trade_deals WHERE trade_id = $1", [manual])).toBe(2);
    await send(device, { deals: closed(1) });
    expect(await tradesOf(a.id)).toHaveLength(2);
    expect((await admin.query("SELECT recorded_net FROM app.trades WHERE id = $1", [manual])).rows[0].recorded_net).toBe("250.00");
  });

  test("Q, R, S, Y: journal edits survive later syncs; demo results stay demo; no trade, deposit or withdrawal reaches the ledger", async () => {
    const { viewer, workspace } = await newUser();
    const a = await addAccount(viewer);
    await admin.query("UPDATE app.accounts SET environment = 'demo' WHERE id = $1", [a.id]);
    const device = await connect(viewer, a);
    const deposit = deal({ ticket: "3001", type: "balance", entry: null, symbol: null, volume: "0", price: "0", profit: "50000.00", commission: "0.00", reason: "client" });
    const withdrawal = deal({ ticket: "3002", type: "balance", entry: null, symbol: null, volume: "0", price: "0", profit: "-1000.00", commission: "0.00", time: "2026.12.05 09:00:00", reason: "client" });
    await send(device, { deals: [deposit, ...closed(1)] });
    const [trade] = await tradesOf(a.id);
    await trading.saveJournalEntry(viewer, trade.id, { strategyId: null, notes: "Synced, then annotated", lesson: "", improvements: "Scale out", initialRisk: "", plannedRr: "", plannedRisk: "", plannedReward: "" });
    await send(device, { deals: [withdrawal, ...closed(1), ...closed(2)] });
    const journal = (await trading.listTrading(viewer)).journal[trade.id];
    expect(journal).toMatchObject({ notes: "Synced, then annotated", improvements: "Scale out" });
    expect(await count("SELECT count(*) n FROM app.ledger_entries WHERE workspace_id = $1", [workspace])).toBe(0);
    expect((await connector.liveAccount(viewer, a.id)).balanceHistory.map((b) => b.amount)).toEqual(["-1000.00", "50000.00"]);
    expect((await admin.query("SELECT environment FROM app.accounts WHERE id = $1", [a.id])).rows[0].environment).toBe("demo");
    expect(await tradesOf(a.id)).toHaveLength(2);
  });

  test("W, X: synced trades give one net P&L on Overview, Calendar, Monthly and Reports; a EUR account converts with its day's rate and keeps R", async () => {
    const { viewer } = await newUser();
    const usd = await addAccount(viewer);
    const eur = await addAccount(viewer, { currency: "EUR", server: "Synthetic-EUR" });
    const a = await connect(viewer, usd);
    // +266.65 (risk 500), a stop-loss loss of 250 + 8.35 costs = −258.35 (risk 500), +266.65 without MT5 risk; a deposit that is no trade.
    const loss = closed(2, { day: "2026.12.02", profit: "-250.00", reason: "sl" });
    const deposit = deal({ ticket: "77", type: "balance", entry: null, symbol: null, volume: "0", price: "0", profit: "5000.00", commission: "0.00", time: "2026.12.01 08:00:00", reason: "client" });
    expect((await send(a, { deals: [...closed(1), ...loss, ...closed(3, { day: "2026.12.03", risk: null, reward: null }), deposit] })).status).toBe(200);
    // The EUR account: one position of net 270.00 (278.35 − 8.35 costs), risk 500 EUR.
    const pairing = await pair(viewer, eur, { currency: "EUR" });
    await connector.approveDevice(viewer, pairing.deviceId, "UTC");
    const eurIdentity = identityOf(eur, { currency: "EUR" });
    expect((await send(pairing, { identity: eurIdentity, deals: closed(4, { profit: "278.35" }) })).status).toBe(200);
    await currency.createExchangeRate(viewer, { id: randomUUID(), base: "EUR", quote: "USD", date: "2026-12-01", rate: "1.10", source: "Test fixture", reference: "" }, "2026-12-23");

    const read = await analytics.loadWorkspaceRecords(viewer);
    const accts = read.accounts.map(toAccount);
    const { converted, unconverted } = toReportingTrades(read.trades, accts, rateBook(read.rates), "USD");
    expect(unconverted).toHaveLength(0);
    const eurTrade = converted.find((t) => t.account === eur.id)!;
    expect([eurTrade.net, realizedR(eurTrade)]).toEqual([297, 0.54]);
    const usdTrades = converted.filter((t) => t.account === usd.id);
    expect(usdTrades.map((t) => t.net).sort((x, y) => x - y)).toEqual([-258.35, 266.65, 266.65]);
    expect(summarizeR(usdTrades)).toMatchObject({ covered: 2, count: 3 });

    // 266.65 − 258.35 + 266.65 + 297.00 = 571.95 on every page, computed by the shared engine from the same records.
    const p = { accounts: accts, trades: converted, cash: applySettlements(read.cash, read.settlements), strategies: read.strategies };
    expect(p.cash).toHaveLength(0);
    expect(overviewData({ ...p, period: "all", type: "all", accountId: "all" }).stats.net).toBe(571.95);
    expect(monthTotals(converted, null, { from: "2026-12-01", to: "2026-12-31" }).stats.net).toBe(571.95);
    expect(Object.fromEntries(monthlyValues("net", 2026, { ...p, scope: "all", environment: "all", type: "all" }, "2026-12-31").map((m) => [m.id, m.value]))["2026-12"]).toBe(571.95);
    const settings: ReportSettings = {
      type: "portfolio", scope: "all", from: "2026-12-01", to: "2026-12-31", strategyId: "all", firm: "all", accountType: "all", category: "all",
      group: "all", status: "all", deductibility: "all", currency: "USD", maskLogins: true, includeTrades: true, includeCertificates: false,
    };
    expect(buildReport({ ...p, unconvertedTrades: unconverted }, settings)!.figures.find((f) => f.label === "Realized net P&L")!.value).toBe(571.95);
    expect(await count("SELECT count(*) n FROM app.ledger_entries WHERE workspace_id = (SELECT workspace_id FROM app.accounts WHERE id = $1)", [usd.id])).toBe(0);
  });

  test("security: RLS and grants on the new tables, lookup functions return ids only for a live exact hash", async () => {
    const tables = (await admin.query(
      "SELECT relname FROM pg_class WHERE relnamespace = 'app'::regnamespace AND relname IN ('connector_devices', 'open_positions', 'pending_orders', 'trading_events') AND relrowsecurity ORDER BY 1",
    )).rows.map((r) => r.relname);
    expect(tables).toEqual(["connector_devices", "open_positions", "pending_orders", "trading_events"]);
    const grants = (await admin.query(
      "SELECT table_name, string_agg(privilege_type, ',' ORDER BY privilege_type) p FROM information_schema.role_table_grants WHERE grantee = 'tradeaxis_app' AND table_name IN ('connector_devices', 'trading_events') GROUP BY 1 ORDER BY 1",
    )).rows;
    expect(grants).toEqual([{ table_name: "connector_devices", p: "DELETE,INSERT,SELECT" }, { table_name: "trading_events", p: "INSERT,SELECT" }]);
    const app = new Client(inject("appUrl"));
    await app.connect();
    try {
      expect((await app.query("SELECT * FROM app.connector_device('not a hash')")).rows).toEqual([]);
      expect((await app.query("SELECT * FROM app.connector_pairing($1)", ["0".repeat(64)])).rows).toEqual([]);
      // Without claims the app role sees no device at all.
      expect((await app.query("SELECT count(*)::int n FROM app.connector_devices")).rows[0].n).toBe(0);
      await expect(app.query("UPDATE app.connector_devices SET workspace_id = gen_random_uuid()")).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });
});
