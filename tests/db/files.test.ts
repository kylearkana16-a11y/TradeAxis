import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, test, vi } from "vitest";

/*
 * Private file lifecycle on a disposable database, through the real data functions under the restricted role. Storage itself is replaced
 * by an in-memory object store here (`@/server/storage`), so these tests cover the database side: limits, races, idempotency, rejection
 * cleanup, replacement, tracked deletion, workspace isolation and untouched records. The storage.objects policies run against a real
 * Supabase stack in CI (tests/auth/workspace-zzz-files.spec.ts); `app_storage.object_access` is tested here directly.
 */

const store = vi.hoisted(() => ({ objects: new Map<string, Uint8Array>(), failRemove: false, failSign: false, signed: [] as string[] }));
vi.mock("@/server/storage", () => {
  class StorageFault extends Error {
    constructor(
      readonly operation: string,
      readonly status: number | null,
    ) {
      super(`storage ${operation} failed`);
    }
  }
  return {
    BUCKET: "workspace-files",
    StorageFault,
    signUpload: async (key: string) => {
      if (store.failSign) throw new StorageFault("sign upload", 503);
      store.signed.push(key);
      return { url: `https://storage.test/upload/${key}?token=t` };
    },
    readObject: async (key: string) => store.objects.get(key) ?? null,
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
  store.failSign = false;
});

type Viewer = { sub: string };
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
/** A synthetic PNG header with valid dimensions; the content checks need nothing more. */
const png = (seed = 0) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), 73, 72, 68, 82, ...u32(640), ...u32(480), 8, 6, 0, 0, 0, seed & 255, ...new Array(64).fill(7)]);
const pdf = () => new TextEncoder().encode("%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");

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

/** Reserve, put the bytes where the upload address points, complete. */
async function upload(viewer: Viewer, input: Partial<import("@/server/dal/files").ReserveInput> & { purpose: import("@/lib/attachments").FilePurpose }, data = png(), name = "chart.png", mime = "image/png") {
  const reservation = await files.reserveFile(viewer, { targetId: null, clientKey: randomUUID(), name, mime, size: data.length, ...input });
  const key = (await admin.query("SELECT object_key FROM app.files WHERE id = $1", [reservation.fileId])).rows[0].object_key as string;
  store.objects.set(key, data);
  return { reservation, key, done: await files.completeFile(viewer, reservation.fileId, input.certificate) };
}

const row = async (sql: string, params: unknown[] = []) => (await admin.query(sql, params)).rows[0];
const count = async (sql: string, params: unknown[] = []) => Number((await admin.query(sql, params)).rows[0].count);

