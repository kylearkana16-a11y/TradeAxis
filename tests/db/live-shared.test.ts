import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields } from "@/lib/accounts/account-input";
import type { LiveEvent, LivePicture } from "@/lib/connector/live";
import { parseBatch, type SyncBatch } from "@/lib/connector/protocol";

/*
 * P2K.7: several server processes, one live picture. Each "process" here has its own memory (hub, trusted devices, open pages, identity) and
 * shares only the database, as separate servers do. Real separate processes: tests/auth (two `next start`) and the load probe described in
 * docs/backend/mt5-integration.md. Synthetic values only.
 */

const admin = new Client(inject("adminUrl"));
const app = new Client(inject("appUrl"));
let connector: typeof import("@/server/dal/connector");
let captures: typeof import("@/server/dal/captures");
let accounts: typeof import("@/server/dal/accounts");
let hub: typeof import("@/server/live-hub");
let shared: typeof import("@/server/live-shared");
let db: typeof import("@/server/db");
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
  shared = await import("@/server/live-shared");
  db = await import("@/server/db");
  ({ sha256 } = await import("@/server/connector-auth"));
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  await Promise.all([admin.connect(), app.connect()]);
});
afterAll(() => Promise.all([admin.end(), app.end()]));

type Viewer = { sub: string; sessionId?: string };
interface Memory { tradeAxisLive?: unknown; tradeAxisLiveShared?: ReturnType<typeof shared.newState> }
const memory = globalThis as Memory;
/** One server process: `run` swaps its memory in. Its own timer stays off, so every question is asked by the test. */
function server() {
  let own: Memory = { tradeAxisLive: undefined, tradeAxisLiveShared: shared.newState() };
  const run = async <T>(work: () => T | Promise<T>): Promise<T> => {
    const { tradeAxisLive, tradeAxisLiveShared } = memory;
    Object.assign(memory, own);
    try {
      return await work();
    } finally {
      clearTimeout(memory.tradeAxisLiveShared?.timer);
      own = { tradeAxisLive: memory.tradeAxisLive, tradeAxisLiveShared: memory.tradeAxisLiveShared };
      Object.assign(memory, { tradeAxisLive, tradeAxisLiveShared });
    }
  };
  return {
    run,
    poll: () => run(() => shared.poll()),
    /** An open page of this process, as /api/live opens it. */
    page: (workspace: string, viewer: Viewer) => run(async () => {
      const seen: LiveEvent[] = [];
      const state = { ended: false };
      const leave = await shared.openPage(workspace, viewer, () => (state.ended = true));
      const followed = hub.follow(workspace, (e) => seen.push(e))!;
      return {
        seen, state, leave: () => run(leave), start: followed.start as Extract<LiveEvent, { type: "start" }>,
        pictures: () => seen.filter((e) => e.type === "live").map((e) => (e as { account: LivePicture }).account),
        close: () => run(async () => { followed.stop(); leave(); await vi.waitFor(async () => expect(await watchers(workspace, memory.tradeAxisLiveShared!.server)).toBe(0)); }),
      };
    }),
  };
}
const watchers = async (workspace: string, instance: string) =>
  (await admin.query("SELECT count(*)::int n FROM app.live_watchers WHERE workspace_id = $1 AND instance = $2", [workspace, instance])).rows[0].n as number;

const terminal = { build: 5000, connected: true, offsetMinutes: 0 };
const figures = { balance: "50000.00", equity: "50010.00", profit: "10.00", margin: "120.00", freeMargin: "49890.00", marginLevel: "41675.00", credit: "0.00" };
const position = (over: Record<string, unknown> = {}) => ({
  ticket: "31", symbol: "EURUSD", type: "buy", volume: "1.00", priceOpen: "1.10000", time: "2026.12.01 09:00:00", priceCurrent: "1.10010", sl: "1.09000", tp: "1.12000",
  profit: "10.00", swap: "0.00", ...over,
});
const profit = (value: string) => ({ account: { ...figures, profit: value }, positions: [position({ profit: value })] });

