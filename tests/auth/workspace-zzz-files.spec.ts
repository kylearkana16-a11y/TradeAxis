import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { makePng } from "./png";
import { open } from "../e2e/hydrated";

/**
 * P2H acceptance: private files in the signed-in personal build, against the disposable local stack only (real Auth, Storage and
 * database; never the official project). Synthetic files and records only. Runs last ("zzz"), on the workspace the earlier specs left.
 * Letters refer to the P2H acceptance list. Timings and screenshots go to artifacts/acceptance/p2h (CI artifact).
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const BUCKET = "workspace-files";
const FIRM = "Files Capital";
const ACCOUNT = "Files Funded";
const STRATEGY = "Files Playbook";
const OUT = "artifacts/acceptance/p2h";

test.describe.configure({ mode: "serial", timeout: 300_000 });

let page: Page;
const ids: Record<string, string> = {};
const timings: Record<string, number[]> = {};
const time = async <T>(name: string, work: () => Promise<T>) => {
  const start = Date.now();
  const result = await work();
  (timings[name] ??= []).push(Date.now() - start);
  return result;
};

async function sql<T extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("File acceptance needs the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    return (await db.query(text, values)).rows as T[];
  } finally {
    await db.end();
  }
}

const sha = (data: Buffer | Uint8Array) => createHash("sha256").update(data).digest("hex");
const png = (seed: number, width = 320, height = 200) => makePng(seed, width, height);
/** Random pixels stored uncompressed: about 3.6 MB, over the 3 MB limit. */
const bigPng = () => makePng(0, 1100, 1100, true);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const file = (name: string, buffer: Buffer, mimeType = "image/png") => ({ name, mimeType, buffer });

const signIn = async () => {
  await open(page, "/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
};
const signOut = async () => {
  await page.getByRole("button", { name: "Trader account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
};

const workspaceOf = async () => (await sql<{ id: string }>("SELECT id FROM app.workspaces WHERE NOT is_test ORDER BY created_at LIMIT 1"))[0].id;
const readyFiles = async (purpose: string) =>
  Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.files WHERE purpose = $1 AND status = 'ready'", [purpose]))[0].n);
const objects = async (purpose?: string) =>
  Number((await sql<{ n: string }>(`SELECT count(*) AS n FROM storage.objects WHERE bucket_id = $1 ${purpose ? "AND split_part(name, '/', 2) = $2" : ""}`, purpose ? [BUCKET, purpose] : [BUCKET]))[0].n);
const objectOf = async (fileId: string) =>
  (await sql("SELECT 1 FROM storage.objects o JOIN app.files f ON f.object_key = o.name WHERE f.id = $1", [fileId])).length === 1;
const accepting = (dialog: import("@playwright/test").Dialog) => dialog.accept();

/** Every image of the locator has loaded real pixels. */
async function imagesLoaded(selector: string, count: number) {
  await expect(page.locator(selector)).toHaveCount(count);
  await expect.poll(async () => page.locator(selector).evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0).length), { timeout: 20_000, intervals: [200, 500, 1000] }).toBe(count);
}
const ready = (name: string) => page.locator(`.upload-item[data-phase="ready"]`).filter({ hasText: name });
const failed = () => page.locator(`.upload-item[data-phase="failed"]`);

/** The app is dark unless a light theme was saved (layout.tsx sets <html data-theme> before first paint). */
async function theme(mode: "light" | "dark") {
  await page.evaluate((m) => {
    if (m === "light") localStorage.setItem("tradeaxis.theme", "light");
    else localStorage.removeItem("tradeaxis.theme");
    document.documentElement.dataset.theme = m;
  }, mode);
}

async function shot(name: string) {
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await signIn();
  const workspace = await workspaceOf();
  ids.workspace = workspace;
  const [firm] = await sql<{ id: string }>("INSERT INTO app.prop_firms (workspace_id, name, name_key) VALUES ($1, $2, lower($2)) RETURNING id", [workspace, FIRM]);
  const [account] = await sql<{ id: string }>(
    `INSERT INTO app.accounts (workspace_id, prop_firm_id, provider_name, label, type, status, size, login, server, server_key)
     VALUES ($1, $2, $3, $4, 'Prop Funded', 'Active', 50000, '7700123', 'Files-Server', 'files-server') RETURNING id`,
    [workspace, firm.id, FIRM, ACCOUNT],
  );
  ids.firm = firm.id;
  ids.account = account.id;
  const trade = async (net: string) =>
    (await sql<{ id: string }>(
      `INSERT INTO app.trades (workspace_id, account_id, trading_day, closed_at, source_timezone, symbol, direction, recorded_net, initial_risk)
       VALUES ($1, $2, ((now() - interval '2 hours') AT TIME ZONE 'Asia/Manila')::date, now() - interval '2 hours', 'Asia/Manila', 'XAUUSD', 'Buy', $3, 50) RETURNING id`,
      [workspace, account.id, net],
    ))[0].id;
  ids.trade = await trade("125.50");
  ids.trade2 = await trade("-40.00");
  ids.expense = (await sql<{ id: string }>(
    `INSERT INTO app.ledger_entries (workspace_id, "group", kind, amount, currency, entry_date, status, source, deductibility)
     VALUES ($1, 'overhead', 'Files Software', 19.99, 'USD', (now() AT TIME ZONE 'Asia/Manila')::date, 'Paid', 'manual', 'unreviewed') RETURNING id`,
    [workspace],
  ))[0].id;
  ids.strategy = (await sql<{ id: string }>("INSERT INTO app.strategies (workspace_id, name, name_key) VALUES ($1, $2, lower($2)) RETURNING id", [workspace, STRATEGY]))[0].id;
});

