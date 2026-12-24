import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { makePng } from "./png";
import { open } from "../e2e/hydrated";

/**
 * P2H-R.1 automated acceptance: the owner's attachment matrix (A journal, B finances, C certificates, D strategies, E profile,
 * F validation, G security), the six responsive widths in both themes, and timings. Signed-in personal build against the disposable
 * local stack only (real Auth, Storage and database; never the official project); synthetic records and files only, all removed at the
 * end. Runs after workspace-zzz-files ("zzzz"). Evidence goes to artifacts/acceptance/p2h-r1 (CI artifact `authenticated-acceptance`).
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const BUCKET = "workspace-files";
const FIRM = "Matrix Capital";
const ACCOUNT = "Matrix Funded";
const STRATEGY = "Matrix Playbook";
const OUT = "artifacts/acceptance/p2h-r1";
const ORIGIN = "http://localhost:3000";

test.describe.configure({ mode: "serial", timeout: 300_000 });

let page: Page;
const ids: Record<string, string> = {};
const timings: Record<string, number[]> = {};
const layout: Record<string, number> = {};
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
const admin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

const sha = (data: Buffer | Uint8Array) => createHash("sha256").update(data).digest("hex");
const png = (seed: number, width = 320, height = 200) => makePng(seed, width, height);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const PDF2 = Buffer.from(PDF.toString("latin1").replace("%PDF-1.4", "%PDF-1.7"), "latin1");
const BROKEN_PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntruncated");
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

const count = async (text: string, values: unknown[] = []) => Number((await sql<{ n: string }>(text, values))[0].n);
const readyFiles = (purpose: string) => count("SELECT count(*) AS n FROM app.files WHERE purpose = $1 AND status = 'ready'", [purpose]);
const objects = (purpose: string) => count("SELECT count(*) AS n FROM storage.objects WHERE bucket_id = $1 AND split_part(name, '/', 2) = $2", [BUCKET, purpose]);
type FileRow = { id: string; status: string; sha256: string | null };
const lookup = async (name: string): Promise<FileRow | undefined> => (await sql<FileRow>("SELECT id, status, sha256 FROM app.files WHERE original_name = $1 ORDER BY created_at DESC LIMIT 1", [name]))[0];
const fileNamed = async (name: string): Promise<FileRow> => {
  const row = await lookup(name);
  if (!row) throw new Error(`No file row named ${name}`);
  return row;
};
const objectOf = async (fileId: string) => (await sql("SELECT 1 FROM storage.objects o JOIN app.files f ON f.object_key = o.name WHERE f.id = $1", [fileId])).length === 1;
const orphans = () => sql("SELECT o.name FROM storage.objects o WHERE o.bucket_id = $1 AND NOT EXISTS (SELECT 1 FROM app.files f WHERE f.object_key = o.name)", [BUCKET]);
const accepting = (dialog: import("@playwright/test").Dialog) => dialog.accept();

async function imagesLoaded(selector: string, n: number) {
  await expect(page.locator(selector)).toHaveCount(n);
  await expect
    .poll(async () => page.locator(selector).evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0).length), { timeout: 20_000, intervals: [200, 500, 1000] })
    .toBe(n);
}
const ready = (name: string) => page.locator(`.upload-item[data-phase="ready"]`).filter({ hasText: name });
const failedItem = (name: string) => page.locator(`.upload-item[data-phase="failed"]`).filter({ hasText: name });
const download = async (button: string) => {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: button, exact: true }).first().click();
  return readFileSync(await (await pending).path());
};

async function theme(mode: "light" | "dark") {
  await page.evaluate((m) => {
    if (m === "light") localStorage.setItem("tradeaxis.theme", "light");
    else localStorage.removeItem("tradeaxis.theme");
  }, mode);
}
async function shot(name: string) {
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

const journalPath = () => `/journal/${ids.trade}`;
const screenshotCards = ".attachment-grid .attachment-card img.attachment-img";
const tradeState = () => sql("SELECT recorded_net::text, initial_risk::text, strategy_id, voided_at FROM app.trades WHERE id = $1", [ids.trade]);
const journalState = () => sql("SELECT to_jsonb(j) - 'updated_at' AS row FROM app.journal_entries j WHERE trade_id = $1", [ids.trade]);
const ledgerState = () => sql("SELECT id, amount::text, currency, entry_date::text, status, deductibility, deductible_amount, fx_rate_id, \"group\", kind FROM app.ledger_entries WHERE workspace_id = $1 ORDER BY id", [ids.workspace]);
const editRecord = (kind: string) => page.getByRole("button", { name: new RegExp(`^Edit ${kind} of `) }).first();
const allFinances = () => page.getByRole("group", { name: "Finance scope" }).getByRole("button", { name: "All Finances", exact: true }).click();

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await signIn();
  const workspace = (await sql<{ id: string }>("SELECT id FROM app.workspaces WHERE NOT is_test ORDER BY created_at LIMIT 1"))[0].id;
  ids.workspace = workspace;
  // Starts from the clean state the earlier file spec leaves: no file, no object.
  expect(await count("SELECT count(*) AS n FROM app.files")).toBe(0);
  ids.firm = (await sql<{ id: string }>("INSERT INTO app.prop_firms (workspace_id, name, name_key) VALUES ($1, $2, lower($2)) RETURNING id", [workspace, FIRM]))[0].id;
  ids.account = (await sql<{ id: string }>(
    `INSERT INTO app.accounts (workspace_id, prop_firm_id, provider_name, label, type, status, size, login, server, server_key)
     VALUES ($1, $2, $3, $4, 'Prop Funded', 'Active', 100000, '7700456', 'Matrix-Server', 'matrix-server') RETURNING id`,
    [workspace, ids.firm, FIRM, ACCOUNT],
  ))[0].id;
  ids.strategy = (await sql<{ id: string }>("INSERT INTO app.strategies (workspace_id, name, name_key) VALUES ($1, $2, lower($2)) RETURNING id", [workspace, STRATEGY]))[0].id;
  const trade = async (net: string) =>
    (await sql<{ id: string }>(
      `INSERT INTO app.trades (workspace_id, account_id, trading_day, closed_at, source_timezone, symbol, direction, recorded_net, initial_risk, strategy_id)
       VALUES ($1, $2, ((now() - interval '3 hours') AT TIME ZONE 'Asia/Manila')::date, now() - interval '3 hours', 'Asia/Manila', 'EURUSD', 'Sell', $3, 40, $4) RETURNING id`,
      [workspace, ids.account, net, ids.strategy],
    ))[0].id;
  ids.trade = await trade("88.20");
  const expense = async (kind: string, amount: string) =>
    (await sql<{ id: string }>(
      `INSERT INTO app.ledger_entries (workspace_id, "group", kind, amount, currency, entry_date, status, source, deductibility)
       VALUES ($1, 'overhead', $2, $3, 'USD', (now() AT TIME ZONE 'Asia/Manila')::date, 'Paid', 'manual', 'unreviewed') RETURNING id`,
      [workspace, kind, amount],
    ))[0].id;
  ids.receiptRecord = await expense("Matrix Charting", "29.00");
  ids.invoiceRecord = await expense("Matrix Mentor", "150.00");
});

test.afterAll(async () => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, "timings.json"),
    JSON.stringify({ environment: "GitHub Actions ubuntu-24.04, local Supabase stack, Chrome, personal production build", unit: "ms", timings, cumulativeLayoutShift: layout }, null, 2),
  );
  const keys = (await sql<{ name: string }>("SELECT name FROM storage.objects WHERE bucket_id = $1", [BUCKET])).map((r) => r.name);
  if (keys.length) await admin().storage.from(BUCKET).remove(keys);
  await sql("UPDATE app.user_profiles SET photo_file_id = NULL");
  await sql("DELETE FROM app.certificates WHERE workspace_id = $1", [ids.workspace]);
  await sql("DELETE FROM app.journal_images WHERE workspace_id = $1", [ids.workspace]);
  await sql("DELETE FROM app.strategy_images WHERE workspace_id = $1", [ids.workspace]);
  await sql("UPDATE app.ledger_entries SET receipt_file_id = NULL WHERE workspace_id = $1", [ids.workspace]);
  await sql("DELETE FROM app.ledger_entries WHERE id = ANY ($1::uuid[])", [[ids.receiptRecord, ids.invoiceRecord]]);
  await sql("DELETE FROM app.files WHERE workspace_id = $1", [ids.workspace]);
  await sql("DELETE FROM app.journal_entries WHERE trade_id = $1", [ids.trade]);
  await sql("DELETE FROM app.trades WHERE id = $1", [ids.trade]);
  await sql("DELETE FROM app.accounts WHERE id = $1", [ids.account]);
  await sql("DELETE FROM app.prop_firms WHERE id = $1", [ids.firm]);
  await sql("DELETE FROM app.strategies WHERE id = $1", [ids.strategy]);
  await page.context().close();
});

test("A: entry, exit, annotated and additional screenshots keep their categories; preview and download match; notes and strategy stay", async () => {
  await time("journal navigation (ms)", async () => {
    await open(page, journalPath());
    await expect(page.getByRole("heading", { name: "Trade screenshots" })).toBeVisible();
  });
  await page.getByLabel("Trade notes").fill("Matrix notes: fade at resistance");
  await page.getByRole("button", { name: "Save journal" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Journal saved." })).toBeVisible();
  const tradeBefore = await tradeState();
  const journalBefore = await journalState();

  const shots: [string, string, Buffer][] = [
    ["Entry", "a-entry.png", png(101)],
    ["Exit", "a-exit.png", png(102)],
    ["Annotated chart", "a-annotated.png", png(103)],
    ["Other", "a-additional.png", png(104)],
  ];
  for (const [category, name, bytes] of shots) {
    await page.getByLabel("Screenshot type").selectOption(category);
    await time("single image upload (ms)", async () => {
      await page.locator("#tradeScreenshotUpload").setInputFiles([file(name, bytes)]);
      await expect(ready(name)).toBeVisible({ timeout: 30_000 });
    });
  }
  await imagesLoaded(screenshotCards, 4);
  const rows = await sql<{ original_name: string; category: string; sha256: string }>(
    "SELECT f.original_name, i.category, f.sha256 FROM app.journal_images i JOIN app.files f ON f.id = i.file_id WHERE i.trade_id = $1 ORDER BY f.original_name",
    [ids.trade],
  );
  expect(rows).toEqual(
    [...shots].sort((a, b) => a[1].localeCompare(b[1])).map(([category, name, bytes]) => ({ original_name: name, category, sha256: sha(bytes) })),
  );
  for (const [category] of shots) await expect(page.getByText(`Manual upload · ${category}`).first()).toBeVisible();

  await time("preview after reload, 4 images (ms)", async () => {
    await page.reload();
    await imagesLoaded(screenshotCards, 4);
  });
  for (const [, name, bytes] of shots.slice(0, 2)) {
    const got = await time("file download (ms)", () => download(`Download ${name}`));
    expect(sha(got)).toBe(sha(bytes));
  }
  expect(await tradeState()).toEqual(tradeBefore);
  expect(await journalState()).toEqual(journalBefore);
  await expect(page.getByLabel("Trade notes")).toHaveValue("Matrix notes: fade at resistance");
});

test("A: at most 8 per trade (multiple upload, extra files not added); replacement = remove one, add another; deletion", async () => {
  await open(page, journalPath());
  await page.getByLabel("Screenshot type").selectOption("Analysis");
  await time("multiple image upload, 4 images (ms)", async () => {
    await page.locator("#tradeScreenshotUpload").setInputFiles([105, 106, 107, 108].map((n) => file(`a-more-${n}.png`, png(n))));
    await expect(page.locator(`.upload-item[data-phase="ready"]`)).toHaveCount(4, { timeout: 60_000 });
  });
  await imagesLoaded(screenshotCards, 8);
  await expect(page.locator("#tradeScreenshotUpload")).toBeDisabled();
  expect(await count("SELECT count(*) AS n FROM app.journal_images WHERE trade_id = $1", [ids.trade])).toBe(8);
  expect(await objects("journal")).toBe(8);

  // Replacement of a journal screenshot: remove it, then upload the new one into the freed slot.
  const old = await fileNamed("a-exit.png");
  const tradeBefore = await tradeState();
  page.once("dialog", accepting);
  await time("file deletion (ms)", async () => {
    await page.getByRole("button", { name: "Remove a-exit.png" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Image removed." })).toBeVisible();
  });
  expect(await objectOf(old.id)).toBe(false);
  expect(await sql("SELECT 1 FROM app.files WHERE id = $1", [old.id])).toEqual([]);
  await expect(page.locator("#tradeScreenshotUpload")).toBeEnabled();
  await page.getByLabel("Screenshot type").selectOption("Exit");
  const replacement = png(109);
  await time("file replacement, journal (remove + upload) (ms)", async () => {
    await page.locator("#tradeScreenshotUpload").setInputFiles([file("a-exit-v2.png", replacement)]);
    await expect(ready("a-exit-v2.png")).toBeVisible({ timeout: 30_000 });
  });
  await page.reload();
  await imagesLoaded(screenshotCards, 8);
  expect((await fileNamed("a-exit-v2.png")).sha256).toBe(sha(replacement));
  expect(await tradeState()).toEqual(tradeBefore);
  expect(await objects("journal")).toBe(8);
  await shot("journal-8-images-1440-dark");
});

test("B: receipt image and invoice PDF; preview, download, replacement and removal; amounts and totals unchanged", async () => {
  await open(page, "/finances");
  await allFinances();
  const totals = await page.locator(".metric-val").allTextContents();
  const ledgerBefore = await ledgerState();

  await editRecord("Matrix Charting").click();
  const receipt = png(201, 400, 600);
  await time("single image upload (ms)", async () => {
    await page.locator(`#receipt-${ids.receiptRecord}`).setInputFiles([file("b-receipt.png", receipt)]);
    await expect(ready("b-receipt.png")).toBeVisible({ timeout: 30_000 });
  });
  await expect(page.getByText("Receipt saved. Amounts are unchanged.")).toBeVisible();
  expect(sha(await time("file download (ms)", () => download("Download")))).toBe(sha(receipt));
  const popup = page.waitForEvent("popup");
  await time("file preview (open) (ms)", async () => {
    await page.getByRole("button", { name: "View", exact: true }).first().click();
    const viewer = await popup;
    await viewer.waitForURL(/\/storage\/v1\/object\/sign\/workspace-files\//);
    await viewer.close();
  });

  const first = await fileNamed("b-receipt.png");
  await time("file replacement, receipt (ms)", async () => {
    await page.locator(`#receipt-${ids.receiptRecord}`).setInputFiles([file("b-receipt-v2.pdf", PDF2, "application/pdf")]);
    await expect(ready("b-receipt-v2.pdf")).toBeVisible({ timeout: 30_000 });
  });
  await expect(page.getByText("Receipt replaced. Amounts are unchanged.")).toBeVisible();
  expect(await sql("SELECT 1 FROM app.files WHERE id = $1", [first.id])).toEqual([]);
  expect(await objectOf(first.id)).toBe(false);
  expect(sha(await download("Download"))).toBe(sha(PDF2));
  page.once("dialog", accepting);
  await time("file deletion (ms)", async () => {
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("Receipt removed.")).toBeVisible();
  });
  expect(await sql("SELECT receipt_file_id FROM app.ledger_entries WHERE id = $1", [ids.receiptRecord])).toEqual([{ receipt_file_id: null }]);
  await page.getByRole("button", { name: "Cancel" }).click();

  await editRecord("Matrix Mentor").click();
  await page.locator(`#receipt-${ids.invoiceRecord}`).setInputFiles([file("b-invoice.pdf", PDF, "application/pdf")]);
  await expect(ready("b-invoice.pdf")).toBeVisible({ timeout: 30_000 });
  expect(sha(await download("Download"))).toBe(sha(PDF));
  await page.getByRole("button", { name: "Cancel" }).click();

  expect(await ledgerState()).toEqual(ledgerBefore);
  await page.reload();
  await allFinances();
  expect(await page.locator(".metric-val").allTextContents()).toEqual(totals);
  expect(await readyFiles("receipt")).toBe(1);
  expect(await objects("receipt")).toBe(1);
});

test("C: image and PDF certificates; details edited; preview and download; replaced and removed", async () => {
  await time("certificate navigation (ms)", async () => {
    await open(page, "/certificates");
    await expect(page.getByRole("button", { name: "Upload certificate" })).toBeVisible();
  });
  const add = async (title: string, upload: ReturnType<typeof file>) => {
    await page.getByRole("button", { name: "Upload certificate" }).click();
    await page.getByLabel("Certificate title").fill(title);
    await page.getByLabel("Evidence type").selectOption("Funded account certificate");
    await page.getByLabel("Associated trading account").selectOption(ids.account);
    await page.getByLabel("Issue date").fill("2026-12-12");
    await page.locator("#certFile").setInputFiles([upload]);
    await page.getByRole("button", { name: "Save certificate" }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible({ timeout: 30_000 });
  };
  const image = png(301, 640, 450);
  await time("save certificate with image (ms)", () => add("Matrix Image Certificate", file("c-cert.png", image)));
  await time("save certificate with PDF (ms)", () => add("Matrix PDF Certificate", file("c-cert.pdf", PDF, "application/pdf")));
  await imagesLoaded("img.cert-thumb", 1);
  await expect(page.locator(".cert-pdf")).toHaveCount(1);
  expect(sha(await download("Download Matrix Image Certificate"))).toBe(sha(image));
  expect(sha(await download("Download Matrix PDF Certificate"))).toBe(sha(PDF));

  const [cert] = await sql<{ id: string; file_id: string }>("SELECT id, file_id FROM app.certificates WHERE title = 'Matrix Image Certificate'");
  const accountBefore = await sql("SELECT status, stage, environment, size::text FROM app.accounts WHERE id = $1", [ids.account]);
  await page.getByRole("button", { name: "View Matrix Image Certificate" }).click();
  const editor = page.getByRole("form", { name: "Edit certificate details" });
  await editor.getByLabel("Certificate title").fill("Matrix Image Certificate (edited)");
  await editor.getByLabel("Notes or reference").fill("Ref MX-77");
  await editor.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Details saved." })).toBeVisible();
  expect(await sql("SELECT title, notes, file_id FROM app.certificates WHERE id = $1", [cert.id])).toEqual([{ title: "Matrix Image Certificate (edited)", notes: "Ref MX-77", file_id: cert.file_id }]);

  await time("file replacement, certificate image -> PDF (ms)", async () => {
    await page.locator(`#replaceCert-${cert.id}`).setInputFiles([file("c-cert-v2.pdf", PDF2, "application/pdf")]);
    await expect(ready("c-cert-v2.pdf")).toBeVisible({ timeout: 30_000 });
  });
  expect(await sql("SELECT 1 FROM app.files WHERE id = $1", [cert.file_id])).toEqual([]);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Matrix Image Certificate (edited)" })).toBeVisible();
  await expect(page.locator(".cert-pdf")).toHaveCount(2);
  expect(sha(await download("Download Matrix Image Certificate (edited)"))).toBe(sha(PDF2));
  await shot("certificates-1440-dark");

  page.once("dialog", accepting);
  await time("file deletion (ms)", async () => {
    await page.getByRole("button", { name: "Remove Matrix PDF Certificate" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Certificate removed." })).toBeVisible();
  });
  expect(await count("SELECT count(*) AS n FROM app.certificates")).toBe(1);
  expect(await readyFiles("certificate")).toBe(1);
  expect(await objects("certificate")).toBe(1);
  expect(await sql("SELECT status, stage, environment, size::text FROM app.accounts WHERE id = $1", [ids.account])).toEqual(accountBefore);
});

test("D: strategy images saved and reloaded, kept through archive, replaced and removed", async () => {
  await open(page, "/strategies");
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  await page.locator("#stratReferenceUpload").setInputFiles([file("d-setup.png", png(401)), file("d-levels.png", png(402))]);
  await expect(page.locator(`.upload-item[data-phase="ready"]`)).toHaveCount(2, { timeout: 30_000 });
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.reload();
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  await imagesLoaded("img.strat-saved-image", 2);
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: `Archive ${STRATEGY}` }).click();
  await page.reload();
  expect(await readyFiles("strategy")).toBe(2);
  expect(await objects("strategy")).toBe(2);
  await page.getByRole("button", { name: /^Archived \(/ }).click();
  await page.getByRole("button", { name: `Restore ${STRATEGY}` }).click();
  await open(page, `/strategies/${ids.strategy}`);
  await page.getByRole("button", { name: "Strategy rules" }).click();
  await imagesLoaded(".strategy-images img", 2);

  await open(page, "/strategies");
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  const old = await fileNamed("d-levels.png");
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove d-levels.png" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Image removed." })).toBeVisible();
  const replacement = png(403);
  await time("file replacement, strategy (remove + upload) (ms)", async () => {
    await page.locator("#stratReferenceUpload").setInputFiles([file("d-levels-v2.png", replacement)]);
    await expect(ready("d-levels-v2.png")).toBeVisible({ timeout: 30_000 });
  });
  expect(await objectOf(old.id)).toBe(false);
  expect((await fileNamed("d-levels-v2.png")).sha256).toBe(sha(replacement));
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove d-setup.png" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Image removed." })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.reload();
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  await imagesLoaded("img.strat-saved-image", 1);
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(await readyFiles("strategy")).toBe(1);
  expect(await objects("strategy")).toBe(1);
  expect((await sql<{ strategy_id: string }>("SELECT strategy_id FROM app.trades WHERE id = $1", [ids.trade]))[0].strategy_id).toBe(ids.strategy);
});

test("E: profile photo shown in the profile and the sidebar, kept after sign-out and sign-in, replaced and removed", async () => {
  await open(page, "/settings");
  const photo = png(501, 240, 240);
  await page.locator("#profilePhotoUpload").setInputFiles([file("e-me.png", photo)]);
  await expect(page.getByRole("status").filter({ hasText: "Profile photo saved." })).toBeVisible({ timeout: 30_000 });
  await imagesLoaded(".profile-avatar-large img", 1);
  await imagesLoaded(".sidebar-profile-avatar img", 1);
  await signOut();
  await signIn();
  await imagesLoaded(".sidebar-profile-avatar img", 1);
  await open(page, "/settings");
  await imagesLoaded(".profile-avatar-large img", 1);
  const [first] = await sql<{ photo_file_id: string }>("SELECT photo_file_id FROM app.user_profiles");
  expect((await sql<{ sha256: string }>("SELECT sha256 FROM app.files WHERE id = $1", [first.photo_file_id]))[0].sha256).toBe(sha(photo));
  await page.locator("#profilePhotoUpload").setInputFiles([file("e-me-v2.png", png(502, 240, 240))]);
  await expect(page.getByRole("status").filter({ hasText: "Profile photo replaced." })).toBeVisible({ timeout: 30_000 });
  expect(await sql("SELECT 1 FROM app.files WHERE id = $1", [first.photo_file_id])).toEqual([]);
  await imagesLoaded(".sidebar-profile-avatar img", 1);
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile photo removed." })).toBeVisible();
  await page.reload();
  await expect(page.locator(".sidebar-profile-avatar img")).toHaveCount(0);
  expect(await objects("profile")).toBe(0);
});

test("F: the browser refuses wrong extensions, mismatched types, empty, oversized, over-dimension, damaged and unsupported files; nothing is reserved", async () => {
  const before = await count("SELECT count(*) AS n FROM app.files");
  const refused = async (input: string, upload: ReturnType<typeof file>, message: string) => {
    await page.locator(input).setInputFiles([upload]);
    await expect(failedItem(upload.name)).toContainText(message);
    await expect(failedItem(upload.name)).toContainText("Nothing was uploaded");
  };
  await open(page, "/strategies");
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  await refused("#stratReferenceUpload", file("f-wrong-ext.jpg", png(601), "image/jpeg"), "does not match");
  await refused("#stratReferenceUpload", file("f-wrong-type.png", png(602), "image/webp"), "does not match its type");
  await refused("#stratReferenceUpload", file("f-empty.png", Buffer.alloc(0)), "The file is empty.");
  // Strategy images: 2 MB. About 2.4 MB of incompressible pixels.
  await refused("#stratReferenceUpload", file("f-big-strategy.png", makePng(0, 900, 900, true)), "larger than 2 MB");
  await refused("#stratReferenceUpload", file("f-too-wide.png", makePng(603, 17_000, 1)), "dimensions are too large");
  await refused("#stratReferenceUpload", file("f-doc.pdf", PDF, "application/pdf"), "Unsupported file type");
  await refused("#stratReferenceUpload", file("f-page.html", Buffer.from("<html><script>1</script></html>"), "text/html"), "Unsupported file type");
  await page.getByRole("button", { name: "Cancel" }).click();
  await open(page, "/certificates");
  await page.getByRole("button", { name: "View Matrix Image Certificate (edited)" }).click();
  const [cert] = await sql<{ id: string }>("SELECT id FROM app.certificates WHERE title = 'Matrix Image Certificate (edited)'");
  await refused(`#replaceCert-${cert.id}`, file("f-broken.pdf", BROKEN_PDF, "application/pdf"), "The PDF is incomplete or damaged.");
  await refused(`#replaceCert-${cert.id}`, file("f-huge.png", makePng(0, 1100, 1100, true)), "larger than 3 MB");
  await page.keyboard.press("Escape");
  await open(page, "/settings");
  await refused("#profilePhotoUpload", file("f-big-photo.png", makePng(0, 900, 900, true)), "larger than 2 MB");
  expect(await count("SELECT count(*) AS n FROM app.files")).toBe(before);
});

test("F: bytes changed after the browser check are refused by the server and never written", async () => {
  await open(page, `/strategies`);
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  const objectsBefore = await objects("strategy");
  const t0 = Date.now();
  for (const [name, body] of [
    ["f-srv-pdf.png", PDF],
    ["f-srv-wide.png", makePng(604, 17_000, 1)],
  ] as const) {
    await page.route("**/api/files/**", (route) => route.continue({ postData: body }));
    await page.locator("#stratReferenceUpload").setInputFiles([file(name, png(605))]);
    await expect(page.locator(`.upload-item[data-phase="failed"]`).filter({ hasText: name })).toBeVisible({ timeout: 30_000 });
    await page.unroute("**/api/files/**");
    expect((await lookup(name))?.status ?? "gone").not.toBe("ready");
  }
  (timings["validation response, server refusal (ms, 2 files)"] ??= []).push(Date.now() - t0);
  expect(await objects("strategy")).toBe(objectsBefore);
  expect(await orphans()).toEqual([]);
  await page.getByRole("button", { name: "Cancel" }).click();
});

test("F: interrupted upload, duplicate submission, failed replacement, expired reservation and cleanup after a server restart", async () => {
  await open(page, "/finances");
  await allFinances();
  await editRecord("Matrix Mentor").click();
  const invoice = await fileNamed("b-invoice.pdf");

  // Failed replacement: the server refuses the new bytes; the saved invoice stays, byte for byte.
  await page.route("**/api/files/**", (route) => route.continue({ postData: BROKEN_PDF }));
  await page.locator(`#receipt-${ids.invoiceRecord}`).setInputFiles([file("f-invoice-v2.pdf", PDF2, "application/pdf")]);
  await expect(failedItem("f-invoice-v2.pdf")).toContainText("The PDF is incomplete or damaged");
  await page.unroute("**/api/files/**");
  expect(await sql("SELECT receipt_file_id FROM app.ledger_entries WHERE id = $1", [ids.invoiceRecord])).toEqual([{ receipt_file_id: invoice.id }]);
  expect(await objectOf(invoice.id)).toBe(true);
  expect(sha(await download("Download"))).toBe(sha(PDF));
  await page.getByRole("button", { name: "Cancel" }).click();

  // Interrupted upload, then the same chosen file sent twice: the first attempt reached the server and was saved, but its answer was lost.
  await open(page, journalPath());
  const removable = await fileNamed("a-more-108.png");
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove a-more-108.png" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Image removed." })).toBeVisible();
  expect(await objectOf(removable.id)).toBe(false);
  await page.route("**/api/files/**", async (route) => {
    await route.fetch();
    await route.abort("failed");
  });
  const dup = png(701);
  await page.locator("#tradeScreenshotUpload").setInputFiles([file("f-dup.png", dup)]);
  await expect(failedItem("f-dup.png")).toContainText("The connection was lost");
  await page.unroute("**/api/files/**");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(ready("f-dup.png")).toBeVisible({ timeout: 30_000 });
  expect(await count("SELECT count(*) AS n FROM app.files WHERE original_name = 'f-dup.png'")).toBe(1);
  expect((await fileNamed("f-dup.png")).sha256).toBe(sha(dup));
  expect(await objects("journal")).toBe(8);

  // Expired reservation: an interrupted upload left alone for over an hour cannot be completed later; choosing the file again works.
  const removable2 = await fileNamed("a-more-107.png");
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove a-more-107.png" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Image removed." })).toBeVisible();
  expect(await objectOf(removable2.id)).toBe(false);
  await page.route("**/api/files/**", (route) => route.abort("failed"));
  await page.locator("#tradeScreenshotUpload").setInputFiles([file("f-late.png", png(702))]);
  await expect(failedItem("f-late.png")).toContainText("The connection was lost");
  await page.unroute("**/api/files/**");
  const stale = await fileNamed("f-late.png");
  expect(stale.status).toBe("pending");
  await sql("UPDATE app.files SET created_at = now() - interval '61 minutes' WHERE id = $1", [stale.id]);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(failedItem("f-late.png")).toContainText("This upload expired. Choose the file again.");
  await page.locator("#tradeScreenshotUpload").setInputFiles([file("f-late.png", png(702))]);
  await expect(ready("f-late.png")).toBeVisible({ timeout: 30_000 });
  const staleNow = (await sql<{ status: string }>("SELECT status FROM app.files WHERE id = $1", [stale.id]))[0]?.status ?? "gone";
  expect(["expired", "gone"]).toContain(staleNow);
  expect(await objectOf(stale.id)).toBe(false);

  // Server restart during validation: a file left `validating` past its deadline (the request died with the server) is never published,
  // expires on the next reservation and is purged by the next signed-in session's cleanup.
  const removable3 = await fileNamed("a-more-106.png");
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove a-more-106.png" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Image removed." })).toBeVisible();
  expect(await objectOf(removable3.id)).toBe(false);
  await page.route("**/api/files/**", (route) => route.abort("failed"));
  await page.locator("#tradeScreenshotUpload").setInputFiles([file("f-restart.png", png(703))]);
  await expect(failedItem("f-restart.png")).toContainText("The connection was lost");
  await page.unroute("**/api/files/**");
  const cut = await fileNamed("f-restart.png");
  await sql("UPDATE app.files SET status = 'validating', write_token_sha256 = $2, upload_deadline = now() - interval '1 second' WHERE id = $1", [cut.id, sha(Buffer.from("restart"))]);
  await page.getByRole("button", { name: "Dismiss" }).first().click().catch(() => undefined);
  await open(page, "/strategies");
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  await page.locator("#stratReferenceUpload").setInputFiles([file("f-after-restart.png", png(704))]);
  await expect(ready("f-after-restart.png")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(["expired", "gone"]).toContain((await sql<{ status: string }>("SELECT status FROM app.files WHERE id = $1", [cut.id]))[0]?.status ?? "gone");
  await page.evaluate(() => sessionStorage.removeItem("tradeaxis-files-tidied"));
  await page.reload();
  await expect.poll(async () => (await sql("SELECT 1 FROM app.files WHERE id = ANY ($1::uuid[])", [[cut.id, stale.id]])).length, { timeout: 30_000, intervals: [1000] }).toBe(0);
  expect(await count("SELECT count(*) AS n FROM app.files WHERE status <> 'ready'")).toBe(0);
  expect(await orphans()).toEqual([]);
});

test("G: anonymous and cross-site uploads are refused; a replay never changes a ready file; every stored object matches its SHA-256", async ({ playwright }) => {
  const target = await fileNamed("a-entry.png");
  const anonymous = await playwright.request.newContext({ baseURL: ORIGIN });
  // The proxy turns a visitor away (redirect to /login) before the route; the route itself answers 401 without a session.
  const anon = await anonymous.post(`/api/files/${target.id}`, { headers: { "x-tradeaxis-upload": "1", origin: ORIGIN, "content-type": "application/octet-stream" }, data: png(801), maxRedirects: 0 });
  expect([307, 401]).toContain(anon.status());
  if (anon.status() === 307) expect(new URL(anon.headers()["location"], ORIGIN).pathname).toBe("/login");
  const anonRead = await anonymous.get(`/journal/${ids.trade}`, { maxRedirects: 0 });
  expect([302, 303, 307, 308]).toContain(anonRead.status());
  await anonymous.dispose();

  const crossSite = await page.request.post(`/api/files/${target.id}`, { headers: { origin: "https://attacker.example", "x-tradeaxis-upload": "1", "content-type": "application/octet-stream" }, data: png(802) });
  expect(crossSite.status()).toBe(403);
  const noHeader = await page.request.post(`/api/files/${target.id}`, { headers: { origin: ORIGIN, "content-type": "application/octet-stream" }, data: png(803) });
  expect(noHeader.status()).toBe(403);

  // Replay against a ready file with other bytes: answered with the saved file; row and object unchanged.
  const replay = await page.request.post(`/api/files/${target.id}`, { headers: { origin: ORIGIN, "x-tradeaxis-upload": "1", "content-type": "application/octet-stream" }, data: png(804) });
  const body = (await replay.json()) as { ok: boolean };
  expect(JSON.stringify(body)).not.toMatch(/token|object_key|objectKey|storage\/v1/i);
  expect((await fileNamed("a-entry.png")).sha256).toBe(target.sha256);

  // Every ready file: the stored object's bytes hash to the recorded SHA-256, and no object lacks a row.
  const rows = await sql<{ object_key: string; sha256: string }>("SELECT object_key, sha256 FROM app.files WHERE status = 'ready'");
  expect(rows.length).toBeGreaterThan(0);
  const storage = admin().storage.from(BUCKET);
  for (const row of rows) {
    const { data, error } = await storage.download(row.object_key);
    expect(error).toBeNull();
    expect(sha(Buffer.from(await data!.arrayBuffer()))).toBe(row.sha256);
  }
  expect(await orphans()).toEqual([]);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "integrity.json"), JSON.stringify({ readyFiles: rows.length, allChecksumsMatch: true, orphanObjects: 0 }, null, 2));
});

const WIDTHS = [
  [320, 700],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [1920, 1080],
] as const;

/** Page-level and control-level layout checks at the current viewport. Returns the problems found (empty = none). */
async function layoutProblems(scope: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const problems: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth - doc.clientWidth > 0) problems.push(`page overflow ${doc.scrollWidth - doc.clientWidth}px`);
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth && style.visibility !== "hidden" && style.display !== "none" && el.getAttribute("aria-hidden") !== "true";
    };
    const dialogs = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(shown);
    if (dialogs.length > 1) problems.push(`${dialogs.length} dialogs open`);
    const roots = [...document.querySelectorAll(selector)];
    if (!roots.length) problems.push(`nothing matches ${selector}`);
    const width = window.innerWidth;
    const within = <T extends Element>(query: string) => roots.flatMap((root) => [...root.querySelectorAll<T>(query)]);
    for (const el of within<HTMLElement>("button, label[for], input[type=file]")) {
      const style = getComputedStyle(el);
      if (el.matches("input[type=file]") || style.visibility === "hidden" || style.display === "none" || el.offsetParent === null) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < -1 || r.right > width + 1) problems.push(`control off-screen: ${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)} (${Math.round(r.left)}..${Math.round(r.right)})`);
    }
    for (const img of within<HTMLImageElement>("img")) {
      if (img.offsetParent === null) continue;
      const r = img.getBoundingClientRect();
      if (!img.complete || img.naturalWidth === 0) problems.push(`broken image ${img.alt}`);
      if (r.left < -1 || r.right > width + 1) problems.push(`image clipped ${img.alt} (${Math.round(r.left)}..${Math.round(r.right)})`);
    }
    if (within("*").some((n) => n.textContent === "Preview unavailable" && (n as HTMLElement).offsetParent !== null)) problems.push("preview unavailable shown");
    return problems;
  }, scope);
}

