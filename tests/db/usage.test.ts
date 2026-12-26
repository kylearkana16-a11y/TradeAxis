import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields } from "@/lib/accounts/account-input";
import { parseCaptureRequest } from "@/lib/connector/capture";
import { MB } from "@/lib/attachments";

/*
 * P2K.4: limits every server process shares, storage quota and connected accounts. "Another server" is a second set of this process's
 * memory (limits, leases, live hub); the database is the only thing two servers have in common. Synthetic values, disposable database.
 */

const store = vi.hoisted(() => ({ objects: new Map<string, Uint8Array>(), failRemove: false, failWrite: false }));
vi.mock("@/server/storage", () => {
  class StorageFault extends Error {
    constructor(readonly operation: string, readonly status: number | null, readonly uncertain = false) {
      super(`storage ${operation} failed`);
    }
  }
  return {
    BUCKET: "workspace-files", StorageFault,
    writeObject: async (key: string, bytes: Uint8Array) => {
      if (store.failWrite) throw new StorageFault("write", 503);
      store.objects.set(key, bytes.slice());
    },
    readObject: async (key: string) => store.objects.get(key)?.slice() ?? null,
    signRead: async (key: string) => key,
    signReads: async (keys: string[]) => new Map(keys.map((k) => [k, k])),
    removeObjects: async (keys: string[]) => {
      if (store.failRemove) throw new StorageFault("remove", 503);
      for (const key of keys) store.objects.delete(key);
    },
  };
});
const session = vi.hoisted(() => ({ viewer: null as { sub: string } | null }));
vi.mock("@/server/session", () => ({ currentViewer: async () => session.viewer, requireUser: async () => session.viewer }));

const admin = new Client(inject("adminUrl"));
let rates: typeof import("@/server/rate-limit");
let files: typeof import("@/server/dal/files");
let usage: typeof import("@/server/dal/usage");
let connector: typeof import("@/server/dal/connector");
let captures: typeof import("@/server/dal/captures");
let accounts: typeof import("@/server/dal/accounts");
let db: typeof import("@/server/db");
let sha256: typeof import("@/server/connector-auth").sha256;
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
let route: Record<"connect" | "live" | "sync" | "file", (request: never, context?: never) => Promise<Response>>;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  vi.stubEnv("NEXT_PUBLIC_APP_MODE", "personal");
  vi.stubEnv("TRADEAXIS_TRUSTED_PROXY", "1");
  rates = await import("@/server/rate-limit");
  files = await import("@/server/dal/files");
  usage = await import("@/server/dal/usage");
  connector = await import("@/server/dal/connector");
  captures = await import("@/server/dal/captures");
  accounts = await import("@/server/dal/accounts");
  db = await import("@/server/db");
  ({ sha256 } = await import("@/server/connector-auth"));
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  route = {
    connect: (await import("@/app/api/connector/v1/connect/route")).POST,
    live: (await import("@/app/api/connector/v1/live/route")).POST,
    sync: (await import("@/app/api/connector/v1/sync/route")).POST,
    file: (await import("@/app/api/files/[id]/route")).POST as never,
  };
  await admin.connect();
});
afterAll(() => admin.end());

const MEMORY = ["tradeAxisLimits", "tradeAxisRates", "tradeAxisBusy", "tradeAxisQueues", "tradeAxisLive"] as const;
type Memory = Partial<Record<(typeof MEMORY)[number], unknown>>;
/** Goes on as another server: `server` holds the memory of one that ran before, or nothing yet. Returns the memory left behind. */
function become(server: Memory = {}): Memory {
  const all = globalThis as Memory;
  const before: Memory = {};
  for (const name of MEMORY) {
    before[name] = all[name];
    delete all[name];
    if (server[name] !== undefined) all[name] = server[name];
  }
  return before;
}
beforeEach(() => {
  become();
  store.failRemove = store.failWrite = false;
  files.validationProbe.at = undefined;
});

type Viewer = { sub: string };
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (size = 100) => {
  const bytes = new Uint8Array(size).fill(7);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), 73, 72, 68, 82, ...u32(640), ...u32(480), 8, 6, 0, 0, 0]);
  return bytes;
};
const one = async (sql: string, values: unknown[] = []) => (await admin.query(sql, values)).rows[0];
async function newUser() {
  const viewer: Viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  return { viewer, workspace: workspace.id };
}
const limit = (workspace: string, bytes: number, connected = 8) =>
  admin.query("INSERT INTO app.usage_limits (workspace_id, storage_bytes, connected_accounts) VALUES ($1, $2, $3) ON CONFLICT (workspace_id) DO UPDATE SET storage_bytes = $2, connected_accounts = $3", [workspace, bytes, connected]);
