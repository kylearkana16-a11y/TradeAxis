import { createHash, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, test, vi } from "vitest";

/*
 * Private file lifecycle on a disposable database, through the real data functions under the restricted role. Storage itself is replaced
 * by an in-memory object store here (`@/server/storage`) that, like Storage, never overwrites an existing object. These tests cover the
 * database side deterministically: the pending -> validating -> ready lifecycle, concurrency at named points inside a validation (no
 * timing), limits, idempotency, rejection, failure and recovery cleanup, replacement, tracked deletion, workspace isolation and untouched
 * records. `app_storage.object_access` (the storage.objects policies) is tested here directly; the policies themselves run against a real
 * Supabase Storage server in CI (tests/auth/storage-policies.spec.ts).
 */

const store = vi.hoisted(() => ({
  objects: new Map<string, Uint8Array>(),
  writes: [] as { key: string; mime: string; token: string }[],
  failRemove: false,
  /** "refused": Storage answered an error. "uncertain": the bytes were committed but the answer was lost (timeout). */
  failWrite: null as null | "refused" | "uncertain",
}));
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
    writeObject: async (key: string, bytes: Uint8Array, mime: string, token: string) => {
      if (store.failWrite === "refused") throw new StorageFault("write", 503);
      if (store.objects.has(key)) throw new StorageFault("write", 409);
      store.objects.set(key, bytes.slice());
      store.writes.push({ key, mime, token });
      if (store.failWrite === "uncertain") throw new StorageFault("write", null, true);
    },
    readObject: async (key: string) => store.objects.get(key)?.slice() ?? null,
    signRead: async (key: string, name?: string) => `https://storage.test/read/${key}?token=t${name ? "&download" : ""}`,
    signReads: async (keys: string[]) => new Map(keys.map((k) => [k, `https://storage.test/read/${k}?token=t`])),
    removeObjects: async (keys: string[]) => {
      if (store.failRemove) throw new StorageFault("remove", 503);
      for (const key of keys) store.objects.delete(key);
    },
  };
});

type Files = typeof import("@/server/dal/files");
const admin = new Client(inject("adminUrl"));
let files: Files;
let trading: typeof import("@/server/dal/trading");
let accounts: typeof import("@/server/dal/accounts");
let ledger: typeof import("@/server/dal/ledger");
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
let loadWorkspaceRecords: typeof import("@/server/dal/analytics").loadWorkspaceRecords;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  files = await import("@/server/dal/files");
  trading = await import("@/server/dal/trading");
  accounts = await import("@/server/dal/accounts");
  ledger = await import("@/server/dal/ledger");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  ({ loadWorkspaceRecords } = await import("@/server/dal/analytics"));
  await admin.connect();
});
afterAll(() => admin.end());
beforeEach(() => {
  store.failRemove = false;
  store.failWrite = null;
  files.validationProbe.at = undefined;
});

type Viewer = { sub: string };
type Purpose = import("@/lib/attachments").FilePurpose;
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
/** A synthetic PNG header with valid dimensions; the content checks need nothing more. */
const png = (seed = 0, pad = 64) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), 73, 72, 68, 82, ...u32(640), ...u32(480), 8, 6, 0, 0, 0, seed & 255, ...new Array(pad).fill(7)]);
const pdf = () => new TextEncoder().encode("%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const KEY = /^[0-9a-f-]{36}\/[a-z]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function newUser() {
  const viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  return { viewer, workspace: workspace.id };
}

async function addAccount(viewer: Viewer) {
  const { parseAccountFields, firmKey } = await import("@/lib/accounts/account-input");
  const parsed = parseAccountFields(
    { type: "Prop Funded", provider: "Alpha Capital", label: `Alpha ${randomUUID().slice(0, 6)}`, login: String(Math.floor(Math.random() * 1e9)), server: "Alpha-Live", status: "Active", size: "50000", openedOn: "2026-12-01", openingBalance: "" },
    "2026-12-23",
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return (await accounts.createAccount(viewer, parsed.value, firmKey(parsed.value.providerName))).account.id;
}

/** A trade as a synchronization or import would leave it; TradeAxis has no action that creates one. */
async function addTrade(workspace: string, account: string) {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO app.trades (id, workspace_id, account_id, external_key, trading_day, symbol, direction, recorded_net) VALUES ($1, $2, $3, $4, '2026-12-01', 'XAUUSD', 'Buy', '125.50')`,
    [id, workspace, account, `T-${id.slice(0, 8).toUpperCase()}`],
  );
  return id;
}

async function addExpense(workspace: string) {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO app.ledger_entries (id, workspace_id, "group", kind, amount, currency, entry_date, status, source, deductibility)
     VALUES ($1, $2, 'overhead', 'Software', '49.99', 'USD', '2026-12-05', 'Paid', 'manual', 'partial')`,
    [id, workspace],
  );
  return id;
}

const row = async (sql: string, params: unknown[] = []) => (await admin.query(sql, params)).rows[0];
const count = async (sql: string, params: unknown[] = []) => Number((await admin.query(sql, params)).rows[0].count);
const keyOf = async (fileId: string) => (await row("SELECT object_key FROM app.files WHERE id = $1", [fileId])).object_key as string;

type Input = Partial<import("@/server/dal/files").ReserveInput> & { purpose: Purpose };
const reserve = (viewer: Viewer, input: Input, data: Uint8Array = png(), name = "chart.png", mime = "image/png") =>
  files.reserveFile(viewer, { targetId: null, clientKey: randomUUID(), name, mime, size: data.length, ...input });

/** Reserve, then send the bytes as the browser does (the upload route calls `storeFile`). */
async function upload(viewer: Viewer, input: Input, data = png(), name = "chart.png", mime = "image/png") {
  const reservation = await reserve(viewer, input, data, name, mime);
  const done = await files.storeFile(viewer, reservation.fileId, data);
  return { reservation, key: await keyOf(reservation.fileId), done };
}

/** Pauses the next validation at `step` until `release` is called; deterministic, no timing. */
function pauseAt(step: "validating" | "written" | "verified") {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const reached = new Promise<string>((resolve) => {
    files.validationProbe.at = async (at, fileId) => {
      if (at !== step) return;
      files.validationProbe.at = undefined;
      resolve(fileId);
      await gate;
    };
  });
  return { reached, release: () => release() };
}