async function connected(viewer?: Viewer) {
  const owner = viewer ?? { sub: randomUUID() };
  const { workspace } = await openWorkspace(owner);
  const login = String(100_000 + Math.floor(Math.random() * 1e8));
  const parsed = parseAccountFields({
    type: "Personal Live", provider: "Synthetic Broker", label: `Shared ${login}`, login, server: "Synthetic-Demo", status: "Active", size: "", openedOn: "2026-11-01", openingBalance: "",
  }, "2026-12-23");
  if ("error" in parsed) throw new Error(parsed.error);
  const { account } = await accounts.createAccount(owner, parsed.value, firmKey(parsed.value.providerName));
  const identity = { login, server: "Synthetic-Demo", company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging" } as const;
  const { code, deviceId } = await connector.createPairing(owner);
  const answer = await connector.pairConnector({ v: 1, code, identity, terminal });
  const hash = sha256((answer.body as { token: string }).token);
  await connector.approveDevice(owner, deviceId, "UTC");
  let seq = 0;
  let clock = Date.now();
  const batch = (over: Record<string, unknown> = {}) => {
    const value = parseBatch({ v: 1, batchId: randomUUID(), seq: ++seq, sentAt: new Date(++clock).toISOString(), identity, terminal, account: figures, positions: [position()], orders: [], deals: [], ...over });
    if ("error" in value) throw new Error(value.error);
    return value as SyncBatch;
  };
  return { viewer: owner, workspace: workspace.id, account: account.id, deviceId, hash, batch, live: (over = {}) => connector.receiveLive(hash, batch(over)) };
}

describe("P2K.7 live figures across server processes", () => {
  test("a page on one process shows what a connector sends to another, at each poll, with nothing kept as history", async () => {
    const s = await connected();
    const [a, b] = [server(), server()];
    const page = await b.page(s.workspace, s.viewer);
    expect(page.start.accounts).toEqual([]);
    expect(await a.run(() => s.live(profit("1.00")))).toMatchObject({ status: 200, body: { shown: true, watched: true } });
    for (let i = 2; i <= 6; i++) {
      await b.poll();
      await a.run(() => s.live(profit(`${i}.00`)));
    }
    await b.poll();
    expect(page.pictures().map((p) => p.figures.floatingPl)).toEqual(["1.00", "2.00", "3.00", "4.00", "5.00", "6.00"]);
    expect(page.pictures().at(-1)).toMatchObject({ accountId: s.account, streaming: true, positions: [{ ticket: "31", profit: "6.00", stopLoss: "1.09000" }] });
    await b.poll();
    expect(page.pictures()).toHaveLength(6); // nothing new, nothing sent
    expect((await admin.query("SELECT count(*)::int n FROM app.live_pictures WHERE account_id = $1", [s.account])).rows[0].n).toBe(1);
    expect((await admin.query("SELECT count(*)::int n FROM app.account_snapshots WHERE account_id = $1", [s.account])).rows[0].n).toBe(0);
    await page.close();
  });

  test("messages of one account spread over both processes appear once and in order; an older one never wins", async () => {
    const s = await connected();
    const [a, b] = [server(), server()];
    const pages = [await a.page(s.workspace, s.viewer), await b.page(s.workspace, s.viewer)];
    for (let i = 1; i <= 8; i++) {
      await (i % 2 ? a : b).run(() => s.live(profit(`${i}.00`)));
      await a.poll();
      await b.poll();
    }
    for (const page of pages) expect(page.pictures().map((p) => p.figures.floatingPl)).toEqual(["1.00", "2.00", "3.00", "4.00", "5.00", "6.00", "7.00", "8.00"]);
    const late = s.batch(profit("99.00"));
    await a.run(() => s.live(profit("9.00")));
    // The late message reaches a process that has not heard of the newer one yet, and a replay of it reaches the other.
    const c = server();
    expect(await c.run(() => connector.receiveLive(s.hash, late))).toMatchObject({ status: 200 });
    expect(await a.run(() => connector.receiveLive(s.hash, late))).toMatchObject({ body: { shown: false } });
    await a.poll();
    await b.poll();
    for (const page of pages) expect(page.pictures().at(-1)!.figures.floatingPl).toBe("9.00");
    await pages[0].close();
    await pages[1].close();
  });

  test("a quiet market keeps the time of its last change on every process, and digits reported to one are known to all", async () => {
    const s = await connected();
    const [a, b] = [server(), server()];
    const page = await b.page(s.workspace, s.viewer);
    await a.run(() => s.live({ symbols: [{ symbol: "EURUSD", digits: 5 }] }));
    await b.poll();
    await new Promise((r) => setTimeout(r, 5));
    await server().run(() => s.live()); // a third process, which never heard of the digits
    await b.poll();
    const [first, second] = page.pictures();
    expect(second.receivedAt > first.receivedAt).toBe(true);
    expect(second).toMatchObject({ changedAt: first.changedAt, digits: { EURUSD: 5 } });
    await page.close();
  });

  test("users never reach each other: a page of a foreign workspace is ended and gets nothing", async () => {
    const [mine, theirs] = [await connected(), await connected()];
    const [a, b] = [server(), server()];
    const good = await b.page(theirs.workspace, theirs.viewer);
    const thief = await b.page(theirs.workspace, mine.viewer); // as if the server had confused the two
    expect(thief.state.ended).toBe(true);
    expect(good.state.ended).toBe(false);
    await thief.leave(); // what /api/live does with an ended page
    const own = await server().page(mine.workspace, mine.viewer);
    await a.run(() => theirs.live(profit("5.00")));
    await b.poll();
    expect(good.pictures()).toHaveLength(1);
    expect(own.seen).toHaveLength(0);
    const asked = await db.liveStore.poll(randomUUID(), [{ workspaceId: theirs.workspace, sub: mine.viewer.sub }], {});
    expect(asked).toEqual({ ended: [1], rooms: {} });
    await good.close();
    await own.close();
  });

  test("two accounts of a workspace are independent: one going offline or disconnecting leaves the other live", async () => {
    const one = await connected();
    const two = await connected(one.viewer);
    const [a, b, c] = [server(), server(), server()];
    const page = await c.page(one.workspace, one.viewer);
    await a.run(() => one.live(profit("1.00")));
    await b.run(() => two.live(profit("2.00")));
    await c.poll();
    await b.run(() => two.live(profit("3.00")));
    await c.poll();
    expect(page.pictures().map((p) => [p.accountId, p.figures.floatingPl])).toEqual(expect.arrayContaining([[one.account, "1.00"], [two.account, "2.00"], [two.account, "3.00"]]));
    await a.run(() => captures.reportState(one.hash, { paused: true, captureStatus: null }));
    await c.poll();
    expect(page.pictures().findLast((p) => p.accountId === one.account)!.paused).toBe(true);
    expect(page.pictures().findLast((p) => p.accountId === two.account)!.paused).toBe(false);
    await b.run(() => connector.disconnectAccount(one.viewer, one.account));
    await c.poll();
    expect(page.seen).toContainEqual({ type: "gone", accountId: one.account });
    expect(page.seen).not.toContainEqual({ type: "gone", accountId: two.account });
    expect((await b.run(() => two.live(profit("4.00")))).status).toBe(200);
    await c.poll();
    expect(page.pictures().at(-1)!.figures.floatingPl).toBe("4.00");
    await page.close();
  });

  test("a token revoked on one process stops at the other's next shared write, and its last picture is gone everywhere", async () => {
    const s = await connected();
    const [a, b, c] = [server(), server(), server()];
    const page = await c.page(s.workspace, s.viewer);
    await a.run(() => s.live(profit("1.00")));
    await c.poll();
    await b.run(() => connector.revokeDevice(s.viewer, s.deviceId));
    expect((await a.run(() => s.live(profit("2.00")))).status).toBe(401); // process a still trusted the device from memory
    await c.poll();
    expect(page.seen.at(-1)).toEqual({ type: "gone", accountId: s.account });
    expect((await admin.query("SELECT picture FROM app.live_pictures WHERE account_id = $1", [s.account])).rows).toEqual([{ picture: null }]);
    await page.close();
  });

  test("the database refuses a device that ends while its message is written, whichever comes first", async () => {
    for (let i = 0; i < 12; i++) {
      const s = await connected();
      const [a, b] = [server(), server()];
      await a.run(() => s.live(profit("1.00")));
      const put = db.liveStore.put(s.hash, null, randomUUID(), { figures: {}, positions: [], orders: [], digits: {}, streaming: true, changedAt: "x" }, new Date(Date.now() + 60_000));
      await Promise.all([put, b.run(() => connector.revokeDevice(s.viewer, s.deviceId))]);
      expect((await admin.query("SELECT picture FROM app.live_pictures WHERE account_id = $1", [s.account])).rows).toEqual([{ picture: null }]);
    }
  });

  test("archiving on another process ends live figures there too; a changed login or server is checked again", async () => {
    const s = await connected();
    const [a, b] = [server(), server()];
    const page = await b.page(s.workspace, s.viewer);
    expect((await a.run(() => s.live(profit("1.00")))).status).toBe(200);
    await b.run(() => accounts.setAccountArchived(s.viewer, s.account, true));
    expect((await a.run(() => s.live(profit("2.00")))).status).toBe(409);
    await b.run(() => accounts.setAccountArchived(s.viewer, s.account, false));
    expect((await a.run(() => s.live(profit("3.00")))).status).toBe(200); // the connection itself is still good
    await page.close();
  });

  test("a page whose session ended is closed at the next question; the user's other session stays", async () => {
    const s = await connected();
    const [ended, kept] = [randomUUID(), randomUUID()];
    for (const id of [ended, kept]) await admin.query("INSERT INTO app.user_sessions (id, user_id, device) VALUES ($1, $2, 'Test')", [id, s.viewer.sub]);
    const a = server();
    const one = await a.page(s.workspace, { ...s.viewer, sessionId: ended });
    const two = await a.page(s.workspace, { ...s.viewer, sessionId: kept });
    expect([one.state.ended, two.state.ended]).toEqual([false, false]);
    await admin.query("UPDATE app.user_sessions SET ended_at = now() WHERE id = $1", [ended]);
    await a.poll();
    expect([one.state.ended, two.state.ended]).toEqual([true, false]);
  });

  test("new deals and a failure reach pages of other processes as one announcement each", async () => {
    const s = await connected();
    const [a, b] = [server(), server()];
    const page = await b.page(s.workspace, s.viewer);
    const versions = () => page.seen.filter((e) => e.type === "versions").length;
    const deal = { ticket: "1", order: "1", position: "900", time: "2026.12.01 09:00:00", type: "buy", entry: "in", symbol: "EURUSD", volume: "1.00", price: "1.10000", profit: "0.00", commission: "0.00", swap: "0.00", fee: "0.00", sl: null, tp: null, reason: "client", riskMoney: null, rewardMoney: null };
    const close = { ...deal, ticket: "2", order: "2", time: "2026.12.01 10:00:00", type: "sell", entry: "out", price: "1.12000", profit: "2000.00", reason: "tp" };
    const history = { from: "1970.01.01 00:00:00", to: "2026.12.20 00:00:00", complete: true };
    for (const on of [a, server()]) expect((await on.run(() => connector.ingestBatch(s.hash, s.batch({ deals: [deal, close], positions: [], history })))).status).toBe(200);
    await b.poll();
    expect(versions()).toBe(1);
    // The same deals through two processes are one trade.
    expect((await admin.query("SELECT count(*)::int n FROM app.trades WHERE account_id = $1", [s.account])).rows[0].n).toBe(1);
    const wrong = { identity: { login: "999", server: "Synthetic-Demo", company: "x", currency: "USD", tradeMode: "demo", marginMode: "hedging" } };
    for (let i = 0; i < 3; i++) await a.run(() => connector.ingestBatch(s.hash, s.batch(wrong)));
    await b.poll();
    expect(versions()).toBe(2);
    await a.run(() => connector.ingestBatch(s.hash, s.batch({ positions: [] })));
    await b.poll();
    expect(versions()).toBe(3);
    await page.close();
  });

  test("nobody looking: the shared copy is written now and then; an unchanged account is not written for every message", async () => {
    const s = await connected();
    const a = server();
    const version = async () => (await admin.query("SELECT version::text v FROM app.live_pictures WHERE account_id = $1", [s.account])).rows[0].v;
    expect(await a.run(() => s.live(profit("1.00")))).toMatchObject({ body: { watched: false } });
    const first = await version();
    for (let i = 2; i < 6; i++) await a.run(() => s.live(profit(`${i}.00`)));
    expect(await version()).toBe(first);
    const b = server();
    const page = await b.page(s.workspace, s.viewer);
    expect(page.start.accounts).toMatchObject([{ accountId: s.account, figures: { floatingPl: "1.00" } }]); // at most a few seconds old
    await page.close();
  });

  test("the store unreachable: the receiving process goes on alone and says so once; afterwards the others catch up", async () => {
    const s = await connected();
    const [a, b] = [server(), server()];
    const [near, far] = [await a.page(s.workspace, s.viewer), await b.page(s.workspace, s.viewer)];
    await a.run(() => s.live(profit("1.00")));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = [vi.spyOn(db.liveStore, "put").mockRejectedValue(new Error("down")), vi.spyOn(db.liveStore, "poll").mockRejectedValue(new Error("down"))];
    try {
      await a.run(async () => {
        for (let i = 2; i < 6; i++) expect(await s.live(profit(`${i}.00`))).toMatchObject({ status: 200, body: { shown: true } });
      });
      await b.poll();
      expect(near.pictures().at(-1)!.figures.floatingPl).toBe("5.00");
      expect(far.pictures().at(-1)?.figures.floatingPl).not.toBe("5.00");
      expect(log.mock.calls.length).toBeLessThanOrEqual(2); // one line per process
      expect(JSON.stringify(log.mock.calls)).not.toContain(s.hash);
    } finally {
      down.forEach((d) => d.mockRestore());
      log.mockRestore();
    }
    const c = server(); // restarted: nothing in its memory
    await c.run(() => s.live(profit("6.00")));
    await b.run(() => { memory.tradeAxisLiveShared!.downUntil = 0; return shared.poll(); });
    expect(far.pictures().at(-1)!.figures.floatingPl).toBe("6.00");
  });

  test("the PC's clock corrected backwards: blocked for a minute at most, not until the old time is reached again", async () => {
    const s = await connected();
    const at = (ms: number) => ({ ...profit("1.00"), sentAt: new Date(Date.now() + ms).toISOString() });
    const a = server();
    await a.run(() => s.live(at(3 * 3_600_000)));
    expect(await server().run(() => s.live(at(0)))).toMatchObject({ status: 200 });
    const sent = async () => Date.parse((await admin.query("SELECT sent_at FROM app.live_pictures WHERE account_id = $1", [s.account])).rows[0].sent_at);
    expect(await sent()).toBeGreaterThan(Date.now() + 3_600_000);
    await admin.query("UPDATE app.live_pictures SET received_at = now() - interval '61 seconds' WHERE account_id = $1", [s.account]);
    await server().run(() => s.live(at(0)));
    expect(await sent()).toBeLessThan(Date.now() + 60_000);
  });

  test("the app role reaches the tables only through the functions, and a function never takes an account or workspace from a device", async () => {
    for (const sql of ["SELECT * FROM app.live_pictures", "INSERT INTO app.live_rooms (workspace_id) VALUES (gen_random_uuid())", "DELETE FROM app.live_watchers", "SELECT nextval('app.live_version')", "SELECT app.live_device_ended()"]) {
      await expect(app.query(sql)).rejects.toThrow(/permission denied|trigger functions/);
    }
    const args = (await admin.query("SELECT pg_get_function_arguments('app.live_put'::regproc) a")).rows[0].a as string;
    expect(args).not.toMatch(/account|workspace/);
    expect((await db.liveStore.put(sha256("tax1_unknown"), null, randomUUID(), {}, new Date())).outcome).toBe("revoked");
    await expect(app.query("SELECT app.live_bump(gen_random_uuid(), 'trades')")).rejects.toThrow("invalid live change");
  });

  test("deleting an account takes its live picture with it", async () => {
    const s = await connected();
    await server().run(() => s.live());
    await admin.query("DELETE FROM app.connector_devices WHERE account_id = $1", [s.account]);
    await admin.query("DELETE FROM app.account_connections WHERE account_id = $1", [s.account]);
    await admin.query("DELETE FROM app.accounts WHERE id = $1", [s.account]);
    expect((await admin.query("SELECT 1 FROM app.live_pictures WHERE account_id = $1", [s.account])).rows).toEqual([]);
  });
});