const reserve = (viewer: Viewer, size: number, clientKey = `key-${randomUUID()}`) =>
  files.reserveFile(viewer, { purpose: "profile", targetId: null, clientKey, name: "x.png", mime: "image/png", size });
async function addAccount(viewer: Viewer) {
  const parsed = parseAccountFields({
    type: "Personal Live", provider: "Synthetic Broker", label: `U ${randomUUID()}`, login: String(100_000 + Math.floor(Math.random() * 1e9)), server: "Synthetic-Demo", status: "Active", size: "", openedOn: "2026-11-01", openingBalance: "",
  }, "2026-12-23");
  if ("error" in parsed) throw new Error(parsed.error);
  return (await accounts.createAccount(viewer, parsed.value, firmKey(parsed.value.providerName))).account;
}
type Account = Awaited<ReturnType<typeof addAccount>>;
const terminal = { build: 5000, connected: true, offsetMinutes: 0 };
const identityOf = (a: Account) => ({ login: a.login, server: a.server, company: "Synthetic Broker Ltd", currency: "USD", tradeMode: a.environment === "real" ? "real" : "demo", marginMode: "hedging" }) as const;
async function connectByCode(viewer: Viewer, list: Account[]) {
  const { code } = await connector.createConnectCode(viewer, list.map((a) => ({ accountId: a.id, zone: "UTC" })));
  return (await connector.redeemConnectCode(code))!;
}
const post = (body: unknown, address = "203.0.113.1", token?: string) =>
  new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": address, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }) as never;