describe("trade screenshots", () => {
  test("a stored screenshot is ready, validated, hashed and listed with its trade", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const { done, key, reservation } = await upload(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    expect(done).toMatchObject({ purpose: "journal", tradeId: trade, image: { name: "chart.png", category: "Entry", source: "Manual upload" } });
    expect(key).toBe(`${workspace}/journal/${reservation.fileId}`);
    const file = await row("SELECT status, sha256, width, height, validated_at, uploaded_by, source FROM app.files WHERE id = $1", [reservation.fileId]);
    expect(file).toMatchObject({ status: "ready", width: 640, height: 480, uploaded_by: viewer.sub, source: "upload" });
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(file.validated_at).not.toBeNull();
    const records = await loadWorkspaceRecords(viewer);
    expect(records.journal[trade].images.map((i) => i.fileId)).toEqual([reservation.fileId]);
    expect(await count("SELECT count(*) FROM app.audit_events WHERE entity_id = $1 AND action = 'file.uploaded'", [reservation.fileId])).toBe(1);
  });

  test("eight per trade, also when uploads race; the ninth is refused and nothing is left behind", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const reserve = () => files.reserveFile(viewer, { purpose: "journal", targetId: trade, category: "Trade chart", clientKey: randomUUID(), name: "c.png", mime: "image/png", size: 100 });
    const results = await Promise.allSettled(Array.from({ length: 12 }, reserve));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(8);
    expect(results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason.code)).toEqual(new Array(4).fill("invalid"));
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(8);
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(8);
    await expect(reserve()).rejects.toMatchObject({ code: "invalid", message: "This trade already has 8 screenshots. Remove one to add another." });
  });

  test("the same submission sent twice reserves and stores one file", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const input = { purpose: "journal" as const, targetId: trade, category: "Exit", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: png().length };
    const [a, b] = await Promise.all([files.reserveFile(viewer, input), files.reserveFile(viewer, input)]);
    expect(a.fileId).toBe(b.fileId);
    store.objects.set(`${workspace}/journal/${a.fileId}`, png());
    const [c1, c2] = await Promise.all([files.completeFile(viewer, a.fileId), files.completeFile(viewer, a.fileId)]);
    expect(c1).toEqual(c2);
    expect(await files.reserveFile(viewer, input)).toEqual({ fileId: a.fileId, done: true });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(1);
  });

  test("content that is not what it claims is refused, and its object and row are removed", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const attempt = upload(viewer, { purpose: "journal", targetId: trade, category: "Entry" }, html);
    await expect(attempt).rejects.toMatchObject({ code: "invalid" });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(0);
    expect([...store.objects.keys()].some((k) => k.startsWith(workspace))).toBe(false);
    expect(await count("SELECT count(*) FROM app.audit_events WHERE workspace_id = $1 AND action = 'file.rejected'", [workspace])).toBe(1);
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

  test("an upload that never reached storage keeps its reservation for a retry, then completes", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const input = { purpose: "journal" as const, targetId: trade, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: png().length };
    const first = await files.reserveFile(viewer, input);
    await expect(files.completeFile(viewer, first.fileId)).rejects.toMatchObject({ code: "missing" });
    expect(await row("SELECT status FROM app.files WHERE id = $1", [first.fileId])).toEqual({ status: "pending" });
    const again = await files.reserveFile(viewer, input);
    expect(again.fileId).toBe(first.fileId);
    store.objects.set(`${workspace}/journal/${first.fileId}`, png());
    await expect(files.completeFile(viewer, first.fileId)).resolves.toMatchObject({ purpose: "journal" });
  });

  test("a trade removed during the upload refuses the link and the stored object is cleaned up", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const r = await files.reserveFile(viewer, { purpose: "journal", targetId: trade, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: png().length });
    const key = `${workspace}/journal/${r.fileId}`;
    store.objects.set(key, png());
    await admin.query("UPDATE app.trades SET voided_at = now() WHERE id = $1", [trade]);
    await expect(files.completeFile(viewer, r.fileId)).rejects.toMatchObject({ code: "missing" });
    expect(store.objects.has(key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.files WHERE id = $1", [r.fileId])).toBe(0);
  });

  test("a failed upload address leaves no reservation", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    store.failSign = true;
    await expect(files.reserveFile(viewer, { purpose: "journal", targetId: trade, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: 100 })).rejects.toMatchObject({ status: 503 });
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
    const removed = await files.removeFile(viewer, a.reservation.fileId);
    expect(removed).toEqual({ objectRemoved: true });
    expect(store.objects.has(a.key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.files WHERE id = $1", [a.reservation.fileId])).toBe(0);
    expect(await row("SELECT recorded_net, strategy_id, initial_risk, external_key FROM app.trades WHERE id = $1", [trade])).toEqual(before);
    expect(await row("SELECT notes, lesson, improvements FROM app.journal_entries WHERE trade_id = $1", [trade])).toEqual({ notes: "n", lesson: "l", improvements: "i" });
    expect((await loadWorkspaceRecords(viewer)).journal[trade].images.map((i) => i.fileId)).toEqual([b.reservation.fileId]);
  });
});

