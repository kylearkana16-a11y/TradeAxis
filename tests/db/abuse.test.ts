import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields } from "@/lib/accounts/account-input";
import { parseBatch, type SyncBatch } from "@/lib/connector/protocol";

/*
 * P2K.2 database tests: one sender's wrong codes, invented tokens and unapproved terminals never stop or slow another workspace, and long
 * waits hold no transaction. The restricted app role signs in with another time zone here, to prove that saved instants do not depend on
 * it. Synthetic values only, on a disposable database.
 */

const admin = new Client(inject("adminUrl"));
/** Names this file's own sessions: other test files use the same database at the same time. */
const SESSIONS = `abuse-${randomUUID()}`;
let connector: typeof import("@/server/dal/connector");
let captures: typeof import("@/server/dal/captures");
let accounts: typeof import("@/server/dal/accounts");
let auth: typeof import("@/server/connector-auth");
let hub: typeof import("@/server/live-hub");
let db: typeof import("@/server/db");
let core: typeof import("@/server/dal/core");
let fx: typeof import("@/server/dal/fx-auto");
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
let post: Record<"connect" | "claim" | "live", (request: never) => Promise<Response>>;

beforeAll(async () => {
  const url = new URL(inject("appUrl"));
  url.searchParams.set("options", "-c TimeZone=Asia/Manila");
  url.searchParams.set("application_name", SESSIONS);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", url.href);
  vi.stubEnv("NEXT_PUBLIC_APP_MODE", "personal");
  connector = await import("@/server/dal/connector");
  captures = await import("@/server/dal/captures");
  accounts = await import("@/server/dal/accounts");
  auth = await import("@/server/connector-auth");
  hub = await import("@/server/live-hub");
  db = await import("@/server/db");
  core = await import("@/server/dal/core");
  fx = await import("@/server/dal/fx-auto");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  post = {
    connect: (await import("@/app/api/connector/v1/connect/route")).POST,
    claim: (await import("@/app/api/connector/v1/desktop/claim/route")).POST,
    live: (await import("@/app/api/connector/v1/live/route")).POST,
  };
  await admin.connect();
});
afterAll(() => admin.end());
beforeEach(() => {
  delete (globalThis as { tradeAxisLimits?: unknown }).tradeAxisLimits;
  delete (globalThis as { tradeAxisRates?: unknown }).tradeAxisRates;
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("TRADEAXIS_TRUSTED_PROXY", "");
});