describe("shared rate limits", () => {
  test("simultaneous requests of four servers never pass one limit, and other users are not touched", async () => {
    const user = randomUUID();
    const servers = [become(), become(), become(), become()];
    const run = async (server: Memory) => {
      become(server);
      // Started while this server's memory is in place; they overlap with the other servers' in the database.
      const running = Array.from({ length: 30 }, () => rates.takeRate("exchange", user));
      return { running, server: become() };
    };
    const started = [];
    for (const s of servers) started.push(await run(s));
    const verdicts = (await Promise.all(started.flatMap((s) => s.running)));
    expect(verdicts.filter((v) => v.ok)).toHaveLength(rates.RULES.exchange.limit);
    const refused = verdicts.find((v) => !v.ok) as { retryAfter: number };
    expect(refused.retryAfter).toBeGreaterThan(500);
    expect(refused.retryAfter).toBeLessThanOrEqual(600);
    expect(await rates.takeRate("exchange", randomUUID())).toEqual({ ok: true });
  });

  test("leases of several servers together stay within the limit", async () => {
    const device = randomUUID();
    let granted = 0;
    const memories: Memory[] = [{}, {}, {}];
    for (let round = 0; round < 100; round++) {
      for (let i = 0; i < memories.length; i++) {
        become(memories[i]);
        if ((await rates.takeRate("sync", device)).ok) granted++;
        memories[i] = become();
      }
    }
    expect(granted).toBeLessThanOrEqual(rates.RULES.sync.limit);
    expect(granted).toBeGreaterThan(rates.RULES.sync.limit - 3 * rates.RULES.sync.lease);
  });

  test("a used-up window ends by itself, and a refusal costs no database work until then", async () => {
    const user = randomUUID();
    vi.stubEnv("TRADEAXIS_RATE_LIMITS", '{"exchange": 2, "reserve": "many"}');
    for (let i = 0; i < 2; i++) expect((await rates.takeRate("exchange", user)).ok).toBe(true);
    expect((await rates.takeRate("exchange", user)).ok).toBe(false);
    const asked = vi.spyOn(db.rateStore, "take");
    for (let i = 0; i < 50; i++) expect((await rates.takeRate("exchange", user)).ok).toBe(false);
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
    await admin.query("UPDATE app.rate_limits SET expires_at = now() WHERE key = $1", [rates.rateKey("exchange", user)]);
    become();
    expect((await rates.takeRate("exchange", user)).ok).toBe(true);
    expect(rates.ruleOf("reserve").limit).toBe(rates.RULES.reserve.limit); // an invalid setting is ignored
    vi.stubEnv("TRADEAXIS_RATE_LIMITS", "");
  });

  test("sign-in: successes are given back, one sender cannot use up another's attempts, and no address is stored", async () => {
    const email = `${randomUUID()}@example.com`;
    const uses = (address: string) => [["signInAddress", address], ["signInPair", `${address} ${email}`], ["signInEmail", email]] as const;
    for (let i = 0; i < 40; i++) {
      expect((await rates.takeRates(uses("198.51.100.1"))).ok).toBe(true);
      await rates.refundRates(uses("198.51.100.1"));
    }
    for (let i = 0; i < 10; i++) expect((await rates.takeRates(uses("198.51.100.2"))).ok).toBe(true);
    expect((await rates.takeRates(uses("198.51.100.2"))).ok).toBe(false);
    expect((await rates.takeRates(uses("198.51.100.3"))).ok).toBe(true);
    const { rows } = await admin.query("SELECT key FROM app.rate_limits");
    expect(rows.every((r) => /^[A-Za-z]+:[0-9a-f]{40}$/.test(r.key))).toBe(true);
  });

  test("without the store the limit holds per process and nobody is locked out", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const asked = vi.spyOn(db.rateStore, "take").mockRejectedValue(new Error("down"));
    const user = randomUUID();
    const verdicts = [];
    for (let i = 0; i < 25; i++) verdicts.push((await rates.takeRate("exchange", user)).ok);
    expect(verdicts.filter(Boolean)).toHaveLength(20);
    expect(asked).toHaveBeenCalledTimes(1); // then it rests a few seconds
    asked.mockRestore();
    log.mockRestore();
  });

  test("expired counts are removed by ordinary use", async () => {
    await admin.query("INSERT INTO app.rate_limits SELECT 'old:' || g, 1, now() - interval '1 minute' FROM generate_series(1, 3000) g");
    for (let i = 0; i < 40; i++) await admin.query("SELECT app.take_rate(ARRAY(SELECT 'new:' || $1 || ':' || g FROM generate_series(1, 1) g), ARRAY[5], ARRAY[60], 1) FROM generate_series(1, 25)", [i]);
    expect(Number((await one("SELECT count(*) n FROM app.rate_limits WHERE key LIKE 'old:%'")).n)).toBe(0);
  });

  test("the app role reaches counters and limits only as intended", async () => {
    const app = new Client(inject("appUrl"));
    await app.connect();
    const denied = { code: "42501" };
    for (const sql of ["SELECT * FROM app.rate_limits", "DELETE FROM app.usage_slots", "UPDATE app.usage_limits SET storage_bytes = 1", "INSERT INTO app.usage_limits (storage_bytes, connected_accounts) VALUES (1, 1)"]) {
      await expect(app.query(sql)).rejects.toMatchObject(denied);
    }
    const [a, b] = [await newUser(), await newUser()];
    await limit(a.workspace, 5);
    await limit(b.workspace, 6);
    await app.query("BEGIN");
    await app.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: a.viewer.sub })]);
    expect((await app.query("SELECT workspace_id FROM app.usage_limits ORDER BY 1 NULLS LAST")).rows).toEqual([{ workspace_id: a.workspace }, { workspace_id: null }]);
    expect((await app.query("SELECT * FROM app.storage_usage($1)", [b.workspace])).rows).toEqual([{ stored: "0", reserved: "0" }]);
    await app.query("ROLLBACK");
    await app.end();
  });
});