/** Moves a deadline into the past, as time passing would. */
const passDeadline = (fileId: string) => admin.query("UPDATE app.files SET upload_deadline = now() - interval '1 second' WHERE id = $1", [fileId]);

describe("lifecycle: pending -> validating -> ready", () => {
  test("A: a stored screenshot is validated, written once at a secret key, read back, hashed and listed with its trade", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const data = png(3);
    const reservation = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" }, data);
    expect(reservation).toEqual({ fileId: expect.any(String) });
    const pending = await row("SELECT status, object_key, write_token_sha256, upload_deadline FROM app.files WHERE id = $1", [reservation.fileId]);
    expect(pending).toMatchObject({ status: "pending", write_token_sha256: null, upload_deadline: null });
    // The key is random and is not the file id the browser knows.
    expect(pending.object_key).toMatch(KEY);
    expect(pending.object_key.startsWith(`${workspace}/journal/`)).toBe(true);
    expect(pending.object_key).not.toContain(reservation.fileId);

    const done = await files.storeFile(viewer, reservation.fileId, data);
    expect(done).toMatchObject({ purpose: "journal", tradeId: trade, image: { name: "chart.png", category: "Entry", source: "Manual upload" } });
    const file = await row("SELECT status, sha256, byte_size, width, height, validated_at, uploaded_by, source, write_token_sha256 FROM app.files WHERE id = $1", [reservation.fileId]);
    expect(file).toMatchObject({ status: "ready", sha256: sha(data), byte_size: data.length, width: 640, height: 480, uploaded_by: viewer.sub, source: "upload", write_token_sha256: null });
    expect(file.validated_at).not.toBeNull();
    // L: one write, of exactly the validated bytes, with the proved type and a one-time token; the stored object has the same checksum.
    expect(store.writes.filter((w) => w.key === pending.object_key)).toEqual([{ key: pending.object_key, mime: "image/png", token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) }]);
    expect(sha(store.objects.get(pending.object_key)!)).toBe(file.sha256);
    const records = await loadWorkspaceRecords(viewer);
    expect(records.journal[trade].images.map((i) => i.fileId)).toEqual([reservation.fileId]);
    expect(await row("SELECT changes FROM app.audit_events WHERE entity_id = $1 AND action = 'file.uploaded'", [reservation.fileId])).toEqual({
      changes: { purpose: "journal", byteSize: data.length, mime: "image/png", sha256: sha(data) },
    });
  });

  test("the database enforces the lifecycle: no shortcut to ready, no change of key, identity or validated content", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const r = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    const hash = "a".repeat(64);
    await expect(admin.query("UPDATE app.files SET status = 'ready', sha256 = $2, validated_at = now() WHERE id = $1", [r.fileId, hash])).rejects.toMatchObject({ code: "23514" });
    await expect(admin.query("UPDATE app.files SET object_key = $2 WHERE id = $1", [r.fileId, `${workspace}/journal/${randomUUID()}`])).rejects.toMatchObject({ code: "23514" });
    // Validating needs a token and a deadline; the token exists only while validating.
    await expect(admin.query("UPDATE app.files SET status = 'validating' WHERE id = $1", [r.fileId])).rejects.toMatchObject({ code: "23514" });
    await expect(admin.query("UPDATE app.files SET write_token_sha256 = $2 WHERE id = $1", [r.fileId, hash])).rejects.toMatchObject({ code: "23514" });
    // A new row starts pending and unvalidated; its key never equals its id.
    const id = randomUUID();
    const insert = (status: string, key: string) =>
      admin.query("INSERT INTO app.files (id, workspace_id, object_key, purpose, original_name, mime, byte_size, uploaded_by, status, sha256, validated_at) VALUES ($1, $2, $3, 'journal', 'x.png', 'image/png', 10, $4, $5, $6, $7)", [
        id, workspace, key, viewer.sub, status, status === "ready" ? hash : null, status === "ready" ? new Date() : null,
      ]);
    await expect(insert("ready", `${workspace}/journal/${randomUUID()}`)).rejects.toMatchObject({ code: "23514" });
    await expect(insert("pending", `${workspace}/journal/${id}`)).rejects.toMatchObject({ code: "23514" });
    await expect(insert("pending", `${workspace}/profile/${randomUUID()}`)).rejects.toMatchObject({ code: "23514" });
    // Once ready, the validated content is fixed; a rejected file can never become ready.
    const done = await files.storeFile(viewer, r.fileId, png());
    expect(done.purpose).toBe("journal");
    await expect(admin.query("UPDATE app.files SET sha256 = $2 WHERE id = $1", [r.fileId, hash])).rejects.toMatchObject({ code: "23514" });
    await expect(admin.query("UPDATE app.files SET byte_size = 11 WHERE id = $1", [r.fileId])).rejects.toMatchObject({ code: "23514" });
    await expect(admin.query("UPDATE app.files SET status = 'validating' WHERE id = $1", [r.fileId])).rejects.toMatchObject({ code: "23514" });
  });

  test("eight per trade, also when reservations race; the ninth is refused and nothing is left behind", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const one = () => files.reserveFile(viewer, { purpose: "journal", targetId: trade, category: "Trade chart", clientKey: randomUUID(), name: "c.png", mime: "image/png", size: 100 });
    const results = await Promise.allSettled(Array.from({ length: 12 }, one));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(8);
    expect(results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason.code)).toEqual(new Array(4).fill("invalid"));
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(8);
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(8);
    await expect(one()).rejects.toMatchObject({ code: "invalid", message: "This trade already has 8 screenshots. Remove one to add another." });
  });

  test("unsupported types, SVG, oversized and empty files are refused before any reservation", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const base = { purpose: "journal" as const, targetId: trade, category: "Entry", clientKey: randomUUID(), name: "x.png" };
    for (const wrong of [{ mime: "image/svg+xml", size: 10 }, { mime: "text/html", size: 10 }, { mime: "application/pdf", size: 10 }, { mime: "image/png", size: 3 * 1048576 + 1 }, { mime: "image/png", size: 0 }]) {
      await expect(files.reserveFile(viewer, { ...base, ...wrong })).rejects.toMatchObject({ code: "invalid" });
    }
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
  });

  test("saving the journal keeps every image; removing an image changes no trade value", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const a = await upload(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    const b = await upload(viewer, { purpose: "journal", targetId: trade, category: "Exit" }, png(1), "exit.png");
    const before = await row("SELECT recorded_net, strategy_id, initial_risk, external_key FROM app.trades WHERE id = $1", [trade]);
    const saved = await trading.saveJournalEntry(viewer, trade, { notes: "n", lesson: "l", improvements: "i", initialRisk: "", plannedRr: "", plannedRisk: "", plannedReward: "", strategyId: null });
    expect(saved.entry.images.map((i) => i.fileId)).toEqual([a.reservation.fileId, b.reservation.fileId]);
    expect(await files.removeFile(viewer, a.reservation.fileId)).toEqual({ objectRemoved: true });
    expect(store.objects.has(a.key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.files WHERE id = $1", [a.reservation.fileId])).toBe(0);
    expect(await row("SELECT recorded_net, strategy_id, initial_risk, external_key FROM app.trades WHERE id = $1", [trade])).toEqual(before);
    expect(await row("SELECT notes, lesson, improvements FROM app.journal_entries WHERE trade_id = $1", [trade])).toEqual({ notes: "n", lesson: "l", improvements: "i" });
    expect((await loadWorkspaceRecords(viewer)).journal[trade].images.map((i) => i.fileId)).toEqual([b.reservation.fileId]);
  });
});

