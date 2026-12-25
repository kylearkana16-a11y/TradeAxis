import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields } from "@/lib/accounts/account-input";
import type { LiveEvent } from "@/lib/connector/live";
import { parseBatch, type SyncBatch } from "@/lib/connector/protocol";

/*
 * P2J-R1-R database tests: live messages as the restricted app role under row level security. They are authorized like a synchronization,
 * reach only their own workspace's pages, stop when the connection ends, and store nothing. Synthetic values only.
 */

const admin = new Client(inject("adminUrl"));
let connector: typeof import("@/server/dal/connector");
let captures: typeof import("@/server/dal/captures");
let accounts: typeof import("@/server/dal/accounts");
let hub: typeof import("@/server/live-hub");
let sha256: (s: string) => string;
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  connector = await import("@/server/dal/connector");
  captures = await import("@/server/dal/captures");
  accounts = await import("@/server/dal/accounts");
  hub = await import("@/server/live-hub");
  ({ sha256 } = await import("@/server/connector-auth"));
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  await admin.connect();
});
afterAll(() => admin.end());

type Viewer = { sub: string };
const terminal = { build: 5000, connected: true, offsetMinutes: 0 };
const figures = { balance: "50000.00", equity: "50010.00", profit: "10.00", margin: "120.00", freeMargin: "49890.00", marginLevel: "41675.00", credit: "0.00" };
const position = (over: Record<string, unknown> = {}) => ({
  ticket: "31", symbol: "EURUSD", type: "buy", volume: "1.00", priceOpen: "1.10000", time: "2026.12.01 09:00:00", priceCurrent: "1.10010", sl: "1.09000", tp: "1.12000",
  profit: "10.00", swap: "0.00", ...over,
});