describe("connector endpoints", () => {
  test("wrong codes are limited across servers with Retry-After; another address goes on", async () => {
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 14; i++) {
      become();
      last = await route.connect(post({ v: 1, code: "ABCDEFGHJK23" }, "203.0.113.50"));
      statuses.push(last.status);
    }
    expect(statuses).toEqual([...Array(10).fill(410), ...Array(4).fill(429)]);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await route.connect(post({ v: 1, code: "ABCDEFGHJK23" }, "203.0.113.51"))).status).toBe(410);
  });

  test("invented tokens use up their address on every server; an accepted connector behind it keeps synchronizing", async () => {
    const { viewer } = await newUser();
    const account = await addAccount(viewer);
    const token = (await connectByCode(viewer, [account])).accounts[0].token;
    let seq = 0;
    const message = () => ({ v: 1, batchId: randomUUID(), seq: ++seq, sentAt: new Date().toISOString(), identity: identityOf(account), terminal, account: null, positions: [], orders: [], deals: [] });
    const address = "203.0.113.60";
    expect((await route.sync(post(message(), address, token))).status).toBe(200);
    const good = become();
    let reached = 0;
    for (let server = 0; server < 4; server++) {
      for (let i = 0; i < 40; i++) if ((await route.sync(post(message(), address, `tax1_${randomBytes(32).toString("base64url")}`))).status === 401) reached++;
      become();
    }
    expect(reached).toBe(rates.RULES.denied.limit);
    become(good);
    // Near-real-time: a message a second for a minute and more, never refused, about one shared count per five.
    const asked = vi.spyOn(db.rateStore, "take");
    for (let i = 0; i < 70; i++) expect((await route.sync(post(message(), address, token))).status).toBe(200);
    expect(asked.mock.calls.length).toBeLessThanOrEqual(16);
    asked.mockRestore();
  });
});