describe("validation races (deterministic)", () => {
  test("C, E: while one request validates, a second request with other bytes is refused; the stored bytes are the validated ones", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const good = png(10);
    const evil = png(11, 900);
    const r = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" }, good);
    const pause = pauseAt("validating");
    const first = files.storeFile(viewer, r.fileId, good);
    expect(await pause.reached).toBe(r.fileId);
    expect(await row("SELECT status FROM app.files WHERE id = $1", [r.fileId])).toEqual({ status: "validating" });
    await expect(files.storeFile(viewer, r.fileId, evil)).rejects.toMatchObject({ code: "changed", message: "This file is already being checked. Nothing was changed." });
    // The same chosen file cannot be reserved again either while it is checked.
    await expect(files.reserveFile(viewer, { purpose: "journal", targetId: trade, category: "Entry", clientKey: (await row("SELECT client_key FROM app.files WHERE id = $1", [r.fileId])).client_key, name: "chart.png", mime: "image/png", size: good.length })).rejects.toMatchObject({ code: "changed" });
    pause.release();
    await expect(first).resolves.toMatchObject({ purpose: "journal" });
    const key = await keyOf(r.fileId);
    expect(store.writes.filter((w) => w.key === key)).toHaveLength(1);
    expect(sha(store.objects.get(key)!)).toBe(sha(good));
    expect(await row("SELECT sha256 FROM app.files WHERE id = $1", [r.fileId])).toEqual({ sha256: sha(good) });
  });

  test("E: two requests with different bytes at the same moment: exactly one is validated and stored, the other changes nothing", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const a = png(20);
    const b = png(21, 300);
    // Reserved at the larger size: more bytes than reserved are refused whoever comes first (P2K.4), which is not the race tested here.
    const r = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" }, b);
    const results = await Promise.allSettled([files.storeFile(viewer, r.fileId, a), files.storeFile(viewer, r.fileId, b)]);
    // Either the second one lost the claim (refused) or it came after the first finished (a replay that stores nothing).
    expect(results.some((x) => x.status === "fulfilled")).toBe(true);
    for (const x of results) if (x.status === "rejected") expect(x.reason).toMatchObject({ code: "changed" });
    const key = await keyOf(r.fileId);
    expect(store.writes.filter((w) => w.key === key)).toHaveLength(1);
    const stored = (await row("SELECT sha256 FROM app.files WHERE id = $1", [r.fileId])).sha256;
    expect([sha(a), sha(b)]).toContain(stored);
    expect(sha(store.objects.get(key)!)).toBe(stored);
  });

  test("G: a replay after success, even with other bytes, answers with the saved file and never touches the object", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const input = { purpose: "journal" as const, targetId: trade, category: "Exit", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: png().length };
    const [a, b] = await Promise.all([files.reserveFile(viewer, input), files.reserveFile(viewer, input)]);
    expect(a.fileId).toBe(b.fileId);
    const first = await files.storeFile(viewer, a.fileId, png());
    const key = await keyOf(a.fileId);
    const replay = await files.storeFile(viewer, a.fileId, png(99, 500));
    expect(replay).toEqual(first);
    expect(store.writes.filter((w) => w.key === key)).toHaveLength(1);
    expect(sha(store.objects.get(key)!)).toBe(sha(png()));
    expect(await files.reserveFile(viewer, input)).toEqual({ fileId: a.fileId, done: true });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(1);
  });

  test("C, D: during validation the file cannot be cancelled, removed or replaced through the app", async () => {
    const { viewer } = await newUser();
    const r = await reserve(viewer, { purpose: "profile" });
    const pause = pauseAt("written");
    const running = files.storeFile(viewer, r.fileId, png());
    await pause.reached;
    expect(await files.cancelFile(viewer, r.fileId)).toEqual({ cancelled: false, status: "validating" });
    await expect(files.removeFile(viewer, r.fileId)).rejects.toMatchObject({ code: "missing" });
    // O: an object that is not validated yet is never signed for the app.
    expect(await files.fileAddresses(viewer, [r.fileId], false)).toEqual([]);
    expect(await files.fileAddresses(viewer, [r.fileId], true)).toEqual([]);
    pause.release();
    await expect(running).resolves.toMatchObject({ purpose: "profile", replaced: false });
    expect(await files.fileAddresses(viewer, [r.fileId], false)).toHaveLength(1);
  });

  test("L: bytes changed in storage after the write (a concurrent writer) are never published; the object is removed", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const r = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    const key = await keyOf(r.fileId);
    const pause = pauseAt("written");
    const running = files.storeFile(viewer, r.fileId, png(1));
    await pause.reached;
    store.objects.set(key, new TextEncoder().encode("<html><script>alert(1)</script></html>"));
    pause.release();
    await expect(running).rejects.toMatchObject({ code: "changed", message: "The stored file did not match what was sent. Nothing was saved. Try again." });
    expect(store.objects.has(key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.files WHERE id = $1", [r.fileId])).toBe(0);
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(0);
    expect(await count("SELECT count(*) FROM app.audit_events WHERE entity_id = $1 AND action = 'file.failed' AND changes->>'reason' = 'verify'", [r.fileId])).toBe(1);
  });

  test("D: the parent deleted during validation: the file never becomes ready and its object is cleaned up after its deadline", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const trade = await addTrade(workspace, account);
    const r = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    const key = await keyOf(r.fileId);
    const pause = pauseAt("verified");
    const running = files.storeFile(viewer, r.fileId, png());
    await pause.reached;
    const preview = await accounts.accountDeletionPreview(viewer, account);
    await accounts.deleteAccount(viewer, account, preview.phrase, preview.counts);
    expect(await row("SELECT status, write_token_sha256 FROM app.files WHERE id = $1", [r.fileId])).toEqual({ status: "deleting", write_token_sha256: null });
    pause.release();
    await expect(running).rejects.toMatchObject({ code: "changed" });
    expect(await count("SELECT count(*) FROM app.files WHERE id = $1 AND status = 'ready'", [r.fileId])).toBe(0);
    // The object goes at once; the row waits for the deadline in case a write were still in flight, then goes too.
    await files.reconcileFiles(viewer);
    expect(store.objects.has(key)).toBe(false);
    await passDeadline(r.fileId);
    await files.reconcileFiles(viewer);
    expect(await count("SELECT count(*) FROM app.files WHERE id = $1", [r.fileId])).toBe(0);
  });

  test("I: refused content is never written, never ready; its slot is freed and the row goes", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const r = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" }, html);
    const key = await keyOf(r.fileId);
    await expect(files.storeFile(viewer, r.fileId, html)).rejects.toMatchObject({ code: "invalid" });
    expect(store.writes.some((w) => w.key === key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(0);
    expect(await count("SELECT count(*) FROM app.audit_events WHERE workspace_id = $1 AND action = 'file.rejected'", [workspace])).toBe(1);
    // A rejected reservation cannot be sent again; choosing the file again starts a new one.
    await expect(files.storeFile(viewer, r.fileId, png())).rejects.toMatchObject({ code: "missing" });
  });

  test("Q: a category limit cannot be bypassed by declaring a small size and sending more", async () => {
    const { viewer, workspace } = await newUser();
    const id = randomUUID();
    await trading.saveStrategy(viewer, id, { name: "Limits", description: "", instruments: "", timeframe: "", rr: "", target: "Custom", maxTrades: "", risk: "", breakEven: "", entry: "", exit: "", session: "" }, []);
    const r = await reserve(viewer, { purpose: "strategy", targetId: id, size: 1000 });
    const big = png(1, 2 * 1048576);
    await expect(files.storeFile(viewer, r.fileId, big)).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("larger than 2 MB") });
    expect(store.writes.some((w) => w.key.startsWith(`${workspace}/strategy/`))).toBe(false);
    // And the database refuses such a size for a strategy or profile file outright.
    const r2 = await reserve(viewer, { purpose: "profile" });
    await expect(admin.query("UPDATE app.files SET byte_size = $2 WHERE id = $1", [r2.fileId, 2 * 1048576 + 1])).rejects.toMatchObject({ code: "23514" });
  });
});

