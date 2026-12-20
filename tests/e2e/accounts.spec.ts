import { expect, test, type Page } from "@playwright/test";
import { open } from "./hydrated";

/** Expected figures were read from docs/design/TradeAxis_UI_Preview_V13.html in the same state. */
const main = (page: Page) => page.locator("main");
const rows = (page: Page) => page.locator(".account-list .account-row");
const summary = (page: Page) => page.locator(".account-summary .metric-val");
const section = (page: Page, name: string) => page.getByRole("group", { name: "Account sections" }).getByRole("button", { name });

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && new URL(r.url()).hostname !== "localhost") problems.push(`external request: ${r.url()}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

test("tabs filter the account list", async ({ page }) => {
  await open(page, "/accounts");
  await expect(rows(page)).toHaveCount(5);
  await page.getByRole("button", { name: "Prop firm accounts (4)" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(page.locator(".account-group-title")).toHaveText(["Alpha Capital Group", "Equity Edge"]);
  await page.getByRole("button", { name: "Live trading accounts (1)" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Personal Live");
});

test("accounts open full-page details from Prop Firms and the list", async ({ page }) => {
  await open(page, "/prop-firms");
  await page.locator(".account-row", { hasText: "Alpha Pro 50K" }).first().click();
  await expect(page).toHaveURL("/accounts/acg");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Alpha Pro 50K");
  await expect(page.locator(".breadcrumb")).toHaveText("Accounts / Alpha Pro 50K");
  await page.getByRole("link", { name: "‹ All accounts" }).click();
  await expect(page).toHaveURL("/accounts");
  await rows(page).nth(2).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/accounts/personal");
  await page.goBack();
  await expect(page).toHaveURL("/accounts");
});

test("details show one account's metrics, charts, trades and finances", async ({ page }) => {
  await open(page, "/accounts/acg");
  await expect(summary(page)).toHaveText(["$52,040.00", "$51,840.00", "−$200.00", "+$868.68"]);
  const headline = page.locator(".chart-summary strong");
  for (const [mode, value] of [["Growth", "+1.73%"], ["Balance", "$52,040.00"], ["Equity", "N/A"], ["Margin", "N/A"], ["Profit", "+$868.68"]]) {
    await page.getByRole("button", { name: mode, exact: true }).click();
    await expect(headline).toHaveText(value);
    // Without broker snapshots the chart explains itself and draws nothing.
    await expect(page.getByText(/^Needs recorded .* from a broker connection\.$/)).toHaveCount(value === "N/A" ? 1 : 0);
  }
  await page.getByLabel("Date range").selectOption("all");
  await expect(summary(page).last()).toHaveText("+$1,088.68");

  await page.getByRole("button", { name: "Account finances" }).click();
  await expect(page.locator(".v7-metrics .metric-val")).toHaveCount(4);
  await expect(page).toHaveURL("/accounts/acg?tab=cash");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Account financial records" })).toBeVisible();
  await expect(page.locator(".v7-metrics .metric-val")).toHaveText(["$149.00", "$2,250.00", "+$2,101.00", "1410.1%"]);

  await section(page, "Trade history").click();
  await expect(main(page).locator("tbody tr")).toHaveCount(12);
  for (const name of ["Open Positions", "Pending Orders", "Exposure"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(main(page)).toContainText("Unavailable. Needs ");
  }
  await section(page, "Connection").click();
  await expect(main(page)).toContainText("Not connected");
});

test("account details switch between information, statistics and general facts", async ({ page }) => {
  await open(page, "/accounts/acg");
  const panel = page.getByTestId("account-information");
  const tab = (name: string) => panel.getByRole("button", { name, exact: true }).click();
  await expect(panel).toContainText("+1.73%");
  await expect(panel).toContainText("2026-12-18 17:30 PHT");
  await tab("Statistics");
  await expect(panel.locator(".stat-line", { hasText: "Closed trades" })).toContainText("12");
  await expect(panel.locator(".stat-line", { hasText: "Sharpe" })).toContainText("N/A. Needs at least 20 trading days.");
  await tab("General");
  await expect(panel.locator(".stat-line", { hasText: "Sync status" })).toContainText("Not connected");
  await expect(panel.locator(".stat-line", { hasText: "Leverage" })).toContainText("Not recorded");
  await expect(panel.locator(".stat-line", { hasText: "Trading since" })).toContainText("November 23, 2026");
});

test("periods compare matched spans, and a custom range can be added", async ({ page }) => {
  await open(page, "/accounts/acg");
  const table = page.getByTestId("period-performance");
  const row = (name: string) => table.getByRole("row").filter({ hasText: name });
  await expect(table.locator("tbody tr")).toHaveCount(6);
  await expect(row("This month")).toContainText("+$868.68");
  await expect(row("This month")).toContainText("Last month to the same date");
  await expect(row("All time")).toContainText("+$1,088.68");
  await table.getByLabel("Custom period start").fill("2026-12-10");
  await table.getByLabel("Custom period end").fill("2026-12-01");
  await expect(table.getByRole("alert")).toBeVisible();
  await table.getByLabel("Custom period start").fill("2026-12-01");
  await table.getByLabel("Custom period end").fill("2026-12-04");
  await expect(row("Custom range")).toContainText("The same number of days before");
});

test("several strategies can be assigned and the choice persists", async ({ page }) => {
  await open(page, "/accounts/old");
  const planned = page.locator(".strategy-assigned-row").first();
  await page.getByRole("button", { name: "Edit assignments" }).click();
  for (const box of await page.locator(".strategy-check input").all()) await box.check();
  await page.getByRole("button", { name: "Save assignments" }).click();
  await expect(planned.getByRole("button")).toHaveCount(3);
  await page.reload();
  await expect(planned.getByRole("button")).toHaveCount(3);
  // Assignment is a plan: it must not attribute any trade.
  await expect(summary(page).last()).toHaveText("$0.00");

  await page.getByRole("button", { name: "Edit assignments" }).click();
  for (const box of await page.locator(".strategy-check input").all()) await box.uncheck();
  await page.getByRole("button", { name: "Save assignments" }).click();
  await expect(planned).toHaveText("No planned strategy assigned.");
});

test("adding a connection records a manual account, its fee and its strategies", async ({ page }) => {
  await open(page, "/accounts");
  await page.getByRole("link", { name: "+ Connect account" }).click();
  await expect(page).toHaveURL("/accounts/connections");
  await page.getByRole("button", { name: "+ Add connection" }).click();
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  const save = page.getByRole("button", { name: "Save account and financial records" });

  await page.getByLabel("Prop firm or broker name").fill("Sample Prop Firm");
  await page.getByLabel("Account name / plan").fill("Sample 10K");
  await page.getByLabel("MT5 account number").fill("87041026");
  await page.getByLabel("Exact broker server").fill("ACG-Demo (sample)");
  await save.click();
  await expect(page.getByText("Complete account details")).toBeVisible();
  await page.getByLabel("Nominal account size (USD)").fill("10000");
  await page.getByLabel("Amount actually paid (USD)").fill("99.50");
  await save.click();
  await expect(page.getByText("A matching MT5 account number and server already exists.")).toBeVisible();

  await page.getByLabel("MT5 account number").fill("12345678");
  await page.locator(".strategy-check input").nth(0).check();
  await page.locator(".strategy-check input").nth(1).check();
  await save.click();
  await expect(page.getByText("Initial financial records recorded. Saved in this browser.")).toBeVisible();
  await expect(page.locator(".connection-card")).toHaveCount(6);

  await page.locator(".connection-card").last().getByRole("button", { name: "Overview ›" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sample 10K");
  await page.reload();
  await expect(summary(page)).toHaveText(["—", "—", "—", "$0.00"]);
  await expect(page.locator(".strategy-assigned-row").first().getByRole("button")).toHaveCount(2);
  await page.getByRole("button", { name: "Account finances" }).click();
  await expect(page.locator(".v7-metrics .metric-val")).toHaveText(["$99.50", "$0.00", "−$99.50", "-100.0%"]);
});

test("a live connection records its deposit as a transfer", async ({ page }) => {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "+ Add connection" }).click();
  // A value left in a field that is then hidden must not block saving.
  await page.getByLabel("Nominal account size (USD)").fill("0");
  await page.getByLabel("Account type").selectOption("live");
  await expect(page.getByLabel("Nominal account size (USD)")).toBeHidden();
  await page.getByLabel("Prop firm or broker name").fill("Sample Broker");
  await page.getByLabel("Account name / plan").fill("Sample live");
  await page.getByLabel("MT5 account number").fill("23456789");
  await page.getByLabel("Exact broker server").fill("Sample-Live");
  await page.getByLabel("Actual initial broker deposit").fill("250");
  await page.getByRole("button", { name: "Save account and financial records" }).click();
  await page.locator(".connection-card").last().getByRole("button", { name: "Overview ›" }).click();
  await page.getByRole("button", { name: "Account finances" }).click();
  await expect(page.locator(".v7-metrics .metric-val")).toHaveText(["$250.00", "$0.00", "$0.00", "+$250.00"]);
  await expect(summary(page).last()).toHaveText("$0.00");
});

test("an unknown account shows a clear message", async ({ page }) => {
  await page.goto("/accounts/missing");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Account not found");
});

test("mobile layouts do not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/accounts", "/accounts/acg", "/accounts/acg?tab=cash", "/accounts/connections"]) {
    await open(page, path);
    if (path.endsWith("connections")) await page.getByRole("button", { name: "+ Add connection" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(390);
  }
});