describe("storage quota", () => {
  test("the default is 100 MB and 8 accounts, and usage is counted from the rows", async () => {
    const { viewer } = await newUser();
    expect(await usage.loadUsage(viewer)).toEqual({ stored: 0, reserved: 0, storageLimit: 100 * MB, connected: 0, accountLimit: 8 });
    const r = await reserve(viewer, 1000);
    expect(await usage.loadUsage(viewer)).toMatchObject({ stored: 0, reserved: 1000 });
    await files.storeFile(viewer, r.fileId, png(1000));
    expect(await usage.loadUsage(viewer)).toMatchObject({ stored: 1000, reserved: 0 });
  });

  test("simultaneous reservations never pass the quota, and another workspace keeps its own", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await limit(a.workspace, 10_000);
    const results = await Promise.allSettled(Array.from({ length: 15 }, () => reserve(a.viewer, 1000)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(10);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "limited", message: expect.stringContaining("Storage is full") });
    expect(await usage.loadUsage(a.viewer)).toMatchObject({ reserved: 10_000 });
    await reserve(b.viewer, 1000);
  });

  test("a repeated submission reserves once; an abandoned one frees its room; at most 20 stay unfinished", async () => {
    const { viewer, workspace } = await newUser();
    const same = `key-${randomUUID()}`;
    await limit(workspace, 3000);
    const [x, y] = await Promise.all([reserve(viewer, 1000, same), reserve(viewer, 1000, same)]);
    expect(x.fileId).toBe(y.fileId);
    await reserve(viewer, 2000);
    await expect(reserve(viewer, 1)).rejects.toMatchObject({ code: "limited" });
    await admin.query("UPDATE app.files SET created_at = now() - interval '2 hours' WHERE workspace_id = $1", [workspace]);
    await reserve(viewer, 3000);
    await limit(workspace, 100 * MB);
    for (let i = 0; i < 19; i++) await reserve(viewer, 1);
    await expect(reserve(viewer, 1)).rejects.toMatchObject({ code: "limited", message: expect.stringContaining("not finished") });
  });

  test("sending more bytes than reserved is refused, by the server and by the database", async () => {
    const { viewer, workspace } = await newUser();
    const r = await reserve(viewer, 100);
    await expect(files.storeFile(viewer, r.fileId, png(5000))).rejects.toMatchObject({ code: "invalid" });
    expect(await usage.loadUsage(viewer)).toMatchObject({ stored: 0, reserved: 0 });
    const s = await reserve(viewer, 100);
    await admin.query("UPDATE app.files SET status = 'validating', write_token_sha256 = $2, upload_deadline = now() + interval '5 minutes' WHERE id = $1", [s.fileId, "0".repeat(64)]);
    await expect(admin.query("UPDATE app.files SET byte_size = 101 WHERE id = $1", [s.fileId])).rejects.toMatchObject({ code: "TX002" });
    expect([...store.objects.keys()].some((k) => k.startsWith(workspace))).toBe(false);
  });

  test("deleting frees space only once the object is gone; a full workspace finishes waiting removals first", async () => {
    const { viewer, workspace } = await newUser();
    await limit(workspace, 1000);
    const r = await reserve(viewer, 1000);
    await files.storeFile(viewer, r.fileId, png(1000));
    store.failRemove = true;
    expect(await files.removeFile(viewer, r.fileId)).toEqual({ objectRemoved: false });
    expect(await usage.loadUsage(viewer)).toMatchObject({ stored: 1000 });
    await expect(reserve(viewer, 1000)).rejects.toMatchObject({ code: "limited" });
    store.failRemove = false;
    await reserve(viewer, 1000);
    expect(await usage.loadUsage(viewer)).toMatchObject({ stored: 0, reserved: 1000 });
    expect([...store.objects.keys()].some((k) => k.startsWith(workspace))).toBe(false);
  });

  test("a failed write leaves nothing behind", async () => {
    const { viewer } = await newUser();
    const r = await reserve(viewer, 1000);
    store.failWrite = true;
    await expect(files.storeFile(viewer, r.fileId, png(1000))).rejects.toThrow();
    expect(await usage.loadUsage(viewer)).toMatchObject({ stored: 0, reserved: 0 });
  });

  test("a workspace over a new limit keeps every file and can still read and remove them", async () => {
    const { viewer, workspace } = await newUser();
    const r = await reserve(viewer, 5000);
    await files.storeFile(viewer, r.fileId, png(5000));
    await limit(workspace, 100);
    await files.reconcileFiles(viewer);
    expect((await files.fileAddresses(viewer, [r.fileId], false))).toHaveLength(1);
    await expect(reserve(viewer, 1)).rejects.toMatchObject({ code: "limited" });
    expect(await files.removeFile(viewer, r.fileId)).toEqual({ objectRemoved: true });
    await reserve(viewer, 100);
  });

  test("another workspace's reservation is out of reach", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const r = await reserve(a.viewer, 100);
    await expect(files.storeFile(b.viewer, r.fileId, png(100))).rejects.toMatchObject({ code: "missing" });
    expect(await files.cancelFile(b.viewer, r.fileId)).toEqual({ cancelled: false, status: "gone" });
  });

  test("automatic screenshots reserve their room when authorized and are told to wait when there is none", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const hash = sha256((await connectByCode(viewer, [account])).accounts[0].token);
    await captures.setCaptureSettings(viewer, account.id, { enabled: true, entry: true, exit: true, consent: true });
    await admin.query(`INSERT INTO app.trade_deals (workspace_id, account_id, deal_ticket, position_ticket, type, entry, executed_at, symbol, volume, price, profit, commission, swap, fee, raw_time, source)
      SELECT $1, $2, g::text, '9', 'buy', 'in', now(), 'USDJPY', 1, 1, 0, 0, 0, 0, 'x', 'sync' FROM generate_series(1, 2) g`, [workspace, account.id]);
    const ask = (deal: string) => {
      const bytes = png(600);
      const parsed = parseCaptureRequest({
        v: 1, login: account.login, server: account.server, deal, order: null, position: "9", symbol: "USDJPY", side: "entry", timeframe: "M15", capturedAt: new Date().toISOString(),
        image: { sha256: createHash("sha256").update(bytes).digest("hex"), size: 600 }, unavailable: null,
      });
      if ("error" in parsed) throw new Error(parsed.error);
      return captures.authorizeCapture(hash, parsed);
    };
    await limit(workspace, 1000);
    const answers = await Promise.all([ask("1"), ask("2")]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 429]);
    expect(answers.find((a) => a.status === 429)!.body).toMatchObject({ code: "queue_full" });
    expect(await usage.loadUsage(viewer)).toMatchObject({ reserved: 600 });
    await expect(reserve(viewer, 500)).rejects.toMatchObject({ code: "limited" });
  });
});

