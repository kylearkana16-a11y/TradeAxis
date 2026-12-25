import { createHash, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields } from "@/lib/accounts/account-input";
import { CAPTURE, parseCaptureRequest, type CaptureRequest } from "@/lib/connector/capture";
import { parseBatch, type SyncDeal } from "@/lib/connector/protocol";
import { accountSync } from "@/lib/connector/state";

/*
 * P2J-R1 database tests: automatic trade screenshots, the Paused state and broker symbol precision, through the real server code as the
 * restricted app role under row level security, on a disposable database (tests/db/setup.ts). Storage is an in-memory object store that,
 * like Storage, never overwrites an object; publication runs the real P2H-R `storeFile`. Letters refer to the P2J-R1 acceptance list.
 * Every account, ticket, price and image is synthetic.
 */

const store = vi.hoisted(() => ({ objects: new Map<string, Uint8Array>(), failWrite: false }));
vi.mock("@/server/storage", () => {
  class StorageFault extends Error {
    constructor(
      readonly operation: string,
      readonly status: number | null,
      readonly uncertain = false,
    ) {
      super(`storage ${operation} failed`);
    }
  }
  return {
    BUCKET: "workspace-files",
    WRITE_TOKEN_HEADER: "x-tradeaxis-write-token",
    StorageFault,
    writeObject: async (key: string, bytes: Uint8Array) => {
      if (store.failWrite) throw new StorageFault("write", 503);
      if (store.objects.has(key)) throw new StorageFault("write", 409);
      store.objects.set(key, bytes.slice());
    },
    readObject: async (key: string) => store.objects.get(key)?.slice() ?? null,
    signRead: async (key: string) => `https://storage.test/read/${key}?token=t`,
    signReads: async (keys: string[]) => new Map(keys.map((k) => [k, `https://storage.test/read/${k}?token=t`])),
    removeObjects: async (keys: string[]) => {
      for (const key of keys) store.objects.delete(key);
    },
  };
});

const admin = new Client(inject("adminUrl"));
let connector: typeof import("@/server/dal/connector");
let captures: typeof import("@/server/dal/captures");
let files: typeof import("@/server/dal/files");
let trading: typeof import("@/server/dal/trading");
let accounts: typeof import("@/server/dal/accounts");
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
let sha256: (s: string) => string;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  connector = await import("@/server/dal/connector");
  captures = await import("@/server/dal/captures");
  files = await import("@/server/dal/files");
  trading = await import("@/server/dal/trading");
  accounts = await import("@/server/dal/accounts");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  ({ sha256 } = await import("@/server/connector-auth"));
  await admin.connect();
});
afterAll(() => admin.end());

type Viewer = { sub: string };
type Account = { id: string; login: string; server: string };
interface Device { hash: string; deviceId: string; seq: number; account: Account }

