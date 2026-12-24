import { expect, test, type Page } from "@playwright/test";
import { hydrated, open } from "./hydrated";

/** Expected figures were read from docs/design/TradeAxis_UI_Preview_V13.html in the same state. */
const metrics = (page: Page) => page.locator("main .metric-val");
const ledger = (page: Page) => page.locator("main tbody tr");
const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const navigate = (page: Page, name: string) => page.locator("#sidebar").getByRole("link", { name, exact: true }).click();

async function addGeneral(page: Page, values: { category?: string; description?: string; amount: string; status?: string; date?: string; account?: string; repeats?: string; currency?: string }) {
  await page.getByRole("button", { name: "+ Add financial record" }).click();
  await page.getByLabel("Record scope").selectOption("general");
  await page.getByLabel("Category", { exact: true }).selectOption(values.category ?? "FX Replay");
  await page.getByLabel("Description").fill(values.description ?? "");
  await page.getByLabel("Actual amount").fill(values.amount);
  if (values.status) await page.getByLabel("Payment status").selectOption(values.status);
  if (values.date) await page.getByLabel("Paid, received or due date").fill(values.date);
  if (values.account) await page.getByLabel("Linked account (optional)").selectOption(values.account);
  if (values.repeats) await page.getByLabel("Repeats").selectOption(values.repeats);
  if (values.currency) await page.getByLabel("Transaction currency").selectOption(values.currency);
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(page.getByText("Financial record saved.")).toBeVisible();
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

  await tab(page, "Prop Firms");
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
  await expect(types).toHaveCount(8);
  await page.getByLabel("Trading account").selectOption("personal");
  await expect(types).toHaveCount(5);
  await expect(types.first()).toHaveText("Personal broker deposit");
  await page.getByLabel("Actual amount (USD)").fill("0");
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(page.getByRole("heading", { name: "Add financial record" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Add financial record" })).toBeHidden();
  await expect(ledger(page)).toHaveCount(10);
});

test("the three finance scopes keep their totals apart", async ({ page }) => {
  await open(page, "/finances");
  await expect(metrics(page)).toHaveText(["$875.00", "$2,250.00", "+$1,474.00", "168.5%"]);
  await tab(page, "Prop Firms");
  await expect(metrics(page)).toHaveText(["$846.00", "$2,250.00", "+$1,503.00", "177.7%"]);
  await tab(page, "Live Trading");
  await expect(metrics(page)).toHaveText(["$500.00", "$0.00", "+$500.00", "+$2,282.74"]);
  await tab(page, "General Expenses");
  await expect(metrics(page)).toHaveText(["$29.00", "$0.00", "$0.00", "$0.00"]);
  await expect(ledger(page)).toHaveCount(1);
});

test("a general expense is created, edited and deleted without an account", async ({ page }) => {
  await open(page, "/finances");
  await addGeneral(page, { amount: "100", description: "Annual plan", repeats: "month", date: "2026-12-10" });
  await expect(page.getByRole("button", { name: "General Expenses", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(metrics(page).first()).toHaveText("$129.00");
  const row = page.getByRole("row", { name: /2026-12-10/ });
  await expect(row).toContainText("Annual plan");
  await expect(row).toContainText("General");
  // The reminder is listed apart and is not a payment.
  await expect(page.getByRole("row", { name: /2027-01-10/ })).toContainText("$100.00");
  await tab(page, "All Finances");
  await expect(metrics(page)).toHaveText(["$1,374.00", "$2,250.00", "+$975.00", "71.0%"]);
  await page.getByLabel("Account filter").selectOption("acg");
  await expect(metrics(page).first()).toHaveText("$149.00");
  await page.getByLabel("Account filter").selectOption("all");

  await page.getByRole("button", { name: "Edit FX Replay of 2026-12-10" }).click();
  await expect(page.getByRole("heading", { name: "Edit financial record" })).toBeVisible();
  await page.getByLabel("Actual amount").fill("150");
  await page.getByLabel("Deductibility review").selectOption("potential");
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(metrics(page)).toHaveText(["$179.00", "$0.00", "$0.00", "$150.00"]);
  await page.reload();
  await hydrated(page);
  await page.getByLabel("Date range").selectOption("all");
  await expect(metrics(page).first()).toHaveText("$1,424.00");

  await page.getByRole("button", { name: "View FX Replay of 2026-12-10" }).click();
  await expect(page.getByRole("dialog").getByText("Deductible", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close detail" }).click();

  await page.getByRole("button", { name: "Delete FX Replay of 2026-12-10" }).click();
  const remove = page.getByRole("button", { name: "Delete record" });
  await page.getByLabel("Enter this text exactly to confirm").fill("DELETE FX Replay");
  await expect(remove).toBeDisabled();
  await page.getByLabel("Enter this text exactly to confirm").fill("DELETE FX Replay 150.00");
  await remove.click();
  await expect(page.getByText("Financial record deleted.")).toBeVisible();
  await expect(metrics(page).first()).toHaveText("$1,274.00");
  await expect(page.getByRole("heading", { name: "Upcoming recurring expenses" })).toHaveCount(0);
});

test("unpaid and foreign amounts are listed but never counted, and a reminder fills the form", async ({ page }) => {
  await open(page, "/finances");
  await addGeneral(page, { amount: "900", status: "Unpaid", date: "2027-01-05" });
  await expect(ledger(page)).toHaveCount(1);
  await expect(metrics(page)).toHaveText(["$29.00", "$0.00", "$900.00", "$0.00"]);
  await addGeneral(page, { amount: "5000", currency: "PHP", category: "Internet expenses" });
  await expect(metrics(page).first()).toHaveText("$29.00");
  await expect(page.locator("main")).toContainText("1 record in another currency is listed below");
  await expect(ledger(page).first()).toContainText("−₱5,000.00");

  await addGeneral(page, { amount: "12", category: "TradingView", repeats: "month", date: "2026-11-15" });
  await page.getByRole("button", { name: "Record payment of TradingView" }).click();
  await expect(page.getByLabel("Actual amount")).toHaveValue("12");
  await expect(page.getByLabel("Paid, received or due date")).toHaveValue("2026-12-15");
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(metrics(page).first()).toHaveText("$53.00");
  await expect(page.getByRole("row", { name: /2027-01-15/ })).toContainText("TradingView");
});

test("a sample record can be corrected and deleted for good", async ({ page }) => {
  await open(page, "/finances");
  await page.getByRole("button", { name: "Edit Reset fee of 2026-12-04" }).click();
  await page.getByLabel("Actual amount (USD)").fill("199");
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(metrics(page).first()).toHaveText("$1,345.00");
  await page.getByRole("button", { name: "Delete Reset fee of 2026-12-04" }).click();
  await page.getByLabel("Enter this text exactly to confirm").fill("DELETE Reset fee 199.00");
  await page.getByRole("button", { name: "Delete record" }).click();
  await expect(metrics(page).first()).toHaveText("$1,146.00");
  await open(page, "/prop-firms");
  await page.getByLabel("Date range").selectOption("all");
  await expect(metrics(page).first()).toHaveText("$1,146.00");
});

test("prop records update Finances, Prop Firms, Overview and the account once", async ({ page }) => {
  await open(page, "/finances");
  await addRecord(page, "acg", "Evaluation fee", "12.50", "Receipt 7");
  await expect(metrics(page)).toHaveText(["$1,257.50", "$2,250.00", "+$1,091.50", "86.8%"]);
  await expect(ledger(page).first()).toContainText("Receipt 7");

  // Neither a pending payout nor an operating cost is prop cash.
  await addRecord(page, "acg", "Payout pending (not received)", "400");
  await expect(ledger(page)).toHaveCount(2);
  await addGeneral(page, { amount: "60", account: "acg" });
  await expect(ledger(page)).toHaveCount(2);
  await tab(page, "Prop Firms");
  await expect(metrics(page)).toHaveText(["$1,257.50", "$2,250.00", "+$1,091.50", "86.8%"]);

  await addRecord(page, "acg", "Refund received", "12.50");
  const totals = ["$1,257.50", "$2,250.00", "+$1,104.00", "87.8%"];
  await expect(metrics(page)).toHaveText(totals);

  await navigate(page, "Prop Firms");
  // The Prop Firms tab of Finances shows the same totals, so the heading tells the two pages apart.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prop firms");
  await expect(metrics(page)).toHaveText(totals);
  await navigate(page, "Overview");
  // The whole business also counts the two general expenses: $29 and $60.
  await expect(page.locator(".ov-finance-box .metric-val")).toHaveText(["$1,346.50", "$2,250.00", "+$1,015.00", "75.4%"]);
  await page.getByLabel("Finance type").selectOption("prop");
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
  await expect(metrics(page)).toHaveText(["$500.00", "$120.00", "+$380.00", "+$2,282.74"]);
  await tab(page, "Prop Firms");
  await expect(metrics(page)).toHaveText(["$1,245.00", "$2,250.00", "+$1,104.00", "88.7%"]);

  await navigate(page, "Overview");
  await page.getByLabel("Finance type").selectOption("live");
  await expect(page.locator(".ov-finance-box .metric-val")).toHaveText(["$500.00", "$120.00", "+$380.00", "+$2,282.74"]);
});

test("a pending payout is marked received once, with its history, on every page", async ({ page }) => {
  await open(page, "/finances");
  await tab(page, "Pending payouts");
  await page.getByRole("button", { name: "Record payment for payout of $750.00" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(ledger(page)).toContainText("Pending");
  await page.getByRole("button", { name: "Record payment for payout of $750.00" }).click();
  await page.getByLabel("Received date").fill("2026-12-17");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByText("Enter a received date from 2026-12-18 to 2026-12-19.")).toBeVisible();
  await page.getByLabel("Received date").fill("2026-12-19");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByText("Payout fully received.")).toBeVisible();

  const totals = ["$1,245.00", "$3,000.00", "+$1,854.00", "148.9%"];
  await expect(metrics(page)).toHaveText(totals);
  await expect(ledger(page).first()).toContainText("2026-12-19");
  await expect(ledger(page).first()).toContainText("Pending since 2026-12-18");
  await tab(page, "Pending payouts");
  await expect(ledger(page)).toHaveText("No matching financial entries.");

  await page.reload();
  await hydrated(page);
  await tab(page, "Prop Firms");
  await page.getByLabel("Date range").selectOption("all");
  await expect(metrics(page)).toHaveText(totals);
  await navigate(page, "Prop Firms");
  await expect(metrics(page)).toHaveText(totals);
  await navigate(page, "Overview");
  await page.getByLabel("Finance type").selectOption("prop");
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
  await page.getByRole("button", { name: "Record payment for payout of $750.00" }).click();
  await expect(page.getByLabel("Received cash").locator("option:checked")).toHaveText("Already recorded on 2026-12-19 · $750.00 · Wire 12");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(metrics(page)).toHaveText(totals);
  await expect(ledger(page).filter({ hasText: "Pending since 2026-12-18" })).toHaveCount(1);
  await tab(page, "Pending payouts");
  await expect(ledger(page)).toHaveText("No matching financial entries.");
});

test("a payout is received in parts, a recording error is reversed, and returned money counts on its own date", async ({ page }) => {
  await open(page, "/finances");
  await tab(page, "Pending payouts");
  await page.getByRole("button", { name: "Record payment for payout of $750.00" }).click();
  await page.getByLabel("Received amount").fill("800");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByText("This is more than the outstanding $750.00. An overpayment needs its own reconciliation.")).toBeVisible();
  await page.getByLabel("Received amount").fill("500");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByText("Payment recorded.")).toBeVisible();
  // $500 of $750 received: $250 stays pending and out of received cash.
  await tab(page, "Pending payouts");
  await expect(ledger(page)).toHaveCount(1);
  await expect(ledger(page).first()).toContainText("Partially Received");
  await expect(ledger(page).first()).toContainText("Outstanding of $750.00 requested");
  await page.getByRole("button", { name: /^View Payout of / }).click();
  const drawer = page.getByRole("dialog", { name: "Payout settlement" });
  await expect(drawer).toContainText("Requested payout$750.00");
  await expect(drawer).toContainText("Total received$500.00");
  await expect(drawer).toContainText("Outstanding$250.00");
  await drawer.getByRole("button", { name: "Reverse receipt of $500.00 received 2026-12-19" }).click();
  await drawer.getByRole("button", { name: "Confirm reversal of $500.00" }).click();
  await expect(drawer.getByRole("alert")).toContainText("Enter the reason for the reversal");
  await drawer.getByLabel("Reason").fill("Entered on the wrong payout");
  await drawer.getByRole("button", { name: "Confirm reversal of $500.00" }).click();
  await expect(page.getByText("Receipt reversed.")).toBeVisible();
  await tab(page, "Pending payouts");
  await expect(ledger(page).first()).toContainText("$750.00");
  await expect(ledger(page).first()).not.toContainText("Partially");

  // Received in full, then returned the same day: the receipt stays, the reversal cancels it.
  await page.getByRole("button", { name: "Record payment for payout of $750.00" }).click();
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByText("Payout fully received.")).toBeVisible();
  await page.getByRole("button", { name: /^View Payout of 2026-12-19/ }).first().click();
  await drawer.getByRole("button", { name: "Reverse receipt of $750.00 received 2026-12-19" }).click();
  await drawer.getByLabel("Reversal type").selectOption("returned");
  await drawer.getByLabel("Reason").fill("Chargeback");
  await drawer.getByRole("button", { name: "Confirm reversal of $750.00" }).click();
  await expect(page.getByText("Receipt reversed.")).toBeVisible();
  await expect(ledger(page).filter({ hasText: "Payout reversal" })).toContainText("Chargeback");
  await page.reload();
  await hydrated(page);
  await tab(page, "Pending payouts");
  await expect(ledger(page).first()).toContainText("$750.00");
});

test("mobile layouts do not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/prop-firms", "/finances"]) {
    await open(page, path);
    if (path === "/finances") await page.getByRole("button", { name: "+ Add financial record" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(390);
  }
});