test.afterAll(async () => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "timings.json"), JSON.stringify({ environment: "GitHub Actions ubuntu-24.04, local Supabase stack, Chrome, personal production build", timings }, null, 2));
  // Everything this spec made goes; objects through the Storage API (service key: test infrastructure only).
  const keys = (await sql<{ name: string }>("SELECT name FROM storage.objects WHERE bucket_id = $1", [BUCKET])).map((r) => r.name);
  if (keys.length) {
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    await admin.storage.from(BUCKET).remove(keys);
  }
  await sql("UPDATE app.user_profiles SET photo_file_id = NULL");
  await sql("DELETE FROM app.certificates WHERE workspace_id = $1", [ids.workspace]);
  await sql("DELETE FROM app.journal_images WHERE workspace_id = $1", [ids.workspace]);
  await sql("DELETE FROM app.strategy_images WHERE workspace_id = $1", [ids.workspace]);
  await sql("UPDATE app.ledger_entries SET receipt_file_id = NULL WHERE workspace_id = $1", [ids.workspace]);
  await sql("DELETE FROM app.ledger_entries WHERE id = $1", [ids.expense]);
  await sql("DELETE FROM app.files WHERE workspace_id = $1", [ids.workspace]);
  await sql("DELETE FROM app.journal_entries WHERE trade_id = ANY ($1::uuid[])", [[ids.trade, ids.trade2]]);
  await sql("DELETE FROM app.trades WHERE id = ANY ($1::uuid[])", [[ids.trade, ids.trade2]]);
  await sql("DELETE FROM app.accounts WHERE id = $1", [ids.account]);
  await sql("DELETE FROM app.prop_firms WHERE id = $1", [ids.firm]);
  await sql("DELETE FROM app.strategies WHERE id = $1", [ids.strategy]);
  await page.context().close();
});

const journal = () => open(page, `/journal/${ids.trade}`);
const screenshotCards = ".attachment-grid .attachment-card img.attachment-img";