const count = async (sql: string, args: unknown[] = []) => Number((await admin.query(sql, args)).rows[0].n);
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
/** A synthetic PNG header (signature + IHDR 1280x720); the seed makes each image distinct. */
const png = (seed = 0, pad = 200) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), 73, 72, 68, 82, ...u32(1280), ...u32(720), 8, 6, 0, 0, 0, seed & 255, ...new Array(pad).fill(7)]);
const hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function newUser() {
  const viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  return { viewer, workspace: workspace.id };
}
async function addAccount(viewer: Viewer): Promise<Account> {
  const parsed = parseAccountFields(
    {
      type: "Personal Live", provider: "Synthetic Broker", label: `Capture ${Math.random()}`, login: String(100_000 + Math.floor(Math.random() * 1e8)),
      server: "Synthetic-Demo", status: "Active", size: "", openedOn: "2026-11-01", openingBalance: "",
    },
    "2026-12-23",
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return (await accounts.createAccount(viewer, parsed.value, firmKey(parsed.value.providerName))).account;
}
const terminal = { build: 5000, connected: true, offsetMinutes: 0 };
const identityOf = (a: Account) => ({ login: a.login, server: a.server, company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging" }) as const;

async function connect(viewer: Viewer, account: Account): Promise<Device> {
  const { code, deviceId } = await connector.createPairing(viewer);
  const answer = await connector.pairConnector({ v: 1, code, identity: identityOf(account) as never, terminal });
  const token = (answer.body as { token: string }).token;
  await connector.approveDevice(viewer, deviceId, "UTC");
  return { hash: sha256(token), deviceId, seq: 0, account };
}

const deal = (over: Partial<SyncDeal>): SyncDeal => ({
  ticket: "1", order: null, position: null, time: "2026.12.01 09:00:00", type: "buy", entry: "in", symbol: "USDJPY", volume: "0.50", price: "156.420",
  profit: "0.00", commission: "-3.50", swap: "0.00", fee: "0.00", sl: null, tp: null, reason: "client", riskMoney: null, rewardMoney: null, ...over,
});
/** A closed position: opening deal 1000+2n, closing deal 1001+2n, position 9000+n. A Sell when `sell`. */
const closed = (n: number, sell = false): SyncDeal[] => [
  deal({ ticket: String(1000 + 2 * n), order: String(5000 + 2 * n), position: String(9000 + n), type: sell ? "sell" : "buy" }),
  deal({ ticket: String(1001 + 2 * n), order: String(5001 + 2 * n), position: String(9000 + n), time: "2026.12.01 10:30:00", type: sell ? "buy" : "sell", entry: "out", price: "156.900", profit: "153.00" }),
];
function send(device: Device, over: Record<string, unknown> = {}) {
  device.seq++;
  const message = {
    v: 1, batchId: randomUUID(), seq: device.seq, sentAt: new Date().toISOString(), identity: identityOf(device.account), terminal, account: null,
    positions: [], orders: [], deals: [], history: { from: "1970.01.01 00:00:00", to: "2026.12.20 00:00:00", complete: true }, ...over,
  };
  return connector.ingestBatch(device.hash, parseBatch(message));
}
async function consent(viewer: Viewer, accountId: string, entry = true, exit = true) {
  return captures.setCaptureSettings(viewer, accountId, { enabled: true, entry, exit, consent: true });
}
function request(device: Device, over: Partial<CaptureRequest> & { image?: CaptureRequest["image"] } = {}): CaptureRequest {
  const parsed = parseCaptureRequest({
    v: 1, login: device.account.login, server: device.account.server, deal: "1002", order: "5002", position: "9001", symbol: "USDJPY", side: "entry",
    timeframe: "M15", capturedAt: new Date().toISOString(), image: null, unavailable: null, ...over,
  });
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed;
}
/** Ask for a ticket and send the bytes, as the connector does. */
async function upload(device: Device, bytes: Uint8Array, over: Partial<CaptureRequest> = {}) {
  const auth = await captures.authorizeCapture(device.hash, request(device, { ...over, image: { sha256: hex(bytes), size: bytes.length } }));
  if (auth.status !== 200 || !("captureId" in auth.body)) return { auth, received: null };
  const { captureId, uploadTicket } = auth.body as { captureId: string; uploadTicket: string };
  return { auth, captureId, uploadTicket, received: await captures.receiveCapture(device.hash, captureId, uploadTicket, bytes) };
}
const journalOf = async (viewer: Viewer, tradeId: string) => (await trading.listTrading(viewer)).journal[tradeId];
const tradeOf = async (accountId: string, position: string) =>
  (await admin.query("SELECT id FROM app.trades WHERE account_id = $1 AND external_key = $2", [accountId, `POSITION:${position}`])).rows[0]?.id as string;

/** A written screenshot whose publication is not finished: no journal image and no read address, although its file is `ready`. */
async function unreadable(viewer: Viewer, tradeId: string, fileId: string) {
  expect(await count("SELECT count(*) n FROM app.files WHERE id = $1 AND status = 'ready'", [fileId])).toBe(1);
  expect((await journalOf(viewer, tradeId))?.images ?? []).toHaveLength(0);
  expect(await files.fileAddresses(viewer, [fileId], false)).toEqual([]);
  expect(await files.fileAddresses(viewer, [fileId], true)).toEqual([]);
}

describe("P2J-R1 consent", () => {
  test("A/B: capture is off by default; switching on needs explicit consent; the sync answer carries only consented switches; audited", async () => {
    const { viewer, workspace } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    const first = await send(device, { deals: closed(1) });
    expect(first.body).toMatchObject({ capture: { entry: false, exit: false } });
    const off = await upload(device, png(1), { deal: "1002" });
    expect(off.auth).toMatchObject({ status: 403, body: { code: "consent" } });
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE account_id = $1", [a.id])).toBe(0);

    await expect(captures.setCaptureSettings(viewer, a.id, { enabled: true, entry: true, exit: false })).rejects.toMatchObject({ code: "invalid" });
    const on = await consent(viewer, a.id, true, false);
    expect(on).toMatchObject({ enabled: true, entry: true, exit: false });
    expect(on.consentAt).not.toBeNull();
    expect((await send(device)).body).toMatchObject({ capture: { entry: true, exit: false } });
    // Exit stays off: refused before anything is stored.
    expect((await upload(device, png(2), { deal: "1003", order: "5003", side: "exit" })).auth).toMatchObject({ status: 403, body: { code: "consent" } });
    const actions = (await admin.query("SELECT action FROM app.audit_events WHERE workspace_id = $1 AND action LIKE 'capture.%'", [workspace])).rows.map((r) => r.action);
    expect(actions).toContain("capture.consent_given");
  });
});

describe("P2J-R1 association and publication", () => {
  test("C/D/E/M: entry and exit of a Buy and a Sell reach their own trade's journal with capture provenance and their own capture time", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: [...closed(1), ...closed(2, true)] });
    const capturedAt = new Date(Date.now() - 60_000).toISOString();
    const shots = [
      { deal: "1002", order: "5002", position: "9001", side: "entry" as const, seed: 1 },
      { deal: "1003", order: "5003", position: "9001", side: "exit" as const, seed: 2 },
      { deal: "1004", order: "5004", position: "9002", side: "entry" as const, seed: 3 },
      { deal: "1005", order: "5005", position: "9002", side: "exit" as const, seed: 4 },
    ];
    for (const s of shots) {
      const r = await upload(device, png(s.seed), { deal: s.deal, order: s.order, position: s.position, side: s.side, capturedAt });
      expect(r.received).toMatchObject({ status: 200, body: { status: "received" } });
    }
    expect(await captures.publishCaptures(viewer)).toEqual({ published: 3, waiting: 1 });
    expect(await captures.publishCaptures(viewer)).toEqual({ published: 1, waiting: 0 });
    for (const [position, sell] of [["9001", false], ["9002", true]] as const) {
      const tradeId = await tradeOf(a.id, position);
      const journal = await journalOf(viewer, tradeId);
      expect(journal.images.map((i) => [i.category, i.source])).toEqual([["Entry", "Automatic MT5 capture"], ["Exit", "Automatic MT5 capture"]]);
      expect(journal.images[0].capture).toEqual({ capturedAt, deal: sell ? "1004" : "1002", timeframe: "M15" });
    }
    // Bytes are dropped once published; the files are ready, private and carry the verified provenance.
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE account_id = $1 AND (content IS NOT NULL OR status <> 'published')", [a.id])).toBe(0);
    const rows = (await admin.query(`SELECT f.status, f.source, f.capture_side, f.capture_deal_ticket, f.uploaded_by, c.executed_at, c.captured_at
      FROM app.trade_captures c JOIN app.files f ON f.id = c.file_id WHERE c.account_id = $1 ORDER BY c.deal_ticket`, [a.id])).rows;
    expect(rows.map((r) => [r.status, r.source, r.capture_side, r.capture_deal_ticket, r.uploaded_by])).toEqual([
      ["ready", "mt5_capture", "entry", "1002", null], ["ready", "mt5_capture", "exit", "1003", null],
      ["ready", "mt5_capture", "entry", "1004", null], ["ready", "mt5_capture", "exit", "1005", null],
    ]);
    expect(rows[0].executed_at.toISOString()).toBe("2026-12-01T09:00:00.000Z");
    expect(rows[0].captured_at.toISOString()).toBe(capturedAt);
    // Preview and download go through the P2H short-lived addresses.
    const fileIds = (await journalOf(viewer, await tradeOf(a.id, "9001"))).images.map((i) => i.fileId!);
    expect((await files.fileAddresses(viewer, fileIds, false)).length).toBe(2);
  });

  test("F/G: partial closes and added executions keep one capture per deal; none overwrites another", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    const p = "9100";
    await send(device, {
      deals: [
        deal({ ticket: "2001", order: "6001", position: p, volume: "1.00" }),
        deal({ ticket: "2002", order: "6002", position: p, volume: "0.50", time: "2026.12.01 09:10:00" }),
        deal({ ticket: "2003", order: "6003", position: p, volume: "0.75", time: "2026.12.01 10:00:00", type: "sell", entry: "out", profit: "40.00" }),
        deal({ ticket: "2004", order: "6004", position: p, volume: "0.75", time: "2026.12.01 11:00:00", type: "sell", entry: "out", profit: "60.00" }),
      ],
    });
    for (const [d, o, side, seed] of [["2001", "6001", "entry", 1], ["2002", "6002", "entry", 2], ["2003", "6003", "exit", 3], ["2004", "6004", "exit", 4]] as const) {
      expect((await upload(device, png(seed), { deal: d, order: o, position: p, side })).received?.status).toBe(200);
    }
    await captures.publishCaptures(viewer);
    await captures.publishCaptures(viewer);
    const journal = await journalOf(viewer, await tradeOf(a.id, p));
    expect(journal.images.map((i) => `${i.category}:${i.capture?.deal}`)).toEqual(["Entry:2001", "Entry:2002", "Exit:2003", "Exit:2004"]);
  });

  test("an entry of a still-open position waits for its trade, then is published when the position closes", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    const [open, close] = closed(7);
    await send(device, { deals: [open] });
    expect((await upload(device, png(7), { deal: "1014", order: "5014", position: "9007" })).received?.status).toBe(200);
    expect(await captures.publishCaptures(viewer)).toEqual({ published: 0, waiting: 1 });
    await send(device, { deals: [close] });
    expect(await captures.publishCaptures(viewer)).toEqual({ published: 1, waiting: 0 });
    expect((await journalOf(viewer, await tradeOf(a.id, "9007"))).images).toHaveLength(1);
  });

  test("not yet synchronized deals and mismatched association are never attached to a guessed trade", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    expect((await upload(device, png(1))).auth).toMatchObject({ status: 409, body: { code: "not_synced" } });
    await send(device, { deals: closed(1) });
    // Wrong side for the deal, wrong position, wrong symbol, wrong order: refused, nothing stored.
    expect((await upload(device, png(1), { side: "exit" })).auth).toMatchObject({ status: 422, body: { code: "mismatch" } });
    expect((await upload(device, png(1), { position: "9999" })).auth).toMatchObject({ status: 422, body: { code: "mismatch" } });
    expect((await upload(device, png(1), { symbol: "EURUSD" })).auth).toMatchObject({ status: 422, body: { code: "mismatch" } });
    expect((await upload(device, png(1), { order: "1" })).auth).toMatchObject({ status: 422, body: { code: "mismatch" } });
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE account_id = $1", [a.id])).toBe(0);
  });
});

