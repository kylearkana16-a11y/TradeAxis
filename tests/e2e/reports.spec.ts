import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { open } from "./hydrated";

const figure = (page: Page, label: string) => page.locator(".report-preview").getByRole("group", { name: new RegExp(`^${label}:`) }).locator(".metric-val");
const choose = (page: Page, label: string, option: string) => page.getByRole("combobox", { name: label, exact: true }).selectOption({ label: option });

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

async function download(page: Page, name: string) {
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name }).click();
  const saved = await file;
  return { name: saved.suggestedFilename(), text: await readFile(await saved.path(), "utf8") };
}

test("every report type renders with figures, tables and its own filters", async ({ page }) => {
  await open(page, "/reports");
  const types = await page.getByRole("combobox", { name: "Report type" }).locator("option").allTextContents();
  expect(types).toHaveLength(10);
  for (const type of types) {
    await choose(page, "Report type", type);
    const preview = page.locator(".report-preview");
    await expect(preview.getByRole("heading", { level: 2 })).toHaveText(type === "Portfolio Performance" ? "Trading Portfolio Report" : type);
    await expect(preview.locator(".metric-val")).toHaveCount(4);
    expect(await preview.locator(".report-section table").count()).toBeGreaterThan(0);
    expect(await preview.locator("button, input, select").count()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});

test("financial summary agrees with the Finances page and reacts to its filters", async ({ page }) => {
  await open(page, "/reports");
  await choose(page, "Report type", "Financial Summary");
  await expect(figure(page, "Total paid expenses")).toHaveText("$875.00");
  await expect(figure(page, "Net financial result")).toHaveText("+$1,474.00");
  await choose(page, "Month", "Whole year");
  await expect(page.getByLabel("From")).toHaveValue("2026-01-01");
  await expect(figure(page, "Total paid expenses")).toHaveText("$1,274.00");
  await choose(page, "Transaction type", "Payout received");
  await expect(figure(page, "Payouts received")).toHaveText("$2,250.00");
  await expect(figure(page, "Financial ROI")).toHaveText("N/A");
  await expect(page.locator(".report-preview")).toContainText("Transaction type: Payout received");
  // Switching the report drops a filter that the next report may not know.
  await choose(page, "Report type", "Expense Report");
  await expect(figure(page, "Total paid expenses")).toHaveText("$1,274.00");
  await choose(page, "Expense category", "TradingView");
  await expect(figure(page, "Total paid expenses")).toHaveText("$29.00");
  await page.getByLabel("From").fill("2026-12-03");
  await expect(page.getByRole("combobox", { name: "Year", exact: true })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Month", exact: true })).toBeDisabled();
});

test("summary, detail and HTML exports carry the figures on the page", async ({ page }) => {
  await open(page, "/reports");
  await choose(page, "Report type", "Financial Summary");
  const summary = await download(page, "Export CSV");
  expect(summary.name).toBe("TradeAxis_Financial_Summary_DEMO_summary.csv");
  expect(summary.text).toContain('"Income and expenses","Net financial result","Amount","1474"');
  const detail = await download(page, "Export detail CSV");
  expect(detail.name).toBe("TradeAxis_Financial_Summary_DEMO_detail.csv");
  expect(detail.text.split("\n")).toHaveLength(11);
  await expect(page.locator(".report-status")).toHaveText("Detail CSV generated: 10 records.");
  const html = await download(page, "Export HTML");
  expect(html.text).toContain("<title>AXIS Financial Summary — DEMO</title>");
  expect(html.text).toMatch(/Generated \d{4}-\d\d-\d\d \d\d:\d\d · Asia\/Manila/);
  expect(html.text).toContain("+$1,474.00");
});

test("no report is clipped when printed on A4 or Letter", async ({ page, context }) => {
  await context.addInitScript(() => {
    window.print = () => undefined;
  });
  await open(page, "/reports");
  await page.getByLabel("Include individual").check();
  for (const type of await page.getByRole("combobox", { name: "Report type" }).locator("option").allTextContents()) {
    await choose(page, "Report type", type);
    const popup = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Print / Save PDF" }).click();
    const printed = await popup;
    await printed.emulateMedia({ media: "print" });
    // Printable width with 12 mm margins: A4 703 px, Letter 725 px.
    for (const width of [703, 725]) {
      await printed.setViewportSize({ width, height: 1000 });
      expect(await printed.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${type} at ${width}px`).toBeLessThanOrEqual(0);
    }
    await printed.close();
  }
});