describe("simultaneous work", () => {
  test("two uploads of a user run at once across servers; a third waits with Retry-After, and a stopped server's place returns", async () => {
    const { viewer } = await newUser();
    session.viewer = viewer;
    const release: (() => void)[] = [];
    files.validationProbe.at = async (step) => (step === "validating" ? new Promise<void>((resolve) => release.push(resolve)) : undefined);
    const send = async () => {
      become();
      const { fileId } = await reserve(viewer, 100);
      const request = new Request(`http://localhost:3000/api/files/${fileId}`, { method: "POST", headers: { origin: "http://localhost:3000", "x-tradeaxis-upload": "1" }, body: png(100) });
      return route.file(Object.assign(request, { nextUrl: new URL(request.url) }) as never, { params: Promise.resolve({ id: fileId }) } as never);
    };
    const waitFor = async (n: number) => { while (release.length < n) await new Promise((r) => setTimeout(r, 10)); };
    const first = send();
    await waitFor(1);
    const second = send();
    await waitFor(2);
    const third = await send();
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("10");
    release.forEach((r) => r());
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
    files.validationProbe.at = undefined;
    expect((await send()).status).toBe(200);
    expect(await db.rateStore.takeSlot("test:slot", 1, 60)).toBeTruthy();
    expect(await db.rateStore.takeSlot("test:slot", 1, 60)).toBeNull();
    await admin.query("UPDATE app.usage_slots SET expires_at = now() WHERE key = 'test:slot'");
    expect(await db.rateStore.takeSlot("test:slot", 1, 60)).toBeTruthy();
  });

  test("one import of a user at a time across servers; another user is not held up", async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    let finish = () => {};
    const running = rates.withSlot("import", a, 1, 60, () => new Promise<void>((resolve) => (finish = resolve)));
    await vi.waitFor(async () => expect(Number((await one("SELECT count(*) n FROM app.usage_slots WHERE key = $1", [rates.rateKey("import", a)])).n)).toBe(1));
    become();
    expect(await rates.withSlot("import", a, 1, 60, async () => 1)).toBeNull();
    expect(await rates.withSlot("import", b, 1, 60, async () => 1)).toEqual({ done: 1 });
    finish();
    await running;
    expect(await rates.withSlot("import", a, 1, 60, async () => 1)).toEqual({ done: 1 });
  });
});

describe("connected accounts", () => {
  test("a ninth account is refused, a connected one can reconnect, and disconnecting frees its place", async () => {
    const { viewer } = await newUser();
    const list = [];
    for (let i = 0; i < 9; i++) list.push(await addAccount(viewer));
    expect((await connectByCode(viewer, list.slice(0, 8))).accounts).toHaveLength(8);
    expect(await usage.loadUsage(viewer)).toMatchObject({ connected: 8, accountLimit: 8 });
    await expect(connector.createConnectCode(viewer, [{ accountId: list[8].id, zone: "UTC" }])).rejects.toMatchObject({ code: "limited", message: expect.stringContaining("At most 8") });
    const again = await connectByCode(viewer, [list[0]]);
    expect(again.accounts).toHaveLength(1);
    // Pause and resume keep the place.
    await captures.reportState(sha256(again.accounts[0].token), { paused: true, captureStatus: null } as never);
    expect(await usage.loadUsage(viewer)).toMatchObject({ connected: 8 });
    expect((await captures.reportState(sha256(again.accounts[0].token), { paused: false, captureStatus: null } as never)).status).toBe(200);
    await connector.disconnectAccount(viewer, list[1].id);
    expect((await connectByCode(viewer, [list[8]])).accounts).toHaveLength(1);
  });

  test("two approvals at the same time cannot both take the last place", async () => {
    const { viewer, workspace } = await newUser();
    await limit(workspace, 100 * MB, 1);
    const pairs = [];
    for (let i = 0; i < 2; i++) {
      const account = await addAccount(viewer);
      const { code, deviceId } = await connector.createPairing(viewer);
      await connector.pairConnector({ v: 1, code, identity: identityOf(account), terminal });
      pairs.push(deviceId);
    }
    const results = await Promise.allSettled(pairs.map((id) => connector.approveDevice(viewer, id, "UTC")));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    // The database refuses it for any other code path too.
    await expect(admin.query("UPDATE app.connector_devices SET status = 'active', account_id = (SELECT id FROM app.accounts a WHERE a.workspace_id = $1 AND NOT EXISTS (SELECT 1 FROM app.connector_devices d WHERE d.account_id = a.id AND d.status = 'active') LIMIT 1) WHERE workspace_id = $1 AND status = 'pending'", [workspace])).rejects.toMatchObject({ code: "TX004" });
  });

  test("a workspace over a new limit keeps its connections synchronizing", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const { token } = (await connectByCode(viewer, [account])).accounts[0];
    await limit(workspace, 0, 0);
    const answer = await route.sync(post({ v: 1, batchId: randomUUID(), seq: 1, sentAt: new Date().toISOString(), identity: identityOf(account), terminal, account: null, positions: [], orders: [], deals: [] }, "203.0.113.70", token));
    expect(answer.status).toBe(200);
  });
});