describe("P2J-R1 upload security", () => {
  test("I: a duplicate is answered as done; a different image of the same deal is refused; a ticket works once; replays change nothing", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const first = await upload(device, png(1));
    expect(first.received?.status).toBe(200);
    expect(await captures.receiveCapture(device.hash, first.captureId!, first.uploadTicket!, png(1))).toMatchObject({ status: 409, body: { code: "used" } });
    expect((await upload(device, png(1))).auth).toMatchObject({ status: 200, body: { done: true, status: "received" } });
    expect((await upload(device, png(9))).auth).toMatchObject({ status: 409, body: { code: "conflict" } });
    await captures.publishCaptures(viewer);
    expect((await upload(device, png(1))).auth).toMatchObject({ status: 200, body: { done: true, status: "published" } });
    expect((await journalOf(viewer, await tradeOf(a.id, "9001"))).images).toHaveLength(1);
  });

  test("concurrent uploads of one ticket: exactly one is held", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const bytes = png(1);
    const auth = await captures.authorizeCapture(device.hash, request(device, { image: { sha256: hex(bytes), size: bytes.length } }));
    const { captureId, uploadTicket } = auth.body as { captureId: string; uploadTicket: string };
    const results = await Promise.all([1, 2, 3].map(() => captures.receiveCapture(device.hash, captureId, uploadTicket, bytes)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE id = $1 AND status = 'received'", [captureId])).toBe(1);
  });

  test("content: checksum or size mismatch, a non-image, and a ticket of another capture are refused; nothing is held", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: [...closed(1), ...closed(2)] });
    const good = png(1);
    const auth = await captures.authorizeCapture(device.hash, request(device, { image: { sha256: hex(good), size: good.length } }));
    const { captureId, uploadTicket } = auth.body as { captureId: string; uploadTicket: string };
    expect(await captures.receiveCapture(device.hash, captureId, uploadTicket, png(2))).toMatchObject({ status: 422, body: { code: "checksum" } });
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE id = $1 AND status = 'rejected' AND content IS NULL", [captureId])).toBe(1);

    const text = new TextEncoder().encode("not an image at all, just text pretending");
    const auth2 = await captures.authorizeCapture(device.hash, request(device, { deal: "1004", order: "5004", position: "9002", image: { sha256: hex(text), size: text.length } }));
    const c2 = auth2.body as { captureId: string; uploadTicket: string };
    expect(await captures.receiveCapture(device.hash, c2.captureId, "taup_" + "A".repeat(43), text)).toMatchObject({ status: 409, body: { code: "used" } });
    expect(await captures.receiveCapture(device.hash, c2.captureId, c2.uploadTicket, text)).toMatchObject({ status: 422, body: { code: "content" } });
    // Oversized declarations never get a ticket.
    const raw = { ...request(device, { image: { sha256: hex(good), size: good.length } }), v: 1 };
    expect(parseCaptureRequest({ ...raw, image: { sha256: hex(good), size: 3 * 1024 * 1024 + 1 } })).toEqual({ error: "The screenshot is larger than 3 MB." });
    expect(parseCaptureRequest({ ...raw, capturedAt: new Date(Date.now() + 3_600_000).toISOString() })).toEqual({ error: "The capture time is in the future. Correct the PC clock." });
    expect(parseCaptureRequest({ ...raw, unavailable: "timeout" })).toEqual({ error: "Send either an image or an unavailable reason." });
  });

  test("L: an interrupted upload is retried with a new ticket for the same image; the expired ticket is refused", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const bytes = png(1);
    const first = await captures.authorizeCapture(device.hash, request(device, { image: { sha256: hex(bytes), size: bytes.length } }));
    const old = first.body as { captureId: string; uploadTicket: string };
    await admin.query("UPDATE app.trade_captures SET upload_expires_at = now() - interval '1 second' WHERE id = $1", [old.captureId]);
    expect(await captures.receiveCapture(device.hash, old.captureId, old.uploadTicket, bytes)).toMatchObject({ status: 409, body: { code: "expired" } });
    const again = await captures.authorizeCapture(device.hash, request(device, { image: { sha256: hex(bytes), size: bytes.length } }));
    const fresh = again.body as { captureId: string; uploadTicket: string };
    expect(fresh.captureId).toBe(old.captureId);
    expect(fresh.uploadTicket).not.toBe(old.uploadTicket);
    expect(await captures.receiveCapture(device.hash, old.captureId, old.uploadTicket, bytes)).toMatchObject({ status: 409 });
    expect(await captures.receiveCapture(device.hash, fresh.captureId, fresh.uploadTicket, bytes)).toMatchObject({ status: 200 });
  });

  test("H/S: one account's device can neither authorize nor upload for another account's deals; other workspaces see nothing", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const b = await addAccount(viewer);
    const da = await connect(viewer, a);
    const db = await connect(viewer, b);
    await consent(viewer, a.id);
    await consent(viewer, b.id);
    await send(db, { deals: closed(5) });
    // A's device naming B's deal: B's deal is not one of A's deals.
    expect((await upload(da, png(1), { deal: "1010", order: "5010", position: "9005" })).auth).toMatchObject({ status: 409, body: { code: "not_synced" } });
    // A's device presenting A's identity of B's login: refused before anything.
    expect((await upload(da, png(1), { login: b.login, deal: "1010", order: "5010", position: "9005" })).auth).toMatchObject({ status: 409, body: { code: "identity" } });
    const bAuth = await upload(db, png(2), { deal: "1010", order: "5010", position: "9005" });
    expect(bAuth.received?.status).toBe(200);
    // B's capture id with A's device: indistinguishable from none.
    expect(await captures.receiveCapture(da.hash, bAuth.captureId!, bAuth.uploadTicket!, png(2))).toMatchObject({ status: 409, body: { code: "missing" } });

    const other = await newUser();
    const { withUser } = await import("@/server/db");
    const seen = await withUser(other.viewer, (tx) => tx.tradeCapture.count());
    expect(seen).toBe(0);
    await captures.publishCaptures(other.viewer);
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE account_id = $1 AND status = 'received'", [b.id])).toBe(1);
  });

  test("Q: a revoked device can neither authorize, upload nor report state", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const bytes = png(1);
    const auth = await captures.authorizeCapture(device.hash, request(device, { image: { sha256: hex(bytes), size: bytes.length } }));
    const { captureId, uploadTicket } = auth.body as { captureId: string; uploadTicket: string };
    await connector.revokeDevice(viewer, device.deviceId);
    expect(await captures.receiveCapture(device.hash, captureId, uploadTicket, bytes)).toMatchObject({ status: 401 });
    expect(await captures.authorizeCapture(device.hash, request(device, { image: { sha256: hex(bytes), size: bytes.length } }))).toMatchObject({ status: 401 });
    expect(await captures.reportState(device.hash, { paused: true, captureStatus: null })).toMatchObject({ status: 401 });
  });

  test("lifecycle trigger: identity, checksum and finished captures never change; bytes arrive only with validation", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const r = await upload(device, png(1));
    await captures.publishCaptures(viewer);
    const id = r.captureId!;
    await expect(admin.query("UPDATE app.trade_captures SET deal_ticket = '1003' WHERE id = $1", [id])).rejects.toThrow(/identity/);
    await expect(admin.query("UPDATE app.trade_captures SET sha256 = repeat('a', 64) WHERE id = $1", [id])).rejects.toThrow(/identity/);
    await expect(admin.query("UPDATE app.trade_captures SET status = 'received' WHERE id = $1", [id])).rejects.toThrow(/cannot change/);
    await expect(admin.query("UPDATE app.trade_captures SET file_id = gen_random_uuid() WHERE id = $1", [id])).rejects.toThrow(/finished/);
    await expect(
      admin.query(`INSERT INTO app.trade_captures (workspace_id, account_id, deal_ticket, symbol, side, captured_at, status, sha256, byte_size, content, expires_at)
        SELECT workspace_id, id, '1', 'USDJPY', 'entry', now(), 'received', repeat('a', 64), 1, '\\x00', now() FROM app.accounts WHERE id = $1`, [a.id]),
    ).rejects.toThrow(/starts as/);
  });
});