async function setup(viewer?: Viewer) {
  const owner = viewer ?? { sub: randomUUID() };
  const { workspace } = await openWorkspace(owner);
  const login = String(100_000 + Math.floor(Math.random() * 1e8));
  const parsed = parseAccountFields({
    type: "Personal Live", provider: "Synthetic Broker", label: `Live ${login}`, login, server: "Synthetic-Demo", status: "Active", size: "", openedOn: "2026-11-01", openingBalance: "",
  }, "2026-12-23");
  if ("error" in parsed) throw new Error(parsed.error);
  const { account } = await accounts.createAccount(owner, parsed.value, firmKey(parsed.value.providerName));
  const identity = { login, server: "Synthetic-Demo", company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging" } as const;
  const { code, deviceId } = await connector.createPairing(owner);
  const answer = await connector.pairConnector({ v: 1, code, identity, terminal });
  const hash = sha256((answer.body as { token: string }).token);
  let seq = 0;
  let clock = Date.now();
  const batch = (over: Record<string, unknown> = {}) => {
    const value = parseBatch({ v: 1, batchId: randomUUID(), seq: ++seq, sentAt: new Date(++clock).toISOString(), identity, terminal, account: figures, positions: [position()], orders: [], deals: [], ...over });
    if ("error" in value) throw new Error(value.error);
    return value as SyncBatch;
  };
  return { viewer: owner, workspace: workspace.id, account: account.id, deviceId, hash, batch, live: (over = {}) => connector.receiveLive(hash, batch(over)) };
}
const connected = async (viewer?: Viewer) => {
  const s = await setup(viewer);
  await connector.approveDevice(s.viewer, s.deviceId, "UTC");
  return s;
};
function page(workspace: string) {
  const seen: LiveEvent[] = [];
  const f = hub.follow(workspace, (e) => seen.push(e))!;
  return { seen, ...f };
}
const rows = async (workspace: string) => {
  const out: Record<string, unknown> = {};
  for (const table of ["account_snapshots", "open_positions", "pending_orders", "trade_deals", "trades", "sync_runs", "trading_events", "connector_devices", "account_connections"]) {
    out[table] = (await admin.query(`SELECT coalesce(md5(string_agg(t::text, '|' ORDER BY id)), '') h, count(*)::int n FROM app.${table} t WHERE workspace_id = $1`, [workspace])).rows[0];
  }
  return out;
};

describe("P2J-R1-R live messages", () => {
  test("an approved connector's figures, positions and SL/TP reach its open page; nothing at all is stored", async () => {
    const s = await connected();
    const tab = page(s.workspace);
    const before = await rows(s.workspace);
    expect(await s.live()).toMatchObject({ status: 200, body: { ok: true, shown: true, watched: true } });
    for (let i = 1; i <= 20; i++) {
      await s.live({ account: { ...figures, equity: `${50010 - i}.00`, profit: `${10 - i}.00` }, positions: [position({ priceCurrent: `1.10${String(10 - (i % 10)).padStart(3, "0")}`, profit: `${10 - i}.00`, sl: "1.09500" })] });
    }
    expect(await rows(s.workspace)).toEqual(before);
    expect(tab.seen).toHaveLength(21);
    expect(tab.seen.at(-1)).toMatchObject({
      type: "live", account: { accountId: s.account, streaming: true, figures: { equity: "49990.00", floatingPl: "-10.00" }, positions: [{ ticket: "31", stopLoss: "1.09500", takeProfit: "1.12000", profit: "-10.00" }] },
    });
    tab.stop();
    expect(await s.live()).toMatchObject({ body: { watched: false } });
  });

  test("unknown, unapproved and wrongly identified connectors show nothing", async () => {
    const s = await setup();
    const tab = page(s.workspace);
    expect((await s.live()).status).toBe(409);
    expect((await connector.receiveLive(sha256("tax1_unknown"), s.batch())).status).toBe(401);
    await connector.approveDevice(s.viewer, s.deviceId, "UTC");
    const other = { login: "999", server: "Synthetic-Demo", company: "x", currency: "USD", tradeMode: "demo", marginMode: "hedging" };
    expect(await s.live({ identity: other })).toMatchObject({ status: 409, body: { code: "identity" } });
    expect((await s.live({ positions: null })).status).toBe(422);
    expect((await s.live({ sentAt: "2020-01-01T00:00:00Z" })).status).toBe(422);
    expect(tab.seen).toHaveLength(0);
    expect((await s.live()).status).toBe(200);
    tab.stop();
  });

  test("workspaces are isolated; two accounts of one workspace update independently and one ending leaves the other", async () => {
    const a = await connected();
    const b = await connected(a.viewer);
    const stranger = await connected();
    const mine = page(a.workspace);
    const theirs = page(stranger.workspace);
    await a.live();
    await b.live({ account: { ...figures, balance: "777.00" } });
    expect(theirs.seen).toHaveLength(0);
    expect(mine.seen.map((e) => (e as { account: { accountId: string } }).account.accountId)).toEqual([a.account, b.account]);
    await connector.disconnectAccount(a.viewer, a.account);
    expect(mine.seen.at(-1)).toEqual({ type: "gone", accountId: a.account });
    expect((await a.live()).status).toBe(401);
    expect((await b.live()).status).toBe(200);
    mine.stop();
    theirs.stop();
  });

  test("revoke, self-revoke and archive end live figures at the very next message, although the device was just accepted", async () => {
    const revoked = await connected();
    expect((await revoked.live()).status).toBe(200);
    await connector.revokeDevice(revoked.viewer, revoked.deviceId);
    expect((await revoked.live()).status).toBe(401);

    const self = await connected();
    await self.live();
    await connector.revokeSelf(self.hash);
    expect((await self.live()).status).toBe(401);

    const archived = await connected();
    await archived.live();
    await accounts.setAccountArchived(archived.viewer, archived.account, true);
    expect((await archived.live()).status).toBe(409);
  });

  test("a check that overlaps a revoke is not kept: the connector cannot be trusted again from before the revoke", async () => {
    const s = await connected();
    const [, answer] = await Promise.all([connector.revokeDevice(s.viewer, s.deviceId), s.live()]);
    expect([200, 401]).toContain(answer.status);
    expect((await s.live()).status).toBe(401);
  });

  test("a synchronization announces new deals once, pages see pause and resume, and a repeated deal announces nothing", async () => {
    const s = await connected();
    const tab = page(s.workspace);
    const deal = { ticket: "1", order: "1", position: "900", time: "2026.12.01 09:00:00", type: "buy", entry: "in", symbol: "EURUSD", volume: "1.00", price: "1.10000", profit: "0.00", commission: "0.00", swap: "0.00", fee: "0.00", sl: null, tp: null, reason: "client", riskMoney: null, rewardMoney: null };
    const close = { ...deal, ticket: "2", order: "2", time: "2026.12.01 10:00:00", type: "sell", entry: "out", price: "1.12000", profit: "2000.00", reason: "tp" };
    const history = { from: "1970.01.01 00:00:00", to: "2026.12.20 00:00:00", complete: true };
    expect((await connector.ingestBatch(s.hash, s.batch({ deals: [deal, close], positions: [], history }))).status).toBe(200);
    const versions = () => tab.seen.filter((e) => e.type === "versions").length;
    expect(versions()).toBe(1);
    expect((await connector.ingestBatch(s.hash, s.batch({ deals: [deal, close], positions: [], history }))).status).toBe(200);
    expect(versions()).toBe(1);
    // The broker's own reason, not a price: one full close by take profit.
    const kinds = (await admin.query("SELECT kind FROM app.trading_events WHERE account_id = $1 AND deal_ticket = '2' ORDER BY kind", [s.account])).rows.map((r) => r.kind);
    expect(kinds).toEqual(["full_close", "tp_executed"]);

    await captures.reportState(s.hash, { paused: true, captureStatus: null });
    expect(tab.seen.findLast((e) => e.type === "live")).toMatchObject({ account: { paused: true } });
    expect((await s.live()).status).toBe(200);
    expect(tab.seen.at(-1)).toMatchObject({ account: { paused: false, streaming: true } });
    tab.stop();
  });

  test("a price crossing the target or a position leaving the list records no execution: only broker deals do", async () => {
    const s = await connected();
    await connector.ingestBatch(s.hash, s.batch({ positions: [position()] }));
    await s.live({ positions: [position({ priceCurrent: "1.12500", profit: "2500.00" })] });
    await s.live({ positions: [] });
    await connector.ingestBatch(s.hash, s.batch({ positions: [] }));
    const n = (await admin.query("SELECT count(*)::int n FROM app.trading_events WHERE account_id = $1 AND kind IN ('tp_executed','sl_executed','full_close','partial_close')", [s.account])).rows[0].n;
    expect(n).toBe(0);
    expect((await admin.query("SELECT count(*)::int n FROM app.trades WHERE account_id = $1", [s.account])).rows[0].n).toBe(0);
  });
});