type Viewer = { sub: string };
const terminal = { build: 5000, connected: true, offsetMinutes: 0 };
const figures = { balance: "50000.00", equity: "50010.00", profit: "10.00", margin: "120.00", freeMargin: "49890.00", marginLevel: "41675.00", credit: "0.00" };
const identityOf = (a: { login: string; server: string }) => ({ login: a.login, server: a.server, company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging" }) as const;
const request = (body: unknown, from = "203.0.113.1", token?: string) =>
  new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": from, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }) as never;
const invented = () => `tax1_${randomBytes(32).toString("base64url")}`;

async function newAccount(currency = "USD") {
  const viewer: Viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  const parsed = parseAccountFields({
    type: "Personal Live", provider: "Synthetic Broker", label: `A ${randomUUID()}`, login: String(100_000 + Math.floor(Math.random() * 1e8)), server: "Synthetic-Demo", status: "Active", size: "", openedOn: "2026-11-01", openingBalance: "", currency,
  }, "2026-12-23");
  if ("error" in parsed) throw new Error(parsed.error);
  const { account } = await accounts.createAccount(viewer, parsed.value, firmKey(parsed.value.providerName));
  return { viewer, workspace: workspace.id, account };
}
async function connected() {
  const s = await newAccount();
  const { code, deviceId } = await connector.createPairing(s.viewer);
  const answer = await connector.pairConnector({ v: 1, code, identity: identityOf(s.account), terminal });
  await connector.approveDevice(s.viewer, deviceId, "UTC");
  const { token } = answer.body as { token: string };
  let seq = 0;
  let clock = Date.now();
  const message = () => ({ v: 1, batchId: randomUUID(), seq: ++seq, sentAt: new Date(++clock).toISOString(), identity: identityOf(s.account), terminal, account: figures, positions: [], orders: [], deals: [] });
  return { ...s, deviceId, token, hash: auth.sha256(token), message, batch: () => parseBatch(message()) as SyncBatch };
}
/** Runs `work` and returns how many transactions and single queries the application sent to the database meanwhile. */
async function databaseWork(work: () => Promise<void>) {
  const sent: string[] = [];
  const query = Client.prototype.query as (...args: unknown[]) => unknown;
  const spy = vi.spyOn(Client.prototype, "query").mockImplementation(function (this: Client, ...args: unknown[]) {
    if (this !== admin) sent.push(typeof args[0] === "string" ? args[0] : ((args[0] as { text?: string }).text ?? ""));
    return query.apply(this, args);
  } as never);
  try {
    await work();
  } finally {
    spy.mockRestore();
  }
  const transactions = sent.filter((q) => /^BEGIN/i.test(q)).length;
  return { transactions, statements: sent.length };
}

describe("connection codes", () => {
  test("a hundred wrong codes, with any forged address, leave another user's correct code working", async () => {
    const statuses = new Set<number>();
    for (let i = 0; i < 100; i++) statuses.add((await post.connect(request({ v: 1, code: "ABCDEFGHJK23" }, `10.0.${i}.1`))).status);
    expect([...statuses].sort()).toEqual([410, 429]);
    const { viewer, account } = await newAccount();
    const { code } = await connector.createConnectCode(viewer, [{ accountId: account.id, zone: "UTC" }]);
    const answer = await post.connect(request({ v: 1, code }));
    expect(answer.status).toBe(200);
    expect((await answer.json()).accounts).toHaveLength(1);
    expect((await post.connect(request({ v: 1, code }))).status).not.toBe(200); // used once
  });

  test("behind a trusted proxy each address has its own attempts", async () => {
    vi.stubEnv("TRADEAXIS_TRUSTED_PROXY", "1");
    const { viewer, account } = await newAccount();
    const { code } = await connector.createConnectCode(viewer, [{ accountId: account.id, zone: "UTC" }]);
    for (let i = 0; i < 12; i++) await post.connect(request({ v: 1, code: "ABCDEFGHJK23" }, `10.0.0.${i}, 198.51.100.7`));
    expect((await post.connect(request({ v: 1, code }, "203.0.113.9, 198.51.100.7"))).status).toBe(429);
    expect((await post.connect(request({ v: 1, code }, "203.0.113.9"))).status).toBe(200);
  });

  test("one code sent many times at once is used once", async () => {
    const { viewer, account } = await newAccount();
    const { code } = await connector.createConnectCode(viewer, [{ accountId: account.id, zone: "UTC" }]);
    const answers = await Promise.all(Array.from({ length: 20 }, () => post.connect(request({ v: 1, code }))));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
  });
});

describe("terminals and tokens", () => {
  test("terminals nobody approved cost one short query a message and change no connector's trust", async () => {
    const s = await connected();
    expect((await post.live(request(s.message(), undefined, s.token))).status).toBe(200);
    const trusted = [...hub.trustedDevices().keys()];
    const terminals = Array.from({ length: 20 }, (_, i) => ({ identity: identityOf({ login: String(5000 + i), server: "S" }), terminal }));
    const work = await databaseWork(async () => {
      for (let i = 0; i < 10; i++) {
        const answer = await post.claim(request({ v: 1, verifier: `tav1_${randomBytes(32).toString("base64url")}`, terminals }));
        expect(answer.status).toBe(200);
        expect(new Set((await answer.json()).terminals.map((t: { status: string }) => t.status))).toEqual(new Set(["waiting"]));
      }
    });
    expect(work).toEqual({ transactions: 0, statements: 11 }); // it was one transaction per terminal; P2K.4 adds one shared count per 20 messages
    expect([...hub.trustedDevices().keys()]).toEqual(trusted);
  });

  test("invented tokens stop reaching the database; an accepted connector behind the same address goes on", async () => {
    const s = await connected();
    expect((await post.live(request(s.message(), undefined, s.token))).status).toBe(200);
    const statuses: number[] = [];
    const work = await databaseWork(async () => {
      for (let i = 0; i < 150; i++) statuses.push((await post.live(request(s.message(), `10.1.${i}.1`, invented()))).status);
    });
    expect(statuses[0]).toBe(401);
    expect(statuses.slice(auth.RATE.denied.limit + 1).every((x) => x === 429)).toBe(true);
    expect(work.transactions).toBeGreaterThan(0);
    expect(work.transactions).toBeLessThanOrEqual(auth.RATE.denied.limit + 1);
    expect((await post.live(request(s.message(), undefined, s.token))).status).toBe(200);
  });

  test("ending one workspace's connection leaves the trust of every other workspace", async () => {
    const [a, b] = [await connected(), await connected()];
    await connector.receiveLive(a.hash, a.batch());
    await connector.receiveLive(b.hash, b.batch());
    await connector.revokeDevice(a.viewer, a.deviceId);
    expect([hub.trustedDevices().has(a.hash), hub.trustedDevices().has(b.hash)]).toEqual([false, true]);
    expect((await connector.receiveLive(a.hash, a.batch())).status).toBe(401);
    expect((await connector.receiveLive(b.hash, b.batch())).status).toBe(200);
  });

  test("a connector unused for 90 days is refused by every endpoint", async () => {
    const s = await connected();
    const age = () => admin.query("UPDATE app.connector_devices SET last_seen_at = now() - interval '120 days', paired_at = now() - interval '120 days' WHERE id = $1", [s.deviceId]);
    await age();
    expect((await connector.receiveLive(s.hash, s.batch())).status).toBe(401);
    expect((await captures.reportState(s.hash, { paused: true, captureStatus: null })).status).toBe(401);
    expect((await connector.ingestBatch(s.hash, s.batch())).status).toBe(401);
  });
});

describe("transactions", () => {
  test("every transaction works in UTC, whatever the role's own time zone is", async () => {
    const { viewer } = await newAccount();
    const zone = await db.withUser(viewer, (t) => t.$queryRaw<{ z: string; at: string }[]>`SELECT current_setting('TimeZone') z, '2026-12-01 00:00:00'::timestamptz::text at`);
    expect(zone).toEqual([{ z: "UTC", at: "2026-12-01 00:00:00+00" }]);
  });

  test("the exchange-rate provider is asked while no transaction is open, once, and its rate is saved as before", async () => {
    const { viewer, workspace } = await newAccount("EUR");
    const open: number[] = [];
    const fetcher = async () => {
      open.push(Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE application_name = $1 AND state LIKE 'idle in transaction%'", [SESSIONS])).rows[0].n));
      return { ok: true, status: 200, json: async () => ({ base: "EUR", rates: { "2026-12-18": { USD: 1.0512 } } }) };
    };
    const id = await fx.withDayRate((rate) => core.inWorkspace(viewer, (t, w) => fx.saveDayRate(t, viewer, w, "EUR", "USD", "2026-12-19", "2026-12-24", rate, true)), fetcher);
    expect(open).toEqual([0]);
    const rows = (await admin.query("SELECT id, rate::text r, rate_date::text d, reference FROM app.exchange_rates WHERE workspace_id = $1", [workspace])).rows;
    expect(rows).toEqual([{ id, r: "1.0512000000", d: "2026-12-19", reference: "ECB 2026-12-18 (previous available rate)" }]);
  });

  test("a failing provider leaves the record unconverted, never invented", async () => {
    const { viewer, workspace } = await newAccount("GBP");
    const failing = async () => { throw new Error("network down"); };
    expect(await fx.withDayRate((rate) => core.inWorkspace(viewer, (t, w) => fx.saveDayRate(t, viewer, w, "GBP", "USD", "2026-12-18", "2026-12-24", rate, true)), failing)).toBeNull();
    expect((await admin.query("SELECT 1 FROM app.exchange_rates WHERE workspace_id = $1", [workspace])).rowCount).toBe(0);
  });
});
