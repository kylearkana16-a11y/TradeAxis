import { expect, test, type Page } from "@playwright/test";

/** Expected figures were read from docs/design/TradeAxis_UI_Preview_V13.html in the same state. */
const metrics = (page: Page) => page.locator("main .metric-val");
const ledger = (page: Page) => page.locator("main tbody tr");
const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const navigate = (page: Page, name: string) => page.locator("#sidebar").getByRole("link", { name, exact: true }).click();

/** Interactions made before hydration are discarded, so wait until React has attached to the page. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const el = document.querySelector("main button, main a");
    return el !== null && Object.keys(el).some((key) => key.startsWith("__reactProps"));
  });
}

async function addRecord(page: Page, account: string, type: string, amount: string, reference = "") {
  await page.getByRole("button", { name: "+ Add financial record" }).click();
  await page.getByLabel("Trading account").selectOption(account);
  await page.getByLabel("Record type / category").selectOption({ label: type });
  await page.getByLabel("Actual amount (USD)").fill(amount);
  await page.getByLabel("Reference / notes (optional)").fill(reference);
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(page.getByText("Financial record saved.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add financial record" })).toBeHidden();
}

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

test("prop firms list lifecycle details, filter, and link to accounts and entry", async ({ page }) => {
  await open(page, "/prop-firms");
  await expect(page.locator(".panel-head h2")).toHaveText(["Alpha Capital Group", "Equity Edge"]);
  await expect(page.locator(".account-row")).toHaveCount(4);
  await expect(metrics(page)).toHaveText(["$846.00", "$2,250.00", "+$1,503.00", "177.7%"]);

  // The failed challenge keeps its status and every fee it cost.
  await page.getByLabel("Date range").selectOption("all");
  await page.getByLabel("Account filter").selectOption("old");
  await expect(page.locator(".account-row")).toHaveCount(1);
  await expect(page.locator(".account-row")).toContainText("Breached");
  await expect(metrics(page)).toHaveText(["$498.00", "$0.00", "−$399.00", "-80.1%"]);
  await page.locator(".account-row").click();
  await expect(page).toHaveURL("/accounts/old");

  await navigate(page, "Prop Firms");
  await page.locator(".page-panel", { hasText: "Equity Edge" }).getByRole("button", { name: "+ Financial entry" }).click();
  await expect(page).toHaveURL("/finances");
  await expect(page.getByLabel("Trading account")).toHaveValue("edge");
});

test("finances filter by section, account and period", async ({ page }) => {
  await open(page, "/finances");
  for (const [name, count] of [["Prop ledger", 7], ["Pending payouts", 1], ["Personal transfers", 1], ["General expenses", 1]] as const) {
    await tab(page, name);
    await expect(ledger(page)).toHaveCount(count);
  }
  await tab(page, "Live account expenses");
  await expect(ledger(page)).toHaveText("No matching financial entries.");

  await tab(page, "Prop ledger");
  await page.getByLabel("Account filter").selectOption("old");
  await expect(ledger(page)).toHaveCount(2);
  await page.getByLabel("Date range").selectOption("all");
  await expect(ledger(page)).toHaveCount(3);
  await page.getByLabel("Account filter").selectOption("personal");
  await expect(metrics(page)).toHaveText(["$0.00", "$0.00", "$0.00", "N/A"]);
});

test("the form offers only the account's record types and rejects invalid amounts", async ({ page }) => {
  await open(page, "/finances");
  await page.getByRole("button", { name: "+ Add financial record" }).click();
  const types = page.getByLabel("Record type / category").locator("option");
  await expect(types).toHaveCount(9);
  await page.getByLabel("Trading account").selectOption("personal");
  await expect(types).toHaveCount(6);
  await expect(types.first()).toHaveText("Personal broker deposit");
  await page.getByLabel("Actual amount (USD)").fill("0");
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(page.getByRole("heading", { name: "Add financial record" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Add financial record" })).toBeHidden();
  await expect(ledger(page)).toHaveCount(7);
});

test("prop records update Finances, Prop Firms, Overview and the account once", async ({ page }) => {
  await open(page, "/finances");
  await addRecord(page, "acg", "Evaluation fee", "12.50", "Receipt 7");
  await expect(metrics(page)).toHaveText(["$1,257.50", "$2,250.00", "+$1,091.50", "86.8%"]);
  await expect(ledger(page).first()).toContainText("Receipt 7");

  // Neither a pending payout nor an operating cost is prop cash.
  await addRecord(page, "acg", "Payout pending (not received)", "400");
  await expect(ledger(page)).toHaveCount(2);
  await addRecord(page, "acg", "General operating expense", "60");
  await expect(ledger(page)).toHaveCount(2);
  await expect(metrics(page)).toHaveText(["$1,257.50", "$2,250.00", "+$1,091.50", "86.8%"]);

  await addRecord(page, "acg", "Refund received", "12.50");
  const totals = ["$1,257.50", "$2,250.00", "+$1,104.00", "87.8%"];
  await expect(metrics(page)).toHaveText(totals);

  await navigate(page, "Prop Firms");
  await expect(metrics(page)).toHaveText(totals);
  await navigate(page, "Overview");
  await expect(page.locator(".ov-finance-box .metric-val")).toHaveText(totals);
  await expect(page.getByRole("group", { name: /^Net P&L/ }).locator(".metric-val")).toHaveText("+$1,497.04");

  await page.reload();
  await hydrated(page);
  await page.getByLabel("Overview period").selectOption("all");
  await expect(page.locator(".ov-finance-box .metric-val")).toHaveText(totals);
  await open(page, "/accounts/acg?tab=cash");
  await expect(page.locator(".v7-metrics .metric-val")).toHaveText(["$161.50", "$2,250.00", "+$2,101.00", "1300.9%"]);
  await expect(page.locator(".account-summary .metric-val").last()).toHaveText("+$868.68");
});

test("an account page opens the form for that account and live cash stays separate", async ({ page }) => {
  await open(page, "/accounts/personal");
  await page.getByRole("button", { name: "+ Financial record" }).click();
  await expect(page).toHaveURL("/finances");
  await expect(page.getByLabel("Trading account")).toHaveValue("personal");
  await addRecord(page, "personal", "Personal broker withdrawal", "120");
  await expect(ledger(page).first()).toContainText("−$120.00");
  await addRecord(page, "personal", "Broker platform fee", "15");
  await expect(ledger(page)).toHaveCount(1);
  await expect(metrics(page)).toHaveText(["$1,245.00", "$2,250.00", "+$1,104.00", "88.7%"]);

  await navigate(page, "Overview");
  await page.getByLabel("Finance type").selectOption("live");
  await expect(page.locator(".ov-finance-box .metric-val")).toHaveText(["$500.00", "$120.00", "$15.00", "+$380.00"]);
});

test("a pending payout is marked received once, with its history, on every page", async ({ page }) => {
  await open(page, "/finances");
  await tab(page, "Pending payouts");
  await page.getByRole("button", { name: "Mark payout of $750.00 received" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(ledger(page)).toContainText("Pending");
  await page.getByRole("button", { name: "Mark payout of $750.00 received" }).click();
  await page.getByLabel("Received date").fill("2026-12-17");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByText("Enter a received date from 2026-12-18 to 2026-12-19.")).toBeVisible();
  await page.getByLabel("Received date").fill("2026-12-19");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByText("Payout marked received.")).toBeVisible();

  const totals = ["$1,245.00", "$3,000.00", "+$1,854.00", "148.9%"];
  await expect(metrics(page)).toHaveText(totals);
  await expect(ledger(page).first()).toContainText("2026-12-19");
  await expect(ledger(page).first()).toContainText("Pending since 2026-12-18");
  await tab(page, "Pending payouts");
  await expect(ledger(page)).toHaveText("No matching financial entries.");

  await page.reload();
  await page.getByLabel("Date range").selectOption("all");
  await expect(metrics(page)).toHaveText(totals);
  await navigate(page, "Prop Firms");
  await expect(metrics(page)).toHaveText(totals);
  await navigate(page, "Overview");
  await expect(page.locator(".ov-finance-box .metric-val")).toHaveText(totals);
  await open(page, "/accounts/acg?tab=cash");
  await expect(page.locator(".v7-metrics .metric-val")).toHaveText(["$149.00", "$3,000.00", "+$2,851.00", "1913.4%"]);
  await expect(page.getByRole("group", { name: /\$0\.00 pending, excluded/ })).toBeVisible();
  await expect(page.locator(".account-summary .metric-val").last()).toHaveText("+$868.68");
  await open(page, "/calendar/2026-12-18");
  await expect(page.locator("main")).not.toContainText("Pending since");
  await open(page, "/calendar/2026-12-19");
  await expect(page.locator("main")).toContainText("Pending since 2026-12-18");
});

test("a payout that was already recorded is linked, not counted twice", async ({ page }) => {
  await open(page, "/finances");
  const totals = ["$1,245.00", "$3,000.00", "+$1,854.00", "148.9%"];
  page.once("dialog", (d) => d.accept());
  await addRecord(page, "acg", "Payout received", "750", "Wire 12");
  await expect(metrics(page)).toHaveText(totals);
  await tab(page, "Pending payouts");
  await page.getByRole("button", { name: "Mark payout of $750.00 received" }).click();
  await expect(page.getByLabel("Received cash").locator("option:checked")).toHaveText("Already recorded on 2026-12-19 · Wire 12");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(metrics(page)).toHaveText(totals);
  await expect(ledger(page).filter({ hasText: "Pending since 2026-12-18" })).toHaveCount(1);
  await tab(page, "Pending payouts");
  await expect(ledger(page)).toHaveText("No matching financial entries.");
});

test("mobile layouts do not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/prop-firms", "/finances"]) {
    await open(page, path);
    if (path === "/finances") await page.getByRole("button", { name: "+ Add financial record" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(390);
  }
});