describe("P2J-R1 journal integration", () => {
  test("J/N/O/P: unavailable notes, deletion without re-upload, manual images beside automatic ones, annotations preserved", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const tradeId = await tradeOf(a.id, "9001");
    await trading.saveJournalEntry(viewer, tradeId, {
      strategyId: null, notes: "Synthetic note", lesson: "Synthetic lesson", improvements: "Synthetic improvement", initialRisk: "", plannedRr: "", plannedRisk: "", plannedReward: "",
    } as never);
    // J: MT5 could not capture the exit: reported, never replaced with another image.
    const missing = await captures.authorizeCapture(device.hash, request(device, { deal: "1003", order: "5003", side: "exit", unavailable: "chart_unavailable" }));
    expect(missing).toMatchObject({ status: 200, body: { status: "unavailable" } });
    expect((await upload(device, png(1))).received?.status).toBe(200);
    await captures.publishCaptures(viewer);
    let journal = await journalOf(viewer, tradeId);
    expect(journal.captureNotes).toEqual([expect.objectContaining({ side: "exit", reason: "chart_unavailable" })]);
    expect(journal).toMatchObject({ notes: "Synthetic note", lesson: "Synthetic lesson", improvements: "Synthetic improvement" });

    // O: a manual image is added beside the automatic one.
    const manual = await files.reserveFile(viewer, { purpose: "journal", targetId: tradeId, clientKey: `manual-${randomUUID()}`, name: "annotated.png", mime: "image/png", size: png(5).length, category: "Annotated chart" });
    await files.storeFile(viewer, manual.fileId, png(5));
    journal = await journalOf(viewer, tradeId);
    expect(journal.images.map((i) => [i.category, i.source])).toEqual([["Entry", "Automatic MT5 capture"], ["Annotated chart", "Manual upload"]]);

    // N: deleting the automatic screenshot removes it for good; the same capture is never uploaded again.
    const automatic = journal.images.find((i) => i.source === "Automatic MT5 capture")!;
    await files.removeFile(viewer, automatic.fileId!);
    expect((await upload(device, png(1))).auth).toMatchObject({ status: 200, body: { done: true, status: "published" } });
    await captures.publishCaptures(viewer);
    journal = await journalOf(viewer, tradeId);
    expect(journal.images.map((i) => i.category)).toEqual(["Annotated chart"]);
    expect(journal.notes).toBe("Synthetic note");

    // P: a later synchronization (history resend) changes no annotation and no image.
    await send(device, { deals: closed(1) });
    expect(await journalOf(viewer, tradeId)).toMatchObject({ notes: "Synthetic note", lesson: "Synthetic lesson" });
  });

  test("T: a trade with 8 images keeps them; the capture is noted, never displacing an image; a full hold is refused", async () => {
    const { viewer, workspace } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const tradeId = await tradeOf(a.id, "9001");
    for (let i = 0; i < 8; i++) {
      const r = await files.reserveFile(viewer, { purpose: "journal", targetId: tradeId, clientKey: `fill-${randomUUID()}`, name: `m${i}.png`, mime: "image/png", size: png(i + 20).length, category: "Other" });
      await files.storeFile(viewer, r.fileId, png(i + 20));
    }
    expect((await upload(device, png(1))).received?.status).toBe(200);
    await captures.publishCaptures(viewer);
    const journal = await journalOf(viewer, tradeId);
    expect(journal.images).toHaveLength(8);
    expect(journal.captureNotes).toEqual([expect.objectContaining({ side: "entry", reason: "limit" })]);

    // The hold is bounded per workspace: 200 waiting captures (synthetic rows) and the next request waits.
    await admin.query(`INSERT INTO app.trade_captures (workspace_id, account_id, deal_ticket, symbol, side, captured_at, status, sha256, byte_size, upload_token_sha256, upload_expires_at, expires_at)
      SELECT $1, $2, (100000 + g)::text, 'USDJPY', 'entry', now(), 'authorized', repeat('b', 64), 10, repeat('c', 64), now(), now() + interval '1 day' FROM generate_series(1, 200) g`, [workspace, a.id]);
    expect((await upload(device, png(2), { deal: "1003", order: "5003", side: "exit" })).auth).toMatchObject({ status: 429, body: { code: "queue_full" } });
  });

  test("R: revoking consent stops capture and upload, discards what waits, and keeps saved screenshots", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: [...closed(1), ...closed(2)] });
    expect((await upload(device, png(1))).received?.status).toBe(200);
    await captures.publishCaptures(viewer);
    const waiting = await upload(device, png(2), { deal: "1004", order: "5004", position: "9002" });
    expect(waiting.received?.status).toBe(200);
    const state = await captures.revokeCaptureConsent(viewer, a.id);
    expect(state).toMatchObject({ enabled: false, entry: false, exit: false, consentAt: null });
    expect((await send(device)).body).toMatchObject({ capture: { entry: false, exit: false } });
    expect((await upload(device, png(3), { deal: "1003", order: "5003", side: "exit" })).auth).toMatchObject({ status: 403, body: { code: "consent" } });
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE id = $1 AND status = 'withdrawn' AND content IS NULL", [waiting.captureId])).toBe(1);
    await captures.publishCaptures(viewer);
    expect((await journalOf(viewer, await tradeOf(a.id, "9001"))).images).toHaveLength(1);
    expect((await journalOf(viewer, await tradeOf(a.id, "9002")))?.images ?? []).toHaveLength(0);
  });

  test("a failed Storage write leaves the capture held for a later request, then publishes it", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    await upload(device, png(1));
    store.failWrite = true;
    try {
      expect(await captures.publishCaptures(viewer)).toEqual({ published: 0, waiting: 1 });
    } finally {
      store.failWrite = false;
    }
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE account_id = $1 AND status = 'received' AND attempts = 1", [a.id])).toBe(1);
    expect(await captures.publishCaptures(viewer)).toEqual({ published: 1, waiting: 0 });
  });
});