describe("failure, recovery and cleanup", () => {
  test("a lost connection before the bytes arrive keeps the reservation; the retry reuses it and stores once", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const input = { purpose: "journal" as const, targetId: trade, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: png().length };
    const first = await files.reserveFile(viewer, input);
    expect(await row("SELECT status FROM app.files WHERE id = $1", [first.fileId])).toEqual({ status: "pending" });
    const again = await files.reserveFile(viewer, input);
    expect(again.fileId).toBe(first.fileId);
    await expect(files.storeFile(viewer, first.fileId, png())).resolves.toMatchObject({ purpose: "journal" });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(1);
  });

  test("a refused write leaves nothing; the same chosen file can be tried again and is stored once", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const input = { purpose: "journal" as const, targetId: trade, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: png().length };
    const first = await files.reserveFile(viewer, input);
    store.failWrite = "refused";
    await expect(files.storeFile(viewer, first.fileId, png())).rejects.toMatchObject({ status: 503 });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
    store.failWrite = null;
    const second = await files.reserveFile(viewer, input);
    expect(second.fileId).not.toBe(first.fileId);
    await expect(files.storeFile(viewer, second.fileId, png())).resolves.toMatchObject({ purpose: "journal" });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1 AND status = 'ready'", [workspace])).toBe(1);
  });

  test("K: a write whose answer was lost but whose bytes landed late is removed, and the row is kept until its deadline", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const r = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    const key = await keyOf(r.fileId);
    store.failWrite = "uncertain";
    await expect(files.storeFile(viewer, r.fileId, png())).rejects.toMatchObject({ operation: "write" });
    store.failWrite = null;
    const failed = await row("SELECT status, failure_reason, write_token_sha256, upload_deadline > now() AS waiting FROM app.files WHERE id = $1", [r.fileId]);
    expect(failed).toEqual({ status: "failed", failure_reason: "write", write_token_sha256: null, waiting: true });
    // The purge removed the object already; a later arrival at the same key would be removed again while the row waits.
    expect(store.objects.has(key)).toBe(false);
    store.objects.set(key, png());
    expect(await files.reconcileFiles(viewer)).toMatchObject({ cleanup: 1 });
    expect(store.objects.has(key)).toBe(false);
    await passDeadline(r.fileId);
    expect(await files.reconcileFiles(viewer)).toMatchObject({ cleaned: 1, cleanup: 0 });
    expect(await count("SELECT count(*) FROM app.files WHERE id = $1", [r.fileId])).toBe(0);
  });

  test("J, T: a validation interrupted by a restart stays unpublished, expires at its deadline, and cleanup is idempotent", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const r = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    const key = await keyOf(r.fileId);
    // The server stops right after the write: nothing after it runs.
    files.validationProbe.at = async (step) => {
      if (step === "written") throw new Error("server stopped");
    };
    await expect(files.storeFile(viewer, r.fileId, png())).rejects.toThrow("server stopped");
    files.validationProbe.at = undefined;
    expect(await row("SELECT status FROM app.files WHERE id = $1", [r.fileId])).toEqual({ status: "validating" });
    expect(store.objects.has(key)).toBe(true);
    // Before the deadline nothing is touched, and nothing is shown or signed.
    expect(await files.reconcileFiles(viewer)).toMatchObject({ expired: 0, validating: 1 });
    expect(await files.fileAddresses(viewer, [r.fileId], false)).toEqual([]);
    expect((await loadWorkspaceRecords(viewer)).journal[trade]?.images ?? []).toEqual([]);
    await passDeadline(r.fileId);
    expect(await files.reconcileFiles(viewer)).toMatchObject({ expired: 1, cleaned: 1, validating: 0, cleanup: 0 });
    expect(store.objects.has(key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(0);
    // Repeated runs (another tab, another restart) change nothing more and fail nowhere.
    for (let i = 0; i < 3; i++) expect(await files.reconcileFiles(viewer)).toEqual({ expired: 0, cleaned: 0, pending: 0, validating: 0, cleanup: 0 });
    await expect(files.storeFile(viewer, r.fileId, png())).rejects.toMatchObject({ code: "missing" });
  });

  test("H: an abandoned or cancelled reservation expires or goes, frees its slot, and can never be completed later", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const old = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    await admin.query("UPDATE app.files SET created_at = now() - interval '2 hours' WHERE id = $1", [old.fileId]);
    // A late request for an expired reservation is refused, before and after the cleanup ran.
    await expect(files.storeFile(viewer, old.fileId, png())).rejects.toMatchObject({ code: "changed", message: "This upload expired. Choose the file again." });
    expect(await files.reconcileFiles(viewer)).toMatchObject({ expired: 1, cleaned: 1, pending: 0 });
    await expect(files.storeFile(viewer, old.fileId, png())).rejects.toMatchObject({ code: "missing" });
    const cancelled = await reserve(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    expect(await files.cancelFile(viewer, cancelled.fileId)).toEqual({ cancelled: true });
    await expect(files.storeFile(viewer, cancelled.fileId, png())).rejects.toMatchObject({ code: "missing" });
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(0);
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
    expect(store.writes.some((w) => w.key.startsWith(workspace))).toBe(false);
  });

  test("a failed object removal keeps the row as deleting and a later purge finishes it", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const { reservation, key } = await upload(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    store.failRemove = true;
    expect(await files.removeFile(viewer, reservation.fileId)).toEqual({ objectRemoved: false });
    expect(await row("SELECT status FROM app.files WHERE id = $1", [reservation.fileId])).toEqual({ status: "deleting" });
    expect(store.objects.has(key)).toBe(true);
    expect(await files.fileAddresses(viewer, [reservation.fileId], false)).toEqual([]);
    expect(await files.reconcileFiles(viewer)).toEqual({ expired: 0, cleaned: 0, pending: 0, validating: 0, cleanup: 1 });
    store.failRemove = false;
    expect(await files.reconcileFiles(viewer)).toEqual({ expired: 0, cleaned: 1, pending: 0, validating: 0, cleanup: 0 });
    expect(store.objects.has(key)).toBe(false);
  });
});