async function checkView(label: string, scope: string, mode: "light" | "dark") {
  expect(await page.evaluate(() => document.documentElement.dataset.theme), `${label}: theme`).toBe(mode);
  // The theme control names the active theme (Radix marks the pressed item "on").
  const state = await page.locator(`[aria-label="${mode === "light" ? "Light mode" : "Dark mode"}"]`).first().getAttribute("data-state");
  expect(state, `${label}: theme label`).toBe("on");
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await layoutProblems(scope), label).toEqual([]);
  await shot(label);
}

for (const mode of ["light", "dark"] as const) {
  test(`responsive ${mode}: attachment controls, previews and dialogs at 320, 390, 768, 1024, 1440 and 1920 px`, async () => {
    test.setTimeout(600_000);
    await open(page, journalPath());
    await theme(mode);
    for (const [width, height] of WIDTHS) {
      await page.setViewportSize({ width, height });
      const tag = `${width}-${mode}`;

      await open(page, journalPath());
      await imagesLoaded(screenshotCards, 7);
      await page.getByRole("heading", { name: "Trade screenshots" }).scrollIntoViewIfNeeded();
      await checkView(`journal-${tag}`, ".attachment-grid, .upload-zone", mode);

      await open(page, "/finances");
      await allFinances();
      await editRecord("Matrix Mentor").click();
      await page.getByRole("group", { name: "Receipt or invoice" }).scrollIntoViewIfNeeded();
      await checkView(`finance-receipt-${tag}`, '[role="group"][aria-label="Receipt or invoice"]', mode);
      await page.getByRole("button", { name: "Cancel" }).click();

      await open(page, "/certificates");
      await imagesLoaded("img.cert-thumb", 0);
      await page.getByRole("button", { name: "View Matrix Image Certificate (edited)" }).click();
      await page.getByRole("form", { name: "Edit certificate details" }).scrollIntoViewIfNeeded();
      await checkView(`certificate-dialog-${tag}`, ".cert-editor", mode);
      await page.keyboard.press("Escape");

      await open(page, "/strategies");
      await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
      await imagesLoaded("img.strat-saved-image", 2);
      await page.locator("#stratImagesLabel").scrollIntoViewIfNeeded();
      await checkView(`strategy-images-${tag}`, '[role="group"][aria-labelledby="stratImagesLabel"]', mode);
      await page.getByRole("button", { name: "Cancel" }).click();

      await open(page, "/settings");
      await checkView(`settings-photo-${tag}`, ".profile-card", mode);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });
}

test("layout shift while journal and certificate previews load stays within the good range (CLS <= 0.1)", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await theme("dark");
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) w.__cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  for (const [name, path, loaded] of [
    ["journal", journalPath(), async () => imagesLoaded(screenshotCards, 7)],
    ["certificates", "/certificates", async () => expect(page.locator(".cert-pdf")).toHaveCount(1)],
  ] as const) {
    await time(`${name} navigation with previews (ms)`, async () => {
      await open(page, path);
      await loaded();
    });
    await page.waitForTimeout(500);
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    layout[name] = Math.round(cls * 10_000) / 10_000;
    expect(cls, `${name} CLS`).toBeLessThanOrEqual(0.1);
  }
});

