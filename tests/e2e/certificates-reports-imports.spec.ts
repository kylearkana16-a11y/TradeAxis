import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";

/** Interactions made before hydration are discarded, so wait until React has attached to the page. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(() => {
    const el = document.querySelector("main button, main a, main select");
    return el !== null && Object.keys(el).some((key) => key.startsWith("__reactProps"));
  });
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
const metrics = (page: Page) => page.locator(".report-preview .metric-val");
const textOf = async (download: Download) => readFile(await download.path(), "utf8");

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && new URL(r.url()).hostname !== "localhost") problems.push(`external request: ${r.url()}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

async function upload(page: Page, title: string, type: string, account: string, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.getByRole("button", { name: "+ Upload certificate" }).click();
  await page.getByLabel("Certificate title").fill(title);
  await page.getByLabel("Evidence type").selectOption(type);
  await page.getByLabel("Associated trading account").selectOption(account);
  await page.getByLabel("Issue date").fill("2026-12-05");
  await page.getByLabel("Certificate file").setInputFiles(file);
  await page.getByRole("button", { name: "Save certificate" }).click();
}

test("certificates can be uploaded, filtered, previewed, downloaded, reported and removed", async ({ page, context }) => {
  await open(page, "/certificates");
  await expect(page.getByText("No certificates uploaded")).toBeVisible();
  await upload(page, "Fake", "Other evidence", "acg", { name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>") });
  await expect(page.getByText("The file content is not a valid image or PDF.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  await upload(page, "Funded proof", "Funded account certificate", "acg", { name: "funded.png", mimeType: "image/png", buffer: PNG });
  await upload(page, "Payout proof", "Payout certificate", "edge", { name: "payout.pdf", mimeType: "application/pdf", buffer: PDF });
  const cards = page.locator(".cert-card");
  await expect(cards).toHaveCount(2);

  await page.getByLabel("Certificate type filter").selectOption("Payout certificate");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Equity Edge 25K · Phase 1");
  await page.getByLabel("Certificate account filter").selectOption("acg");
  await expect(page.getByText("No matching certificates")).toBeVisible();
  await page.getByLabel("Certificate type filter").selectOption("all");
  await expect(cards).toContainText("Funded proof");

  await page.reload();
  await expect(cards).toHaveCount(2);
  await page.getByRole("button", { name: "View Funded proof" }).click();
  await expect(page.getByRole("dialog").getByRole("img", { name: "Funded proof" })).toBeVisible();
  await page.getByRole("button", { name: "Close detail" }).click();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Payout proof" }).click();
  expect((await download).suggestedFilename()).toBe("payout.pdf");
  expect(await readFile(await (await download).path())).toEqual(PDF);
  await page.getByRole("button", { name: "View Payout proof" }).click();
  const viewer = context.waitForEvent("page");
  await page.getByRole("button", { name: "Open PDF" }).click();
  await (await viewer).close();
  await page.getByRole("button", { name: "Close detail" }).click();

  await page.getByRole("link", { name: "Reports" }).click();
  await page.getByLabel("Include uploaded certificate evidence").check();
  await expect(page.locator(".report-cert-item")).toHaveCount(2);
  await page.getByRole("combobox", { name: "Accounts" }).selectOption("edge");
  await expect(page.locator(".report-cert-item")).toHaveCount(1);

  await page.getByRole("link", { name: "Certificates" }).click();
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Remove Payout proof" }).click();
  await expect(cards).toHaveCount(2);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove Payout proof" }).click();
  await expect(cards).toHaveCount(1);
  await page.reload();
  await expect(cards).toHaveCount(1);
});

test("a certificate that does not fit in storage is disclosed as session-only", async ({ page }) => {
  await open(page, "/certificates");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await upload(page, "Large", "Other evidence", "acg", { name: "a.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator(".cert-card")).toHaveCount(1);
  await expect(page.getByText("recently added files may be session-only")).toBeVisible();
});

test("report filters drive metrics, accounts and monthly breakdown", async ({ page }) => {
  await open(page, "/reports");
  await expect(page.getByText("DEMO / SYNTHETIC DATA")).toBeVisible();
  await expect(metrics(page).nth(3)).toHaveText("42");
  const preview = page.locator(".report-preview");
  await expect(preview).toContainText("••••1026");
  await expect(preview).not.toContainText("87041026");

  await page.getByRole("combobox", { name: "Accounts" }).selectOption("acg");
  await expect(metrics(page).first()).toHaveText("+$868.68");
  await page.getByLabel("From").fill("2026-11-01");
  await expect(preview.locator(".report-section").nth(1).locator("tbody tr")).toHaveCount(2);
  await page.getByLabel("Strategy filter").selectOption("snr");
  await expect(preview).toContainText("Strategy: SNR · Only primary-tagged trades");
  await page.getByLabel("Include individual closed trades").check();
  await expect(preview.getByRole("heading", { name: "Closed trade records" })).toBeVisible();
  await page.getByLabel("From").fill("2026-12-31");
  await expect(preview).toHaveText("Choose a valid date range.");
  await page.getByRole("button", { name: "Export CSV" }).click();
  await expect(page.locator(".report-status")).toHaveText("Choose a valid date range.");
});

test("reports export CSV, HTML and a print layout", async ({ page, context }) => {
  await context.addInitScript(() => {
    window.print = () => document.documentElement.setAttribute("data-printed", "true");
  });
  await open(page, "/reports");
  const csv = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const lines = (await textOf(await csv)).split("\n");
  expect(lines).toHaveLength(6);
  expect(lines[1]).toContain('"SYNTHETIC_NOT_VERIFIED","2026-12-01","2026-12-19","Alpha Pro 50K","••••1026"');
  expect(lines[1]).toContain('"868.68"');

  const html = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export HTML" }).click();
  const file = await textOf(await html);
  expect(file).toContain("DEMO / SYNTHETIC DATA");
  expect(file).not.toContain("87041026");

  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Print / Save PDF" }).click();
  const printed = await popup;
  await expect(printed.getByRole("heading", { name: "Trading Portfolio Report" })).toBeVisible();
  await expect(printed.locator("aside, button")).toHaveCount(0);
  // Browsers drop backgrounds in print by default, which would leave the monthly bars blank.
  await printed.emulateMedia({ media: "print" });
  await expect(printed.locator(".report-section").nth(1).locator("tbody td div div div").first()).toHaveCSS("print-color-adjust", "exact");
  await printed.close();

  await page.getByLabel("Mask account login numbers").uncheck();
  await expect(page.locator(".report-preview")).toContainText("87041026");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Export CSV" }).click();
  await expect(page.locator(".report-status")).toHaveText(/Print view opened/);
});

test("portfolio report links carry their account, period and strategy", async ({ page }) => {
  await open(page, "/");
  await page.getByLabel("Overview period").selectOption("week");
  await page.getByLabel("Overview account").selectOption("edge");
  await page.getByRole("button", { name: "Portfolio report" }).click();
  await expect(page.getByRole("combobox", { name: "Accounts" })).toHaveValue("edge");
  await expect(page.getByLabel("From")).toHaveValue("2026-12-14");
  await page.getByRole("link", { name: "Strategies" }).click();
  await page.getByRole("button", { name: "Overview of SNR" }).click();
  await page.getByRole("button", { name: "Portfolio report" }).click();
  await expect(page.getByLabel("Strategy filter")).toHaveValue("snr");
  await expect(page.getByRole("combobox", { name: "Accounts" })).toHaveValue("all");
});

const statement = (text: string, name = "statement.csv") => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
const CSV = [
  "Closed,Ticket,Symbol,Side,Net P&L,Fees",
  "2026-12-17,7001,XAUUSD,buy,50.25,3.2",
  "2026-12-17,7002,EURUSD,sell,-20,",
  "2026-12-01,T-1001,XAUUSD,buy,180,3.2",
  "2026-12-01,7003,XAUUSD,buy,180,3.2",
  "17/12/2026,7004,XAUUSD,buy,1,0",
].join("\n");

test("CSV import maps, validates and adds trades only after confirmation", async ({ page }) => {
  await open(page, "/imports");
  const file = page.getByLabel("CSV file");
  await file.setInputFiles(statement("a,b", "empty.csv"));
  await expect(page.getByText("empty.csv: The file has a header but no trades.")).toBeVisible();
  await file.setInputFiles(statement(CSV));
  await expect(page.getByText("Choose a column for: Close date.")).toBeVisible();
  await page.getByLabel("Close date").selectOption({ label: "Closed" });
  await expect(page.getByText("Select a destination account to preview the trades.")).toBeVisible();
  await page.getByLabel("Destination account").selectOption("acg");

  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(5);
  await expect(page.locator("tbody .badge")).toHaveText(["Ready", "Ready", "Duplicate", "Possible duplicate", "Invalid"]);
  await page.getByRole("button", { name: "Invalid 1" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Date must be YYYY-MM-DD.");

  const confirm = page.getByLabel(/I reviewed this preview/);
  await expect(page.getByRole("button", { name: "Import 2 trades" })).toBeDisabled();
  await confirm.check();
  await page.getByLabel(/Also import 1 possible duplicate/).check();
  await expect(confirm).not.toBeChecked();
  await page.getByLabel(/Also import 1 possible duplicate/).uncheck();
  expect(await page.evaluate(() => localStorage.getItem("tradeaxis.preview.trades"))).toBeNull();
  await confirm.check();
  await page.getByRole("button", { name: "Import 2 trades" }).click();
  await expect(page.getByText("2 trades imported into Alpha Pro 50K. Saved in this browser only.")).toBeVisible();

  // The same file again: nothing is ready, so nothing can be added.
  await file.setInputFiles(statement(CSV));
  await page.getByLabel("Close date").selectOption({ label: "Closed" });
  await expect(page.locator("tbody .badge").first()).toHaveText("Duplicate");
  await expect(page.getByRole("button", { name: "Import 0 trades" })).toBeDisabled();

  await open(page, "/journal/7002");
  await expect(page.getByText("CSV import · not verified")).toBeVisible();
  await expect(page.locator(".day-stat-grid .metric-val")).toHaveText(["−$20.00", "—", "—", "N/A"]);
  await expect(page.getByLabel("Primary trade strategy")).toHaveValue("unassigned");
  await open(page, "/reports");
  await expect(metrics(page).nth(3)).toHaveText("44");
  await expect(page.getByText("plus 2 trades imported from a local CSV file and not verified")).toBeVisible();
});

for (const path of ["/certificates", "/reports", "/imports"]) {
  test(`${path} does not overflow on mobile`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, path);
    if (path === "/imports") {
      await page.getByLabel("Destination account").selectOption("acg");
      await page.getByLabel("CSV file").setInputFiles(statement(CSV.replace("Closed", "Date")));
      await expect(page.locator("tbody tr")).toHaveCount(5);
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
}