describe("deletion is tracked until storage confirms it", () => {
  test("a failed object removal keeps the row as deleting and a later purge finishes it", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const { reservation, key } = await upload(viewer, { purpose: "journal", targetId: trade, category: "Entry" });
    store.failRemove = true;
    expect(await files.removeFile(viewer, reservation.fileId)).toEqual({ objectRemoved: false });
    expect(await row("SELECT status FROM app.files WHERE id = $1", [reservation.fileId])).toEqual({ status: "deleting" });
    expect(store.objects.has(key)).toBe(true);
    expect(await files.reconcileFiles(viewer)).toEqual({ cleaned: 0, pending: 0, deleting: 1 });
    store.failRemove = false;
    expect(await files.reconcileFiles(viewer)).toEqual({ cleaned: 1, pending: 0, deleting: 0 });
    expect(store.objects.has(key)).toBe(false);
  });

  test("abandoned reservations expire, free their slot and are purged with any object", async () => {
    const { viewer, workspace } = await newUser();
    const trade = await addTrade(workspace, await addAccount(viewer));
    const r = await files.reserveFile(viewer, { purpose: "journal", targetId: trade, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: 100 });
    const key = `${workspace}/journal/${r.fileId}`;
    store.objects.set(key, png());
    await admin.query("UPDATE app.files SET created_at = now() - interval '4 hours' WHERE id = $1", [r.fileId]);
    expect(await files.reconcileFiles(viewer)).toMatchObject({ cleaned: 1, pending: 0, deleting: 0 });
    expect(store.objects.has(key)).toBe(false);
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(0);
  });
});