test("cleanup through the app leaves no file or object behind", async () => {
  await open(page, "/certificates");
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove Matrix Image Certificate (edited)" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Certificate removed." })).toBeVisible();
  await open(page, "/finances");
  await allFinances();
  await editRecord("Matrix Mentor").click();
  page.once("dialog", accepting);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Receipt removed.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await open(page, "/strategies");
  await page.getByRole("button", { name: `Edit ${STRATEGY}` }).click();
  for (const name of (await sql<{ original_name: string }>("SELECT original_name FROM app.files WHERE purpose = 'strategy' AND status = 'ready'")).map((r) => r.original_name)) {
    page.once("dialog", accepting);
    await page.getByRole("button", { name: `Remove ${name}` }).click();
    await expect(page.getByRole("status").filter({ hasText: "Image removed." }).last()).toBeVisible();
  }
  await page.getByRole("button", { name: "Cancel" }).click();
  await open(page, journalPath());
  for (const name of (await sql<{ original_name: string }>("SELECT original_name FROM app.files WHERE purpose = 'journal' AND status = 'ready'")).map((r) => r.original_name)) {
    page.once("dialog", accepting);
    await page.getByRole("button", { name: `Remove ${name}` }).click();
    await expect(page.getByRole("button", { name: `Remove ${name}` })).toHaveCount(0);
  }
  await expect.poll(() => count("SELECT count(*) AS n FROM app.files"), { timeout: 20_000 }).toBe(0);
  expect(await count("SELECT count(*) AS n FROM storage.objects WHERE bucket_id = $1", [BUCKET])).toBe(0);
});