describe("P2J-R1 paused state and symbol precision", () => {
  test("U/V: Pause is stored and shown as Paused (not live); captures wait; Resume or the next sync ends it without duplicates", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    expect(await captures.reportState(device.hash, { paused: true, captureStatus: "ready" })).toMatchObject({ status: 200, body: { paused: true } });
    const row = (await admin.query("SELECT paused_at, capture_status, last_seen_at, last_success_at, backfill_done, terminal_connected FROM app.connector_devices WHERE id = $1", [device.deviceId])).rows[0];
    expect(row.paused_at).not.toBeNull();
    expect(row.capture_status).toBe("ready");
    const sync = accountSync([{ status: "active", pairingExpiresAt: null, lastSeenAt: new Date(Date.now() - 3_600_000).toISOString(), lastSuccessAt: row.last_success_at.toISOString(), lastError: null, terminalConnected: true, backfillDone: true, pausedAt: row.paused_at.toISOString() }]);
    expect(sync).toMatchObject({ state: "paused", label: "Paused", current: false });
    expect((await upload(device, png(1))).auth).toMatchObject({ status: 409, body: { code: "paused" } });
    expect((await accounts.listAccountData(viewer)).accounts.find((x) => x.id === a.id)?.connection?.sync?.state).toBe("paused");

    // Resume through the next accepted message (a lost Resume report still ends the pause); history resent, nothing duplicated.
    await send(device, { deals: [...closed(1), ...closed(2)] });
    expect(await count("SELECT count(*) n FROM app.connector_devices WHERE id = $1 AND paused_at IS NULL", [device.deviceId])).toBe(1);
    expect(await count("SELECT count(*) n FROM app.trades WHERE account_id = $1", [a.id])).toBe(2);
    expect(await count("SELECT count(*) n FROM app.trading_events WHERE account_id = $1 AND kind IN ('sync_paused', 'sync_resumed')", [a.id])).toBe(2);
    expect((await upload(device, png(1))).received?.status).toBe(200);
    expect(await captures.reportState(device.hash, { paused: false, captureStatus: null })).toMatchObject({ status: 200, body: { paused: false } });
  });

  test("W: broker symbol digits are stored per account, updated when they change, and used for Live MT5 Data", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    const position = { ticket: "77", symbol: "USDJPY", type: "buy", volume: "0.10", priceOpen: "156.420", time: "2026.12.01 09:00:00", priceCurrent: "156.500", sl: null, tp: null, profit: "5.00", swap: "0.00" };
    await send(device, { positions: [position], symbols: [{ symbol: "USDJPY", digits: 3 }, { symbol: "XAUUSD.r", digits: 2 }] });
    let live = await connector.liveAccount(viewer, a.id);
    expect(live.digits).toEqual({ USDJPY: 3, "XAUUSD.r": 2 });
    // Stored prices are untouched by precision.
    expect(live.positions[0].openPrice).toBe("156.42");
    expect((await admin.query("SELECT open_price::text p FROM app.open_positions WHERE account_id = $1", [a.id])).rows[0].p).toBe("156.42000000");
    await send(device, { positions: [position], symbols: [{ symbol: "USDJPY", digits: 2 }] });
    live = await connector.liveAccount(viewer, a.id);
    expect(live.digits.USDJPY).toBe(2);
    expect(parseBatch({ v: 1, batchId: randomUUID(), seq: 1, sentAt: new Date().toISOString(), identity: identityOf(a), terminal, symbols: [{ symbol: "USDJPY", digits: 11 }] })).toEqual({ error: "Symbol 1: digits must be 0 to 10." });
  });
});