describe("receipts, certificates, strategy images and the profile photo", () => {
  test("a receipt never changes the record's money, and replacing it retires the old file only after the new one is valid", async () => {
    const { viewer, workspace } = await newUser();
    const entry = await addExpense(workspace);
    const money = () => row(`SELECT amount, currency, entry_date, status, deductibility, deductible_amount, fx_rate_id FROM app.ledger_entries WHERE id = $1`, [entry]);
    const before = await money();
    const first = await upload(viewer, { purpose: "receipt", targetId: entry }, pdf(), "receipt.pdf", "application/pdf");
    expect(first.done).toMatchObject({ purpose: "receipt", recordId: entry, replaced: false });
    // A broken replacement is refused; the original stays linked.
    await expect(upload(viewer, { purpose: "receipt", targetId: entry }, new TextEncoder().encode("%PDF-1.4 broken"), "r2.pdf", "application/pdf")).rejects.toMatchObject({ code: "invalid" });
    expect(await row("SELECT receipt_file_id FROM app.ledger_entries WHERE id = $1", [entry])).toEqual({ receipt_file_id: first.reservation.fileId });
    expect(store.objects.has(first.key)).toBe(true);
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

  test("a certificate is created only with a validated file, edited, replaced and removed without touching its account", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const accountBefore = await row("SELECT status, stage, environment, size FROM app.accounts WHERE id = $1", [account]);
    const certificate = { title: "Funded certificate", type: "Funded account certificate", accountId: account, issuedOn: "2026-12-10", notes: "Phase 2" };
    const { done } = await upload(viewer, { purpose: "certificate", certificate }, pdf(), "funded.pdf", "application/pdf");
    if (done.purpose !== "certificate") throw new Error("expected a certificate");
    expect(done.certificate).toMatchObject({ title: "Funded certificate", account, date: "2026-12-10", filename: "funded.pdf" });
    const edited = await files.updateCertificate(viewer, done.certificate.id, { ...certificate, title: "Funded certificate 50K" });
    expect(edited.title).toBe("Funded certificate 50K");
    const replaced = await upload(viewer, { purpose: "certificate", targetId: done.certificate.id }, png(), "funded.png");
    expect(replaced.done).toMatchObject({ purpose: "certificate", replaced: true, certificate: { id: done.certificate.id, mime: "image/png" } });
    expect(await files.removeCertificate(viewer, done.certificate.id)).toMatchObject({ objectRemoved: true });
    expect(await count("SELECT count(*) FROM app.files WHERE workspace_id = $1", [workspace])).toBe(0);
    expect(await row("SELECT status, stage, environment, size FROM app.accounts WHERE id = $1", [account])).toEqual(accountBefore);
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

describe("workspace isolation", () => {
  test("another workspace's files cannot be attached to, completed, removed, replaced or signed", async () => {
    const a = await newUser();
    const b = await newUser();
    const tradeB = await addTrade(b.workspace, await addAccount(b.viewer));
    const fileB = await upload(b.viewer, { purpose: "journal", targetId: tradeB, category: "Entry" });
    const entryB = await addExpense(b.workspace);
    const reserve = (purpose: "journal" | "receipt", targetId: string) =>
      files.reserveFile(a.viewer, { purpose, targetId, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: 100 });
    await expect(reserve("journal", tradeB)).rejects.toMatchObject({ code: "missing" });
    await expect(reserve("receipt", entryB)).rejects.toMatchObject({ code: "missing" });
    await expect(files.completeFile(a.viewer, fileB.reservation.fileId)).rejects.toMatchObject({ code: "missing" });
    await expect(files.removeFile(a.viewer, fileB.reservation.fileId)).rejects.toMatchObject({ code: "missing" });
    expect(await files.fileAddresses(a.viewer, [fileB.reservation.fileId], false)).toEqual([]);
    expect(await files.fileAddresses(a.viewer, [fileB.reservation.fileId], true)).toEqual([]);
    expect(await row("SELECT status FROM app.files WHERE id = $1", [fileB.reservation.fileId])).toEqual({ status: "ready" });
    expect(store.objects.has(fileB.key)).toBe(true);
    // The owner gets a 5-minute address, never stored.
    const [own] = await files.fileAddresses(b.viewer, [fileB.reservation.fileId], false);
    expect(Date.parse(own.expiresAt) - Date.now()).toBeLessThanOrEqual(300_000);
    expect(await count("SELECT count(*) FROM app.files WHERE object_key LIKE '%token%' OR original_name LIKE '%token%'")).toBe(0);
  });

  test("storage access follows the file row: owner only, pending for insert, never a ready file for delete", async () => {
    const a = await newUser();
    const b = await newUser();
    const trade = await addTrade(a.workspace, await addAccount(a.viewer));
    const r = await files.reserveFile(a.viewer, { purpose: "journal", targetId: trade, category: "Entry", clientKey: randomUUID(), name: "x.png", mime: "image/png", size: png().length });
    const key = `${a.workspace}/journal/${r.fileId}`;
    const access = async (user: string | null, op: string, name = key) => {
      await admin.query("BEGIN");
      try {
        if (user) await admin.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
        return (await admin.query("SELECT app_storage.object_access('workspace-files', $1, $2) AS ok", [name, op])).rows[0].ok as boolean;
      } finally {
        await admin.query("ROLLBACK");
      }
    };
    expect(await access(a.viewer.sub, "insert")).toBe(true);
    expect(await access(b.viewer.sub, "insert")).toBe(false);
    expect(await access(null, "select")).toBe(false);
    expect(await access(a.viewer.sub, "update")).toBe(false);
    // Guessed or manipulated paths match no row.
    expect(await access(a.viewer.sub, "select", `${a.workspace}/journal/${randomUUID()}`)).toBe(false);
    expect(await access(a.viewer.sub, "select", `${a.workspace}/journal/../profile/${r.fileId}`)).toBe(false);
    expect(await access(b.viewer.sub, "select", key.replace(a.workspace, b.workspace))).toBe(false);
    store.objects.set(key, png());
    await files.completeFile(a.viewer, r.fileId);
    expect(await access(a.viewer.sub, "insert")).toBe(false);
    expect(await access(a.viewer.sub, "delete")).toBe(false);
    expect(await access(a.viewer.sub, "select")).toBe(true);
    expect(await access(b.viewer.sub, "select")).toBe(false);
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
    const base = { id, workspace_id: workspace, object_key: `${workspace}/journal/${id}`, purpose: "journal", original_name: "entry.png", mime: "image/png", byte_size: 100 };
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
    expect(await row("SELECT capture_symbol, capture_timeframe, capture_deal_ticket, uploaded_by FROM app.files WHERE id = $1", [id])).toEqual({
      capture_symbol: null, capture_timeframe: null, capture_deal_ticket: null, uploaded_by: null,
    });
    // The same capture submitted twice is one file (idempotency key per workspace).
    const again = randomUUID();
    await expect(insert({ id: again, object_key: `${workspace}/journal/${again}`, source: "mt5_capture", capture_side: "entry", captured_at: "2026-12-01T00:00:00Z", capture_account_id: account, client_key: "mt5:acct:deal-1:entry" })).rejects.toMatchObject({ code: "23505" });
    // A capture shares the eight-image slots of its trade.
    await admin.query("INSERT INTO app.journal_images (workspace_id, trade_id, file_id, position, category, source) VALUES ($1, $2, $3, 0, 'Entry', 'mt5_capture')", [workspace, trade, id]);
    expect(await count("SELECT count(*) FROM app.journal_images WHERE trade_id = $1", [trade])).toBe(1);
  });
});