test("A, N, P: two screenshots survive saving notes, a reload and a new sign-in; downloads match the uploaded bytes", async () => {
  await journal();
  const first = png(1);
  const second = png(2);
  await page.getByLabel("Screenshot type").selectOption("Entry");
  await time("upload 2 images (ms)", async () => {
    await page.locator("#tradeScreenshotUpload").setInputFiles([file("entry.png", first), file("exit.png", second)]);
    await expect(ready("entry.png")).toBeVisible({ timeout: 30_000 });
    await expect(ready("exit.png")).toBeVisible({ timeout: 30_000 });
  });
  await expect(page.locator(".upload-item").filter({ hasText: "Saved" })).toHaveCount(2);
  await imagesLoaded(screenshotCards, 2);
  expect(await readyFiles("journal")).toBe(2);
  expect(await objects("journal")).toBe(2);
  const stored = await sql<{ sha256: string }>("SELECT sha256 FROM app.files WHERE purpose = 'journal' ORDER BY created_at");
  expect(stored.map((s) => s.sha256).sort()).toEqual([sha(first), sha(second)].sort());

  // N: Save Journal never touches the images.
  await page.getByLabel("Trade notes").fill("Breakout with retest");
  await page.getByRole("button", { name: "Save journal" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Journal saved." })).toBeVisible();
  await imagesLoaded(screenshotCards, 2);

  await time("reload with 2 previews (ms)", async () => {
    await page.reload();
    await imagesLoaded(screenshotCards, 2);
  });
  await expect(page.getByText("Manual upload · Entry").first()).toBeVisible();
  await shot("journal-desktop-dark");

  await signOut();
  await signIn();
  await journal();
  await imagesLoaded(screenshotCards, 2);
  await expect(page.getByLabel("Trade notes")).toHaveValue("Breakout with retest");

  // P: the download is the exact uploaded file.
  const download = await time("download image (ms)", async () => {
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download entry.png" }).click();
    return pending;
  });
  expect(sha(readFileSync(await download.path()))).toBe(sha(first));
  // No private address is kept in browser storage.
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(kept).not.toMatch(/token=|storage\/v1/);
});

test("C: an image over 3 MB is refused and nothing is reserved", async () => {
  await journal();
  const before = Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.files"))[0].n);
  await page.locator("#tradeScreenshotUpload").setInputFiles([file("huge.png", bigPng())]);
  await expect(failed()).toContainText("larger than 3 MB");
  await expect(page.locator(".upload-item").filter({ hasText: "huge.png" })).toContainText("Not saved");
  expect(Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.files"))[0].n)).toBe(before);
  await page.getByRole("button", { name: "Dismiss" }).click();
});

test("H, O: a failed upload never says Saved; Retry stores it once", async () => {
  await journal();
  await page.route("**/api/files/**", (route) => route.abort("failed"));
  await page.locator("#tradeScreenshotUpload").setInputFiles([file("retry.png", png(3))]);
  await expect(failed()).toContainText("The connection was lost");
  await expect(ready("retry.png")).toHaveCount(0);
  expect(await readyFiles("journal")).toBe(2);
  expect(Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.files WHERE status = 'pending'"))[0].n)).toBe(1);
  await page.unroute("**/api/files/**");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(ready("retry.png")).toBeVisible({ timeout: 30_000 });
  // The same reservation was reused: one file, no pending leftover.
  expect(await readyFiles("journal")).toBe(3);
  expect(Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.files WHERE status = 'pending'"))[0].n)).toBe(0);
  expect(await objects("journal")).toBe(3);
});

test("B: eight per trade; the control closes at eight and the counts match in the database and Storage", async () => {
  await journal();
  await page.locator("#tradeScreenshotUpload").setInputFiles([4, 5, 6, 7, 8].map((n) => file(`chart-${n}.png`, png(n))));
  await expect(page.locator(`.upload-item[data-phase="ready"]`)).toHaveCount(5, { timeout: 60_000 });
  await imagesLoaded(screenshotCards, 8);
  await expect(page.locator("#tradeScreenshotUpload")).toBeDisabled();
  expect(await readyFiles("journal")).toBe(8);
  expect(await objects("journal")).toBe(8);
  expect(Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.journal_images WHERE trade_id = $1", [ids.trade]))[0].n)).toBe(8);
});

test("K: removing one screenshot deletes its object and row, and leaves the trade's values alone", async () => {
  await journal();
  const before = await sql("SELECT recorded_net::text, initial_risk::text, strategy_id FROM app.trades WHERE id = $1", [ids.trade]);
  const [target] = await sql<{ id: string }>("SELECT id FROM app.files WHERE original_name = 'chart-8.png'");
  page.once("dialog", accepting);
  await time("remove image (ms)", async () => {
    await page.getByRole("button", { name: "Remove chart-8.png" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Image removed." })).toBeVisible();
  });
  expect(await objectOf(target.id)).toBe(false);
  expect(await sql("SELECT 1 FROM app.files WHERE id = $1", [target.id])).toEqual([]);
  expect(await sql("SELECT recorded_net::text, initial_risk::text, strategy_id FROM app.trades WHERE id = $1", [ids.trade])).toEqual(before);
  await page.reload();
  await imagesLoaded(screenshotCards, 7);
  await expect(page.locator("#tradeScreenshotUpload")).toBeEnabled();
});

test("I: an object stored for a trade that disappears before completion is removed, not left unlinked", async () => {
  await open(page, `/journal/${ids.trade2}`);
  await page.route("**/api/files/**", async (route) => {
    // The record goes away after the reservation and before the server stores and links the bytes: the server validates and writes them,
    // then cannot link them, so it ends the file as failed and removes the object it wrote.
    await sql("UPDATE app.trades SET voided_at = now() WHERE id = $1", [ids.trade2]);
    await route.continue();
  });
  await page.locator("#tradeScreenshotUpload").setInputFiles([file("orphan.png", png(9))]);
  await expect(failed()).toContainText("This trade no longer exists");
  await page.unroute("**/api/files/**");
  expect(await sql("SELECT 1 FROM app.files WHERE original_name = 'orphan.png'")).toEqual([]);
  expect(await sql("SELECT 1 FROM storage.objects o WHERE o.bucket_id = $1 AND NOT EXISTS (SELECT 1 FROM app.files f WHERE f.object_key = o.name)", [BUCKET])).toEqual([]);
  await sql("UPDATE app.trades SET voided_at = NULL WHERE id = $1", [ids.trade2]);
});

test("D, P: a receipt PDF is stored privately, viewed and downloaded intact; the finance totals do not change", async () => {
  const money = async () => sql("SELECT amount::text, currency, entry_date::text, status, deductibility, deductible_amount, fx_rate_id FROM app.ledger_entries WHERE id = $1", [ids.expense]);
  const before = await money();
  await open(page, "/finances");
  await page.getByRole("group", { name: "Finance scope" }).getByRole("button", { name: "All Finances", exact: true }).click();
  const totals = await page.locator(".metric-val").allTextContents();
  const name = await page.getByRole("button", { name: /^Edit Files Software of / }).first().getAttribute("aria-label");
  await page.getByRole("button", { name: name! }).click();
  await time("upload receipt (ms)", async () => {
    await page.locator(`#receipt-${ids.expense}`).setInputFiles([file("invoice.pdf", PDF, "application/pdf")]);
    await expect(ready("invoice.pdf")).toBeVisible({ timeout: 30_000 });
  });
  await expect(page.getByText("Receipt saved. Amounts are unchanged.")).toBeVisible();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).first().click();
  expect(sha(readFileSync(await (await pending).path()))).toBe(sha(PDF));
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "View", exact: true }).first().click();
  const viewer = await popup;
  // The tab opens blank at once (so pop-up blockers allow it), then moves to the short-lived address.
  await viewer.waitForURL(/\/storage\/v1\/object\/sign\/workspace-files\//);
  await viewer.close();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(await money()).toEqual(before);
  await page.reload();
  await page.getByRole("group", { name: "Finance scope" }).getByRole("button", { name: "All Finances", exact: true }).click();
  expect(await page.locator(".metric-val").allTextContents()).toEqual(totals);
  await page.getByRole("button", { name: name!.replace(/^Edit/, "View") }).click();
  await expect(page.getByRole("dialog", { name: "Financial record" })).toContainText("invoice.pdf");
  await page.keyboard.press("Escape");
});

test("E, J: a certificate is saved with its file; a failed replacement keeps the original; a real replacement works", async () => {
  await open(page, "/certificates");
  await page.getByRole("button", { name: "Upload certificate" }).click();
  await page.getByLabel("Certificate title").fill("Funded Trader Certificate");
  await page.getByLabel("Evidence type").selectOption("Funded account certificate");
  await page.getByLabel("Associated trading account").selectOption(ids.account);
  await page.getByLabel("Issue date").fill("2026-12-10");
  await page.locator("#certFile").setInputFiles([file("certificate.png", png(20, 600, 420))]);
  await time("save certificate (ms)", async () => {
    await page.getByRole("button", { name: "Save certificate" }).click();
    await expect(page.getByRole("heading", { name: "Funded Trader Certificate" })).toBeVisible({ timeout: 30_000 });
  });
  await imagesLoaded("img.cert-thumb", 1);
  const [cert] = await sql<{ id: string; file_id: string; account_id: string }>("SELECT id, file_id, account_id FROM app.certificates");
  expect(cert.account_id).toBe(ids.account);
  const accountBefore = await sql("SELECT status, stage, environment FROM app.accounts WHERE id = $1", [ids.account]);
  await page.reload();
  await imagesLoaded("img.cert-thumb", 1);
  await shot("certificates-desktop-dark");

  await page.getByRole("button", { name: "View Funded Trader Certificate" }).click();
  // J: bytes that are not the declared PDF reach the server; it refuses them before anything is written, and the original stays.
  const objectsBefore = await objects("certificate");
  await page.route("**/api/files/**", (route) => route.continue({ postData: Buffer.from("%PDF-1.4 truncated, no end marker") }));
  await page.locator(`#replaceCert-${cert.id}`).setInputFiles([file("replacement.pdf", PDF, "application/pdf")]);
  await expect(failed()).toContainText("The PDF is incomplete or damaged");
  await page.unroute("**/api/files/**");
  expect((await sql<{ file_id: string }>("SELECT file_id FROM app.certificates WHERE id = $1", [cert.id]))[0].file_id).toBe(cert.file_id);
  expect(await objects("certificate")).toBe(objectsBefore);
  expect(await sql("SELECT status, failure_reason FROM app.files WHERE original_name = 'replacement.pdf'")).toEqual([]);
  expect(await objectOf(cert.file_id)).toBe(true);
  await page.locator(`#replaceCert-${cert.id}`).setInputFiles([file("replacement.pdf", PDF, "application/pdf")]);
  await expect(ready("replacement.pdf")).toBeVisible({ timeout: 30_000 });
  const [after] = await sql<{ file_id: string }>("SELECT file_id FROM app.certificates WHERE id = $1", [cert.id]);
  expect(after.file_id).not.toBe(cert.file_id);
  expect(await sql("SELECT 1 FROM app.files WHERE id = $1", [cert.file_id])).toEqual([]);
  expect(await sql("SELECT status, stage, environment FROM app.accounts WHERE id = $1", [ids.account])).toEqual(accountBefore);
  await page.keyboard.press("Escape");
  await expect(page.locator(".cert-pdf")).toBeVisible();
});

test("F: strategy images stay through archive and restore, and attribution does not change", async () => {
  await sql("UPDATE app.trades SET strategy_id = $1 WHERE id = $2", [ids.strategy, ids.trade2]);
  await open(page, "/strategies");
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  await page.locator("#stratReferenceUpload").setInputFiles([file("setup.png", png(30)), file("annotated.png", png(31))]);
  await expect(page.locator(`.upload-item[data-phase="ready"]`)).toHaveCount(2, { timeout: 30_000 });
  await imagesLoaded("img.strat-saved-image", 2);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: `Archive ${STRATEGY}` }).click();
  await page.reload();
  expect(await readyFiles("strategy")).toBe(2);
  await page.getByRole("button", { name: /^Archived \(/ }).click();
  await page.getByRole("button", { name: `Restore ${STRATEGY}` }).click();
  await open(page, `/strategies/${ids.strategy}`);
  await page.getByRole("button", { name: "Strategy rules" }).click();
  await imagesLoaded(".strategy-images img", 2);
  expect((await sql<{ strategy_id: string }>("SELECT strategy_id FROM app.trades WHERE id = $1", [ids.trade2]))[0].strategy_id).toBe(ids.strategy);
});

test("G: the profile photo is uploaded, replaced and removed; the sidebar follows and it persists", async () => {
  await open(page, "/settings");
  await page.locator("#profilePhotoUpload").setInputFiles([file("me.png", png(40, 200, 200))]);
  await expect(page.getByRole("status").filter({ hasText: "Profile photo saved." })).toBeVisible({ timeout: 30_000 });
  await imagesLoaded(".sidebar-profile-avatar img", 1);
  const [first] = await sql<{ photo_file_id: string }>("SELECT photo_file_id FROM app.user_profiles");
  await page.reload();
  await imagesLoaded(".sidebar-profile-avatar img", 1);
  await page.locator("#profilePhotoUpload").setInputFiles([file("me-2.png", png(41, 200, 200))]);
  await expect(page.getByRole("status").filter({ hasText: "Profile photo replaced." })).toBeVisible({ timeout: 30_000 });
  expect(await sql("SELECT 1 FROM app.files WHERE id = $1", [first.photo_file_id])).toEqual([]);
  await shot("settings-desktop-dark");
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile photo removed." })).toBeVisible();
  await expect(page.locator(".sidebar-profile-avatar img")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".sidebar-profile-avatar img")).toHaveCount(0);
  expect(await sql("SELECT photo_file_id FROM app.user_profiles")).toEqual([{ photo_file_id: null }]);
});

test("S: backup and restore of the actual binary files, with checksums; previews work again", async () => {
  const folder = mkdtempSync(join(tmpdir(), "tradeaxis-files-"));
  const env = { ...process.env, DIRECT_URL: process.env.LOCAL_URL };
  /** Runs the owner's backup tool; it exits 2 when it finds a problem, which some steps expect. */
  const tool = (command: string, code = 0) => {
    const run = spawnSync(process.execPath, ["scripts/storage-backup.mjs", command, folder], { env, encoding: "utf8" });
    expect(run.status, run.stderr).toBe(code);
    return run.stdout;
  };
  try {
    const backup = tool("backup");
    expect(backup).toMatch(/^backup: \d+ objects/);
    const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")) as { files: { objectKey: string; sha256: string }[]; missingObjects: string[] };
    expect(manifest.missingObjects).toEqual([]);
    expect(manifest.files.length).toBe(Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.files WHERE status = 'ready'"))[0].n));
    // Losing the objects: previews say so instead of showing nothing.
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    await admin.storage.from(BUCKET).remove(manifest.files.map((f) => f.objectKey));
    expect(tool("verify", 2)).toMatch(/problems [1-9]/);
    await journal();
    await expect(page.getByText("Preview unavailable").first()).toBeVisible({ timeout: 20_000 });
    const restore = tool("restore");
    expect(restore).toMatch(new RegExp(`restored ${manifest.files.length}, problems 0`));
    expect(tool("verify")).toMatch(/problems 0/);
    await page.reload();
    await imagesLoaded(screenshotCards, 7);
    const stored = await sql<{ object_key: string; sha256: string; workspace_id: string }>("SELECT object_key, sha256, workspace_id FROM app.files WHERE status = 'ready'");
    for (const entry of manifest.files) expect(stored).toContainEqual(expect.objectContaining({ object_key: entry.objectKey, sha256: entry.sha256, workspace_id: ids.workspace }));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("responsive, light and dark: attachment controls at 390, 768 and 1440 px, with no page-level horizontal overflow", async () => {
  for (const mode of ["light", "dark"] as const) {
    for (const [width, height, label] of [[390, 844, "390"], [768, 1024, "768"], [1440, 900, "1440"]] as const) {
      await page.setViewportSize({ width, height });
      for (const [path, name] of [[`/journal/${ids.trade}`, "journal"], ["/certificates", "certificates"], ["/settings", "settings"]] as const) {
        await open(page, path);
        await theme(mode);
        await page.reload();
        expect(await page.evaluate(() => document.documentElement.dataset.theme), `${mode} ${label} ${path}`).toBe(mode);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${mode} ${label} ${path}`).toBeLessThanOrEqual(0);
        if (name === "journal") {
          await imagesLoaded(screenshotCards, 7);
          await page.getByRole("heading", { name: "Trade screenshots" }).scrollIntoViewIfNeeded();
        }
        await shot(`${name}-${label}-${mode}`);
      }
    }
  }
  await theme("dark");
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("P2K.4: Usage shows the stored files, a full workspace says so and refuses a new file, and saved files stay", async () => {
  const [{ used }] = await sql<{ used: string }>("SELECT sum(byte_size)::text AS used FROM app.files");
  const mb = `${(Math.ceil((Number(used) / 1048576) * 10) / 10).toLocaleString("en-US")} MB`;
  const card = () => page.locator(".info-card").filter({ has: page.getByRole("heading", { name: "Usage", exact: true }) });
  await open(page, "/settings?tab=workspace");
  await expect(card()).toContainText(`${mb} of 100 MB`);
  await expect(card()).toContainText("8 accounts, 8 free");
  await expect(card().getByRole("progressbar", { name: "Storage used" })).toHaveAttribute("aria-valuenow", used);
  await expect(card()).not.toContainText(/upgrade|plan|price/i);
  for (const [mode, width] of [["dark", 1440], ["light", 390]] as const) {
    await theme(mode);
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await card().scrollIntoViewIfNeeded();
    await shot(`usage-${mode}-${width}`);
  }
  await theme("dark");
  await page.setViewportSize({ width: 1440, height: 900 });

  const files = await sql("SELECT id FROM app.files WHERE status = 'ready' ORDER BY id");
  await sql("INSERT INTO app.usage_limits (workspace_id, storage_bytes, connected_accounts) VALUES ($1, 1, 8)", [ids.workspace]);
  try {
    await page.reload();
    await expect(card()).toContainText("Storage is full. Saved files stay");
    await open(page, "/settings");
    await page.locator('input[type="file"]').first().setInputFiles(file("full.png", png(77)));
    await expect(page.getByText("Storage is full:", { exact: false }).first()).toBeVisible();
    expect(await sql("SELECT id FROM app.files WHERE status = 'ready' ORDER BY id")).toEqual(files);
  } finally {
    await sql("DELETE FROM app.usage_limits WHERE workspace_id = $1", [ids.workspace]);
  }
});

test("L: permanently deleting the account removes its screenshots and certificate files, and nothing unrelated", async () => {
  const strategyFiles = await readyFiles("strategy");
  const receiptFiles = await readyFiles("receipt");
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Delete ${ACCOUNT}` }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete account permanently?" });
  await dialog.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${ACCOUNT}`);
  await dialog.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByText(`${ACCOUNT} was deleted.`)).toBeVisible({ timeout: 30_000 });
  expect(await readyFiles("journal")).toBe(0);
  expect(await readyFiles("certificate")).toBe(0);
  expect(await objects("journal")).toBe(0);
  expect(await objects("certificate")).toBe(0);
  // A general expense and a strategy are not part of the account: their files stay.
  expect(await readyFiles("strategy")).toBe(strategyFiles);
  expect(await readyFiles("receipt")).toBe(receiptFiles);
  expect(await sql("SELECT 1 FROM app.files WHERE status = 'deleting'")).toEqual([]);
});

test("Q, T: no public address or manual trade endpoint exists, and no secret reaches the browser", async () => {
  const html = await (await page.request.get("/journal")).text();
  expect(html).not.toMatch(/storage\/v1\/object\/public|service_role|sb_secret_/);
  expect(await sql("SELECT count(*)::int AS n FROM app.files WHERE source = 'mt5_capture'")).toEqual([{ n: 0 }]);
  expect(await sql("SELECT public FROM storage.buckets WHERE id = $1", [BUCKET])).toEqual([{ public: false }]);
});

test("cleanup through the app leaves no file behind", async () => {
  await open(page, `/strategies`);
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  for (const name of ["setup.png", "annotated.png"]) {
    page.once("dialog", accepting);
    await page.getByRole("button", { name: `Remove ${name}` }).click();
    await expect(page.getByRole("status").filter({ hasText: "Image removed." })).toBeVisible();
  }
  await page.getByRole("button", { name: "Cancel" }).click();
  await open(page, "/finances");
  await page.getByRole("group", { name: "Finance scope" }).getByRole("button", { name: "All Finances", exact: true }).click();
  await page.getByRole("button", { name: /^Edit Files Software of / }).first().click();
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Receipt removed.")).toBeVisible();
  expect(await objects()).toBe(0);
  expect(await sql("SELECT count(*)::int AS n FROM app.files")).toEqual([{ n: 0 }]);
});