describe("receipts, certificates, strategy images and the profile photo", () => {
  test("R: a receipt never changes the record's money; a refused or failed replacement keeps the original", async () => {
    const { viewer, workspace } = await newUser();
    const entry = await addExpense(workspace);
    const money = () => row(`SELECT amount, currency, entry_date, status, deductibility, deductible_amount, fx_rate_id FROM app.ledger_entries WHERE id = $1`, [entry]);
    const before = await money();
    const first = await upload(viewer, { purpose: "receipt", targetId: entry }, pdf(), "receipt.pdf", "application/pdf");
    expect(first.done).toMatchObject({ purpose: "receipt", recordId: entry, replaced: false });
    await expect(upload(viewer, { purpose: "receipt", targetId: entry }, new TextEncoder().encode("%PDF-1.4 broken"), "r2.pdf", "application/pdf")).rejects.toMatchObject({ code: "invalid" });
    store.failWrite = "refused";
    await expect(upload(viewer, { purpose: "receipt", targetId: entry }, pdf(), "r3.pdf", "application/pdf")).rejects.toMatchObject({ status: 503 });
    store.failWrite = null;
    expect(await row("SELECT receipt_file_id FROM app.ledger_entries WHERE id = $1", [entry])).toEqual({ receipt_file_id: first.reservation.fileId });
    expect(sha(store.objects.get(first.key)!)).toBe(sha(pdf()));
    const second = await upload(viewer, { purpose: "receipt", targetId: entry }, pdf(), "receipt-2.pdf", "application/pdf");
    expect(second.done).toMatchObject({ replaced: true });
    expect(store.objects.has(first.key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.files WHERE id = $1", [first.reservation.fileId])).toBe(0);
    expect(await money()).toEqual(before);
    const listed = (await ledger.listLedger(viewer)).cash.find((r) => r.id === entry);
    expect(listed?.receipt).toMatchObject({ name: "receipt-2.pdf", fileId: second.reservation.fileId, data: "" });
    await files.removeFile(viewer, second.reservation.fileId);
    expect(await money()).toEqual(before);
  });

  test("a certificate is listed only with a validated file, edited, replaced and removed without touching its account", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const accountBefore = await row("SELECT status, stage, environment, size FROM app.accounts WHERE id = $1", [account]);
    const certificate = { title: "Funded certificate", type: "Funded account certificate", accountId: account, issuedOn: "2026-12-10", notes: "Phase 2" };
    const r = await reserve(viewer, { purpose: "certificate", certificate }, pdf(), "funded.pdf", "application/pdf");
    // O: reserved, not yet validated: invisible and unreachable.
    expect(await files.listCertificates(viewer)).toEqual([]);
    const hidden = (await row("SELECT id FROM app.certificates WHERE file_id = $1", [r.fileId])).id as string;
    await expect(files.updateCertificate(viewer, hidden, certificate)).rejects.toMatchObject({ code: "missing" });
    await expect(files.removeCertificate(viewer, hidden)).rejects.toMatchObject({ code: "missing" });
    // Sent again with corrected details: the reservation is reused and the details follow.
    const again = await files.reserveFile(viewer, { purpose: "certificate", targetId: null, clientKey: (await row("SELECT client_key FROM app.files WHERE id = $1", [r.fileId])).client_key, name: "funded.pdf", mime: "application/pdf", size: pdf().length, certificate: { ...certificate, title: "Funded certificate 2" } });
    expect(again).toEqual({ fileId: r.fileId });
    const done = await files.storeFile(viewer, r.fileId, pdf());
    if (done.purpose !== "certificate") throw new Error("expected a certificate");
    expect(done.certificate).toMatchObject({ id: hidden, title: "Funded certificate 2", account, date: "2026-12-10", filename: "funded.pdf" });
    expect(await files.listCertificates(viewer)).toHaveLength(1);
    const edited = await files.updateCertificate(viewer, done.certificate.id, { ...certificate, title: "Funded certificate 50K" });
    expect(edited.title).toBe("Funded certificate 50K");
    const replaced = await upload(viewer, { purpose: "certificate", targetId: done.certificate.id }, png(), "funded.png");
    expect(replaced.done).toMatchObject({ purpose: "certificate", replaced: true, certificate: { id: done.certificate.id, mime: "image/png" } });
    expect(await files.removeCertificate(viewer, done.certificate.id)).toMatchObject({ objectRemoved: true });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
    expect(await row("SELECT status, stage, environment, size FROM app.accounts WHERE id = $1", [account])).toEqual(accountBefore);
  });

  test("a certificate whose file is refused leaves no certificate behind", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const certificate = { title: "Broken", type: "Funded account certificate", accountId: account, issuedOn: "2026-12-10", notes: "" };
    const broken = new TextEncoder().encode("%PDF-1.4 broken");
    await expect(upload(viewer, { purpose: "certificate", certificate }, broken, "b.pdf", "application/pdf")).rejects.toMatchObject({ code: "invalid" });
    expect(await count("SELECT count(*) FROM app.certificates WHERE workspace_id = $1", [workspace])).toBe(0);
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
  });

  test("certificate details are checked before anything is reserved", async () => {
    const { viewer, workspace } = await newUser();
    const other = await newUser();
    const foreign = await addAccount(other.viewer);
    const certificate = { title: "X", type: "Funded account certificate", accountId: foreign, issuedOn: "2026-12-10", notes: "" };
    await expect(files.reserveFile(viewer, { purpose: "certificate", targetId: null, clientKey: randomUUID(), name: "c.pdf", mime: "application/pdf", size: 10, certificate })).rejects.toMatchObject({ code: "invalid" });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
  });

  test("strategy images stay through archive and restore, four at most, and never change attribution", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const id = randomUUID();
    await trading.saveStrategy(viewer, id, { name: "Breakout", description: "", instruments: "", timeframe: "", rr: "", target: "Custom", maxTrades: "", risk: "", breakEven: "", entry: "", exit: "", session: "" }, [account]);
    const trade = await addTrade(workspace, account);
    await admin.query("UPDATE app.trades SET strategy_id = $1 WHERE id = $2", [id, trade]);
    for (let i = 0; i < 4; i++) await upload(viewer, { purpose: "strategy", targetId: id }, png(i), `s${i}.png`);
    await expect(files.reserveFile(viewer, { purpose: "strategy", targetId: id, clientKey: randomUUID(), name: "s5.png", mime: "image/png", size: 100 })).rejects.toMatchObject({ code: "invalid" });
    const archived = await trading.setStrategyArchived(viewer, id, true);
    expect(archived.strategy.images).toHaveLength(4);
    // An archived strategy keeps its evidence but takes no new image.
    await expect(files.reserveFile(viewer, { purpose: "strategy", targetId: id, clientKey: randomUUID(), name: "s.png", mime: "image/png", size: 100 })).rejects.toMatchObject({ code: "missing" });
    const restored = await trading.setStrategyArchived(viewer, id, false);
    expect(restored.strategy.images.map((i) => i.name)).toEqual(["s0.png", "s1.png", "s2.png", "s3.png"]);
    expect(await row("SELECT strategy_id FROM app.trades WHERE id = $1", [trade])).toEqual({ strategy_id: id });
  });

  test("a profile photo is set, replaced and removed; name and identity stay", async () => {
    const { viewer } = await newUser();
    await admin.query("UPDATE app.user_profiles SET name = 'Synthetic Owner' WHERE id = $1", [viewer.sub]);
    const first = await upload(viewer, { purpose: "profile" }, png(), "me.png");
    expect(first.done).toMatchObject({ purpose: "profile", replaced: false });
    const second = await upload(viewer, { purpose: "profile" }, png(2), "me2.png");
    expect(second.done).toMatchObject({ purpose: "profile", replaced: true });
    expect(store.objects.has(first.key)).toBe(false);
    expect(await row("SELECT photo_file_id, name FROM app.user_profiles WHERE id = $1", [viewer.sub])).toEqual({ photo_file_id: second.reservation.fileId, name: "Synthetic Owner" });
    await files.removeFile(viewer, second.reservation.fileId);
    expect(await row("SELECT photo_file_id, name FROM app.user_profiles WHERE id = $1", [viewer.sub])).toEqual({ photo_file_id: null, name: "Synthetic Owner" });
  });
});