/*
 * P2J-R1 final security and compatibility corrections (owner phase "P2J-R1 — FINAL SECURITY AND COMPATIBILITY CORRECTIONS").
 */
describe("P2J-R1 final corrections", () => {
  test("broker compatibility: an Alpha Capital Group Free Trial and an account whose broker disabled EAs never capture; sync is unaffected", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await admin.query(
      "UPDATE app.accounts SET type = 'Prop Evaluation', environment = 'demo', stage = 'Free Trial', provider_name = 'Alpha Capital Group', size = 50000 WHERE id = $1",
      [a.id],
    );
    await expect(consent(viewer, a.id)).rejects.toThrow(/Alpha Capital Group does not enable Expert Advisors on Free Trial/);
    expect(await count("SELECT count(*) n FROM app.account_connections WHERE account_id = $1 AND capture_consent_at IS NULL AND NOT capture_enabled", [a.id])).toBe(1);
    // Even if the switches were on (set before the account became a Free Trial), the connector is told to capture nothing and tickets are refused.
    await admin.query("UPDATE app.account_connections SET capture_enabled = true, capture_entry = true, capture_exit = true, capture_consent_at = now() WHERE account_id = $1", [a.id]);
    const answer = await send(device, { deals: closed(1) });
    expect(answer).toMatchObject({ status: 200, body: { capture: { entry: false, exit: false } } });
    expect(await count("SELECT count(*) n FROM app.trades WHERE account_id = $1", [a.id])).toBe(1);
    expect((await upload(device, png(1))).auth).toMatchObject({ status: 403, body: { code: "not_permitted" } });
    expect((await captures.captureCounts(viewer, a.id)).eligibility).toMatchObject({ ok: false, code: "acg_free_trial" });

    // MT5 reports that the broker disabled Expert Advisors for the account.
    const b = await addAccount(viewer);
    const other = await connect(viewer, b);
    await consent(viewer, b.id);
    await send(other, { deals: closed(1) });
    expect(await captures.reportState(other.hash, { paused: null, captureStatus: "not_permitted" })).toMatchObject({ status: 200, body: { capture: { entry: false, exit: false } } });
    expect((await upload(other, png(1))).auth).toMatchObject({ status: 403, body: { code: "not_permitted" } });
    await expect(captures.setCaptureSettings(viewer, b.id, { enabled: true, entry: true, exit: false })).rejects.toThrow(/broker has disabled Expert Advisors/);
  });

  test("atomic quota: concurrent authorizations from two terminals of one workspace never exceed the workspace hold limit", async () => {
    const { viewer } = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const [da, db] = [await connect(viewer, a), await connect(viewer, b)];
    await consent(viewer, a.id);
    await consent(viewer, b.id);
    const many = [...closed(1), ...closed(2), ...closed(3), ...closed(4)];
    await send(da, { deals: many });
    await send(db, { deals: many });
    const limits = CAPTURE as { holdCount: number };
    const saved = limits.holdCount;
    limits.holdCount = 3;
    try {
      const asks = [1, 2, 3, 4].flatMap((n) =>
        [da, db].map((d, i) => {
          const bytes = png(10 * n + i);
          return captures.authorizeCapture(d.hash, request(d, { deal: String(1000 + 2 * n), order: String(5000 + 2 * n), position: String(9000 + n), image: { sha256: hex(bytes), size: bytes.length } }));
        }),
      );
      const answers = await Promise.all(asks);
      expect(answers.filter((x) => x.status === 200)).toHaveLength(3);
      expect(answers.filter((x) => x.status === 429 && x.body.code === "queue_full")).toHaveLength(5);
    } finally {
      limits.holdCount = saved;
    }
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE account_id IN ($1, $2) AND status = 'authorized'", [a.id, b.id])).toBe(3);
  });

  test("consent revoked while a publication is writing to Storage: the capture is withdrawn and the written file removed, never published", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const { captureId } = await upload(device, png(1));
    publishSeam().store = async (v, fileId, bytes) => {
      const stored = await files.storeFile(v, fileId, bytes);
      await unreadable(viewer, await tradeOf(a.id, "9001"), fileId); // written, not yet re-checked
      await captures.revokeCaptureConsent(viewer, a.id); // the owner revokes in another tab while the write completes
      await unreadable(viewer, await tradeOf(a.id, "9001"), fileId); // revoked, not yet removed
      return stored;
    };
    try {
      expect(await captures.publishCaptures(viewer)).toMatchObject({ published: 0 });
    } finally {
      publishSeam().store = undefined;
    }
    const row = (await admin.query("SELECT status, failure_reason, content, file_id FROM app.trade_captures WHERE id = $1", [captureId])).rows[0];
    expect(row).toMatchObject({ status: "withdrawn", failure_reason: "consent", content: null });
    expect(await count("SELECT count(*) n FROM app.journal_images WHERE file_id = $1", [row.file_id])).toBe(0);
    expect(await count("SELECT count(*) n FROM app.files WHERE id = $1 AND status = 'ready'", [row.file_id])).toBe(0);
    expect(store.objects.size === 0 || ![...store.objects.keys()].some((k) => k.includes(row.file_id))).toBe(true);
    expect((await journalOf(viewer, await tradeOf(a.id, "9001")))?.images ?? []).toHaveLength(0);
  });

  test("a publication interrupted after its write: finished only if still authorized, otherwise withdrawn and removed; unreadable until then", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: [...closed(1), ...closed(2)] });
    // The state a stopped server leaves behind: the file is written and `ready`, the capture still `publishing`.
    const interrupted = async (seed: number, over: Partial<CaptureRequest>) => {
      const { captureId } = await upload(device, png(seed), over);
      let fileId = "";
      publishSeam().store = async (v, id, bytes) => {
        await files.storeFile(v, id, bytes);
        fileId = id;
        throw new Error("server stopped");
      };
      try {
        await captures.publishCaptures(viewer);
      } finally {
        publishSeam().store = undefined;
      }
      await admin.query("UPDATE app.trade_captures SET status = 'publishing', file_id = $2, updated_at = now() - interval '11 minutes' WHERE id = $1", [captureId, fileId]);
      return { captureId, fileId };
    };
    const status = async (id: string | undefined) => (await admin.query("SELECT status FROM app.trade_captures WHERE id = $1", [id])).rows[0].status;

    const entry = await interrupted(1, {});
    await unreadable(viewer, await tradeOf(a.id, "9001"), entry.fileId);
    await captures.publishCaptures(viewer);
    expect(await status(entry.captureId)).toBe("published");
    expect((await journalOf(viewer, await tradeOf(a.id, "9001"))).images).toHaveLength(1);
    expect(await files.fileAddresses(viewer, [entry.fileId], false)).toHaveLength(1);

    const second = await interrupted(2, { deal: "1004", order: "5004", position: "9002" });
    await captures.setCaptureSettings(viewer, a.id, { enabled: true, entry: false, exit: true }); // this side switched off, consent kept
    await captures.publishCaptures(viewer);
    expect(await status(second.captureId)).toBe("withdrawn");
    expect(await count("SELECT count(*) n FROM app.files WHERE id = $1 AND status = 'ready'", [second.fileId])).toBe(0);
    expect((await journalOf(viewer, await tradeOf(a.id, "9002")))?.images ?? []).toHaveLength(0);
  });

  test("device revoked during upload or before publication: held captures are withdrawn and never published; the ticket stops working", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: [...closed(1), ...closed(2)] });
    const held = await upload(device, png(1));
    const bytes = png(2);
    const pending = await captures.authorizeCapture(device.hash, request(device, { deal: "1004", order: "5004", position: "9002", image: { sha256: hex(bytes), size: bytes.length } }));
    const { captureId, uploadTicket } = pending.body as { captureId: string; uploadTicket: string };
    await connector.revokeDevice(viewer, device.deviceId);
    expect(await captures.receiveCapture(device.hash, captureId, uploadTicket, bytes)).toMatchObject({ status: 401 });
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE id = ANY($1::uuid[]) AND status = 'withdrawn' AND failure_reason = 'device' AND content IS NULL", [[held.captureId, captureId]])).toBe(2);
    expect(await captures.publishCaptures(viewer)).toMatchObject({ published: 0 });
    expect(await count("SELECT count(*) n FROM app.journal_images ji JOIN app.trades t ON t.id = ji.trade_id WHERE t.account_id = $1", [a.id])).toBe(0);

    // Revoked while the Storage write runs: removed again.
    const b = await addAccount(viewer);
    const second = await connect(viewer, b);
    await consent(viewer, b.id);
    await send(second, { deals: closed(1) });
    const late = await upload(second, png(3));
    publishSeam().store = async (v, fileId, data) => {
      const stored = await files.storeFile(v, fileId, data);
      await connector.revokeDevice(viewer, second.deviceId);
      await unreadable(viewer, await tradeOf(b.id, "9001"), fileId);
      return stored;
    };
    try {
      expect(await captures.publishCaptures(viewer)).toMatchObject({ published: 0 });
    } finally {
      publishSeam().store = undefined;
    }
    expect((await admin.query("SELECT status, failure_reason FROM app.trade_captures WHERE id = $1", [late.captureId])).rows[0]).toMatchObject({ status: "withdrawn", failure_reason: "device" });
    expect(await count("SELECT count(*) n FROM app.journal_images ji JOIN app.trades t ON t.id = ji.trade_id WHERE t.account_id = $1", [b.id])).toBe(0);
  });

  test("bursts and stages: queue_full and busy are saved as Unavailable with their reason; pending stages show in the journal; trades are untouched", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: [...closed(1), ...closed(2)] });
    expect(await captures.authorizeCapture(device.hash, request(device, { unavailable: "queue_full" }))).toMatchObject({ status: 200, body: { status: "unavailable" } });
    expect(await captures.authorizeCapture(device.hash, request(device, { deal: "1003", order: "5003", side: "exit", unavailable: "busy" }))).toMatchObject({ status: 200 });
    await upload(device, png(5), { deal: "1004", order: "5004", position: "9002" });
    const notes = (await journalOf(viewer, await tradeOf(a.id, "9001"))).captureNotes;
    expect(notes).toEqual([
      expect.objectContaining({ side: "entry", reason: "queue_full", stage: "unavailable" }),
      expect.objectContaining({ side: "exit", reason: "busy", stage: "unavailable" }),
    ]);
    expect((await journalOf(viewer, await tradeOf(a.id, "9002"))).captureNotes).toEqual([expect.objectContaining({ stage: "pending_publication" })]);
    expect((await captures.captureCounts(viewer, a.id)).counts).toEqual({ unavailable: 2, pending_publication: 1 });
    expect(await count("SELECT count(*) n FROM app.trades WHERE account_id = $1", [a.id])).toBe(2);
    await captures.publishCaptures(viewer);
    expect((await captures.captureCounts(viewer, a.id)).counts).toEqual({ unavailable: 2, published: 1 });
  });

  test("durable expiry: held bytes past their deadline are dropped by the next connector message, without the owner opening TradeAxis", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    await consent(viewer, a.id);
    await send(device, { deals: closed(1) });
    const { captureId } = await upload(device, png(1));
    await admin.query("UPDATE app.trade_captures SET expires_at = now() - interval '1 minute' WHERE id = $1", [captureId]);
    await send(device);
    expect((await admin.query("SELECT status, failure_reason, content FROM app.trade_captures WHERE id = $1", [captureId])).rows[0]).toEqual({ status: "expired", failure_reason: "expired", content: null });
  });

  test("live figures: account figures and positions of the same message are shown together; later figures keep their own time; history stays throttled", async () => {
    const { viewer } = await newUser();
    const a = await addAccount(viewer);
    const device = await connect(viewer, a);
    const position = (profit: string) => ({ ticket: "77", symbol: "USDJPY", type: "buy", volume: "0.10", priceOpen: "156.420", time: "2026.12.01 09:00:00", priceCurrent: "156.500", sl: null, tp: null, profit, swap: "0.00" });
    const account = (profit: string, equity: string) => ({ balance: "50000.00", equity, profit, margin: "100.00", freeMargin: equity, marginLevel: "50000.00", credit: "0.00" });
    await send(device, { account: account("5.00", "50005.00"), positions: [position("5.00")] });
    let live = await connector.liveAccount(viewer, a.id);
    expect(live.live).toMatchObject({ floatingPl: "5.00", equity: "50005.00" });
    expect(live.live!.observedAt).toBe(live.live!.positionsAt);
    // Prices move: one message with both. The live figures follow; the snapshot history does not add a row within 30 s.
    await send(device, { account: account("-7.25", "49992.75"), positions: [position("-7.25")] });
    live = await connector.liveAccount(viewer, a.id);
    expect(live.live).toMatchObject({ floatingPl: "-7.25", equity: "49992.75" });
    expect(live.live!.observedAt).toBe(live.live!.positionsAt);
    expect(live.positions[0].profit).toBe("-7.25");
    expect(live.snapshot?.floatingPl).toBe("5.00");
    expect(await count("SELECT count(*) n FROM app.account_snapshots WHERE account_id = $1", [a.id])).toBe(1);
    // A message with account figures only: they keep their own time, the positions keep theirs; nothing is forced to agree.
    await new Promise((r) => setTimeout(r, 5));
    await send(device, { account: account("-9.00", "49991.00"), positions: null });
    live = await connector.liveAccount(viewer, a.id);
    expect(live.live!.floatingPl).toBe("-9.00");
    expect(live.positions[0].profit).toBe("-7.25");
    expect(live.live!.observedAt > live.live!.positionsAt!).toBe(true);
  });

  test("pause with several terminals: pausing one account never pauses, blocks or hides another; consent revocation during pause discards its queue", async () => {
    const { viewer } = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const [da, db] = [await connect(viewer, a), await connect(viewer, b)];
    await consent(viewer, a.id);
    await consent(viewer, b.id);
    await send(da, { deals: closed(1) });
    await send(db, { deals: closed(1) });
    const heldBeforePause = await upload(da, png(1));
    expect(await captures.reportState(da.hash, { paused: true, captureStatus: null })).toMatchObject({ status: 200, body: { paused: true } });
    expect(await count("SELECT count(*) n FROM app.connector_devices WHERE id = $1 AND paused_at IS NULL", [db.deviceId])).toBe(1);
    expect((await upload(da, png(2), { deal: "1003", order: "5003", side: "exit" })).auth).toMatchObject({ status: 409, body: { code: "paused" } });
    expect((await upload(db, png(3))).received?.status).toBe(200);
    expect((await send(db, { deals: [...closed(1), ...closed(2)] })).status).toBe(200);
    expect(await count("SELECT count(*) n FROM app.trades WHERE account_id = $1", [b.id])).toBe(2);
    const states = (await accounts.listAccountData(viewer)).accounts;
    expect(states.find((x) => x.id === a.id)?.connection?.sync?.state).toBe("paused");
    expect(states.find((x) => x.id === b.id)?.connection?.sync?.state).not.toBe("paused");
    // Images received before the pause were captured and uploaded with consent: they publish. Revoking consent during the pause would
    // have withdrawn them; here account B's is published too.
    expect(await captures.publishCaptures(viewer)).toMatchObject({ published: 2 });
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE id = $1 AND status = 'published'", [heldBeforePause.captureId])).toBe(1);
    await send(da, { deals: [...closed(1), ...closed(2)] });
    const queued = await upload(da, png(4), { deal: "1004", order: "5004", position: "9002" });
    await captures.reportState(da.hash, { paused: true, captureStatus: null });
    await captures.revokeCaptureConsent(viewer, a.id);
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE id = $1 AND status = 'withdrawn'", [queued.captureId])).toBe(1);
    expect(await count("SELECT count(*) n FROM app.account_connections WHERE account_id = $1 AND capture_enabled", [b.id])).toBe(1);
  });

  test("no cross-workspace leakage: counts, notes and publication see only the caller's workspace", async () => {
    const owner = await newUser();
    const a = await addAccount(owner.viewer);
    const device = await connect(owner.viewer, a);
    await consent(owner.viewer, a.id);
    await send(device, { deals: closed(1) });
    await upload(device, png(1));
    const stranger = await newUser();
    expect((await captures.captureCounts(stranger.viewer, a.id)).counts).toEqual({});
    expect(await captures.publishCaptures(stranger.viewer)).toEqual({ published: 0, waiting: 0 });
    await expect(captures.revokeCaptureConsent(stranger.viewer, a.id)).rejects.toThrow();
    expect(await count("SELECT count(*) n FROM app.trade_captures WHERE account_id = $1 AND status = 'received'", [a.id])).toBe(1);
  });
});

function publishSeam() {
  return captures.publishSeam;
}