describe("parent deletion", () => {
  test("permanently deleting an account removes its screenshots, certificates and own receipts, and nothing else", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const keep = await addAccount(viewer);
    const trade = await addTrade(workspace, account);
    const kept = await addTrade(workspace, keep);
    const shot = await upload(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    const other = await upload(viewer, { purpose: "journal", targetId: kept, category: "Entry" });
    const general = await addExpense(workspace);
    await admin.query("UPDATE app.ledger_entries SET account_id = $1 WHERE id = $2", [account, general]);
    const generalReceipt = await upload(viewer, { purpose: "receipt", targetId: general }, pdf(), "g.pdf", "application/pdf");
    const cert = await upload(viewer, { purpose: "certificate", certificate: { title: "C", type: "Payout certificate", accountId: account, issuedOn: "2026-12-01", notes: "" } }, pdf(), "c.pdf", "application/pdf");
    const preview = await accounts.accountDeletionPreview(viewer, account);
    await accounts.deleteAccount(viewer, account, preview.phrase, preview.counts);
    // The action purges after the commit.
    await files.purgeDeleting(viewer);
    expect(store.objects.has(shot.key)).toBe(false);
    expect(store.objects.has(cert.key)).toBe(false);
    expect(store.objects.has(other.key)).toBe(true);
    expect(store.objects.has(generalReceipt.key)).toBe(true);
    expect(await row("SELECT account_id, receipt_file_id FROM app.ledger_entries WHERE id = $1", [general])).toEqual({ account_id: null, receipt_file_id: generalReceipt.reservation.fileId });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1 AND status = 'ready'", [workspace])).toBe(2);
  });

  test("deleting a financial record with the exact text removes its receipt", async () => {
    const { viewer, workspace } = await newUser();
    const entry = await addExpense(workspace);
    const r = await upload(viewer, { purpose: "receipt", targetId: entry }, pdf(), "r.pdf", "application/pdf");
    const { recordPhrase } = await import("@/lib/finance/records");
    const record = (await ledger.listLedger(viewer)).cash.find((c) => c.id === entry)!;
    await ledger.deleteLedgerEntry(viewer, entry, recordPhrase(record));
    await files.purgeDeleting(viewer);
    expect(store.objects.has(r.key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
  });
});

describe("workspace isolation and Storage authorization", () => {
  test("M: another workspace's files cannot be attached to, stored, cancelled, removed, replaced or signed", async () => {
    const a = await newUser();
    const b = await newUser();
    const tradeB = await addTrade(b.workspace, await addAccount(b.viewer));
    const fileB = await upload(b.viewer, { purpose: "journal", targetId: tradeB, category: "Entry" });
    const pendingB = await reserve(b.viewer, { purpose: "profile" });
    const entryB = await addExpense(b.workspace);
    const reserveA = (purpose: "journal" | "receipt", targetId: string) =>
      files.reserveFile(a.viewer, { purpose, targetId, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: 100 });
    await expect(reserveA("journal", tradeB)).rejects.toMatchObject({ code: "missing" });
    await expect(reserveA("receipt", entryB)).rejects.toMatchObject({ code: "missing" });
    await expect(files.storeFile(a.viewer, fileB.reservation.fileId, png(5))).rejects.toMatchObject({ code: "missing" });
    await expect(files.storeFile(a.viewer, pendingB.fileId, png(5))).rejects.toMatchObject({ code: "missing" });
    expect(await files.cancelFile(a.viewer, pendingB.fileId)).toEqual({ cancelled: false, status: "gone" });
    await expect(files.removeFile(a.viewer, fileB.reservation.fileId)).rejects.toMatchObject({ code: "missing" });
    expect(await files.fileAddresses(a.viewer, [fileB.reservation.fileId], false)).toEqual([]);
    expect(await files.fileAddresses(a.viewer, [fileB.reservation.fileId], true)).toEqual([]);
    expect(await row("SELECT status FROM app.files WHERE id = $1", [fileB.reservation.fileId])).toEqual({ status: "ready" });
    expect(await row("SELECT status FROM app.files WHERE id = $1", [pendingB.fileId])).toEqual({ status: "pending" });
    expect(sha(store.objects.get(fileB.key)!)).toBe(sha(png()));
    // The owner gets a 5-minute address, never stored.
    const [own] = await files.fileAddresses(b.viewer, [fileB.reservation.fileId], false);
    expect(Date.parse(own.expiresAt) - Date.now()).toBeLessThanOrEqual(300_000);
    expect(await count("SELECT count(*) FROM app.files WHERE object_key LIKE '%token%' OR original_name LIKE '%token%'")).toBe(0);
  });

  test("object_access: owner only; writes only while validating, with the token, the plain upload and no upsert; reads and deletes by state", async () => {
    const a = await newUser();
    const b = await newUser();
    const trade = await addTrade(a.workspace, await addAccount(a.viewer));
    const r = await reserve(a.viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    const key = await keyOf(r.fileId);
    const token = "t".repeat(43);
    const other = "u".repeat(43);
    const access = async (user: string | null, op: string, ctx: { operation?: string; token?: string; upsert?: string; name?: string } = {}) => {
      await admin.query("BEGIN");
      try {
        if (user) await admin.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
        await admin.query("SELECT set_config('storage.operation', $1, true)", [ctx.operation ?? ""]);
        const headers: Record<string, string> = {};
        if (ctx.token) headers["x-tradeaxis-write-token"] = ctx.token;
        if (ctx.upsert) headers["x-upsert"] = ctx.upsert;
        await admin.query("SELECT set_config('request.headers', $1, true)", [JSON.stringify(headers)]);
        return (await admin.query("SELECT app_storage.object_access('workspace-files', $1, $2) AS ok", [ctx.name ?? key, op])).rows[0].ok as boolean;
      } finally {
        await admin.query("ROLLBACK");
      }
    };
    const upload_ = { operation: "storage.object.upload", token };
    const OPS = ["storage.object.upload", "storage.object.sign_upload_url", "storage.object.upload_signed", "storage.tus.upload.create", "storage.s3.upload", "storage.object.copy", "storage.object.upload_update"];

    // pending: nothing at all, whatever the operation, even with a token.
    for (const operation of OPS) expect(await access(a.viewer.sub, "insert", { operation, token })).toBe(false);
    expect(await access(a.viewer.sub, "select", { operation: "storage.object.get_authenticated" })).toBe(false);
    expect(await access(a.viewer.sub, "delete", { operation: "storage.object.delete_many" })).toBe(false);

    // validating, as the server sets it: only the plain upload with this token, before the deadline, without upsert.
    await admin.query("UPDATE app.files SET status = 'validating', write_token_sha256 = encode(sha256(convert_to($2, 'UTF8')), 'hex'), upload_deadline = now() + interval '5 minutes' WHERE id = $1", [r.fileId, token]);
    expect(await access(a.viewer.sub, "insert", upload_)).toBe(true);
    expect(await access(a.viewer.sub, "select", upload_)).toBe(true);
    expect(await access(a.viewer.sub, "select", { operation: "storage.object.get_authenticated", token })).toBe(true);
    expect(await access(a.viewer.sub, "insert", { operation: "storage.object.upload" })).toBe(false);
    expect(await access(a.viewer.sub, "insert", { ...upload_, token: other })).toBe(false);
    expect(await access(a.viewer.sub, "insert", { ...upload_, upsert: "true" })).toBe(false);
    expect(await access(a.viewer.sub, "insert", { ...upload_, upsert: "TRUE" })).toBe(false);
    for (const operation of OPS.slice(1)) expect(await access(a.viewer.sub, "insert", { operation, token })).toBe(false);
    expect(await access(a.viewer.sub, "select", { operation: "storage.object.get_authenticated" })).toBe(false);
    expect(await access(a.viewer.sub, "select", { operation: "storage.object.sign", token })).toBe(false);
    expect(await access(a.viewer.sub, "select", { operation: "storage.object.list", token })).toBe(false);
    expect(await access(a.viewer.sub, "delete", { operation: "storage.object.delete_many", token })).toBe(false);
    expect(await access(b.viewer.sub, "insert", upload_)).toBe(false);
    expect(await access(null, "insert", upload_)).toBe(false);
    expect(await access(a.viewer.sub, "update", upload_)).toBe(false);
    // Guessed or manipulated paths match no row.
    expect(await access(a.viewer.sub, "insert", { ...upload_, name: `${a.workspace}/journal/${randomUUID()}` })).toBe(false);
    expect(await access(a.viewer.sub, "insert", { ...upload_, name: `${a.workspace}/journal/../profile/${key.split("/")[2]}` })).toBe(false);
    expect(await access(b.viewer.sub, "insert", { ...upload_, name: key.replace(a.workspace, b.workspace) })).toBe(false);
    // Past the deadline the token is worthless.
    await passDeadline(r.fileId);
    expect(await access(a.viewer.sub, "insert", upload_)).toBe(false);

    // ready: reads and signed addresses for the owner only; never a write or a delete.
    await admin.query("UPDATE app.files SET status = 'ready', sha256 = $2, validated_at = now(), write_token_sha256 = NULL WHERE id = $1", [r.fileId, "c".repeat(64)]);
    for (const operation of ["storage.object.get_authenticated", "storage.object.sign", "storage.object.sign_many", "object.head_authenticated_info"]) {
      expect(await access(a.viewer.sub, "select", { operation })).toBe(true);
      expect(await access(b.viewer.sub, "select", { operation })).toBe(false);
    }
    expect(await access(null, "select", { operation: "storage.object.get_authenticated" })).toBe(false);
    for (const operation of OPS) expect(await access(a.viewer.sub, "insert", { operation, token })).toBe(false);
    expect(await access(a.viewer.sub, "delete", { operation: "storage.object.delete_many" })).toBe(false);

    // deleting (and rejected, failed, expired): removable by the owner; existence checks only, never content or a signed address.
    await admin.query("UPDATE app.files SET status = 'deleting' WHERE id = $1", [r.fileId]);
    expect(await access(a.viewer.sub, "delete", { operation: "storage.object.delete_many" })).toBe(true);
    expect(await access(a.viewer.sub, "select", { operation: "storage.object.delete_many" })).toBe(true);
    expect(await access(a.viewer.sub, "select", { operation: "object.head_authenticated_info" })).toBe(true);
    expect(await access(a.viewer.sub, "select", { operation: "storage.object.get_authenticated" })).toBe(false);
    expect(await access(a.viewer.sub, "select", { operation: "storage.object.sign" })).toBe(false);
    expect(await access(b.viewer.sub, "delete", { operation: "storage.object.delete_many" })).toBe(false);
    expect(await access(a.viewer.sub, "delete", { operation: "storage.object.move" })).toBe(false);
  });

  test("a link names a file of the matching purpose in the same workspace", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const profile = await upload(viewer, { purpose: "profile" });
    const entry = await addExpense(workspace);
    await expect(admin.query("UPDATE app.ledger_entries SET receipt_file_id = $1 WHERE id = $2", [profile.reservation.fileId, entry])).rejects.toMatchObject({ code: "23514" });
    await expect(admin.query("INSERT INTO app.journal_images (workspace_id, trade_id, file_id, position, category, source) VALUES ($1, $2, $3, 7, 'Entry', 'upload')", [workspace, trade, profile.reservation.fileId])).rejects.toMatchObject({ code: "23514" });
  });
});

describe("future automatic capture contract", () => {
  test("a capture keeps its provenance, unknown values stay null, and an upload cannot carry capture fields", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const trade = await addTrade(workspace, account);
    const id = randomUUID();
    const base = { id, workspace_id: workspace, object_key: `${workspace}/journal/${randomUUID()}`, purpose: "journal", original_name: "entry.png", mime: "image/png", byte_size: 100 };
    const insert = (extra: Record<string, unknown>) => {
      const row = { ...base, ...extra };
      const keys = Object.keys(row);
      return admin.query(`INSERT INTO app.files (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
    };
    // An upload with capture data, a capture without its account or time, and a capture of another workspace's account are refused.
    await expect(insert({ uploaded_by: viewer.sub, captured_at: "2026-12-01T00:00:00Z" })).rejects.toMatchObject({ code: "23514" });
    await expect(insert({ source: "mt5_capture", capture_side: "entry" })).rejects.toMatchObject({ code: "23514" });
    const foreign = await addAccount((await newUser()).viewer);
    await expect(insert({ source: "mt5_capture", capture_side: "entry", captured_at: "2026-12-01T00:00:00Z", capture_account_id: foreign })).rejects.toMatchObject({ code: "23503" });
    await expect(insert({ source: "mt5_capture", capture_side: "entry", captured_at: "2026-12-01T00:00:00Z", capture_account_id: account, client_key: "mt5:acct:deal-1:entry" })).resolves.toBeTruthy();
    expect(await row("SELECT status, capture_symbol, capture_timeframe, capture_deal_ticket, uploaded_by FROM app.files WHERE id = $1", [id])).toEqual({
      status: "pending", capture_symbol: null, capture_timeframe: null, capture_deal_ticket: null, uploaded_by: null,
    });
    // The same capture submitted twice is one file (idempotency key per workspace).
    const again = randomUUID();
    await expect(insert({ id: again, object_key: `${workspace}/journal/${randomUUID()}`, source: "mt5_capture", capture_side: "entry", captured_at: "2026-12-01T00:00:00Z", capture_account_id: account, client_key: "mt5:acct:deal-1:entry" })).rejects.toMatchObject({ code: "23505" });
    // A capture shares the eight-image slots of its trade.
    await admin.query("INSERT INTO app.journal_images (workspace_id, trade_id, file_id, position, category, source) VALUES ($1, $2, $3, 0, 'Entry', 'mt5_capture')", [workspace, trade, id]);
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(1);
  });
});
