import { expect, test, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";
import { open } from "../e2e/hydrated";

/**
 * P2G-R payout settlement under EUR, PHP and USD reporting, signed in to a personal build against the disposable local stack only. The
 * name starts with "zz" so it runs after the acceptance spec, on an empty workspace whose reporting currency is USD.
 *
 * A USD payout is requested, received and checked in USD whatever the reporting currency; converted amounts are display only, each
 * receipt at the rate of its own received date. Before the fix the settlement form and drawer printed the native USD amounts with the
 * reporting currency's symbol ("€1,000.00" for USD 1,000) and offered converted ledger cash for linking.
 * Hand calculation: request USD 1,000 on d05 at 0.80 = EUR 800; receipts USD 600 on d12 at 0.80 = EUR 480 and USD 400 on d19 at 0.90 =
 * EUR 360, received EUR 840; PHP 600 × 57 + 400 × 58 = 57,400; USD 1,000.
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const FIRM = "Payout FX Capital";
const ACCOUNT = "Payout FX USD";
const SOURCE = "Payout FX rate sheet";

/** Two calendar months back: in the past, and clear of the acceptance spec's rate dates (the previous month). */
const now = new Date();
const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
const YM = `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}`;
const day = (d: number) => `${YM}-${String(d).padStart(2, "0")}`;
const D = { d01: day(1), d05: day(5), d12: day(12), d19: day(19) };
const RATES: [string, string, string][] = [
  ["EUR", D.d05, "0.80"], ["EUR", D.d12, "0.80"], ["EUR", D.d19, "0.90"],
  ["PHP", D.d05, "56"], ["PHP", D.d12, "57"], ["PHP", D.d19, "58"],
];

test.describe.configure({ mode: "serial", timeout: 240_000 });

let page: Page;
const ids: Record<string, string> = {};

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await open(page, "/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
});
test.afterAll(async () => {
  await page.context().close();
});

/** Runs SQL as the administrator of the disposable CI database. Never the official project. */
async function sql<T extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("The readback needs the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    return (await db.query(text, values)).rows as T[];
  } finally {
    await db.end();
  }
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const value = (name: string) => page.getByRole("group", { name: new RegExp(`^${esc(name)}: `) }).first().locator(".metric-val");
const status = (text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
const settleForm = () => page.locator(".form-block").filter({ has: page.getByRole("heading", { name: "Record payment" }) });
const drawer = () => page.getByRole("dialog", { name: "Payout settlement" });
async function choose(select: Locator, text: string) {
  const option = await select.locator("option", { hasText: text }).first().getAttribute("value");
  if (option === null) throw new Error(`No option ${text}`);
  await select.selectOption(option);
}

/** The payout and its receipts as saved: native amounts and dates, never converted. */
const saved = async () => ({
  payout: await sql("SELECT amount::text, currency, entry_date::text AS date, \"group\" AS kind FROM app.ledger_entries WHERE id = $1", [ids.payout]),
  receipts: await sql(
    "SELECT amount::text, received_date::text, receipt_entry_id, reversal_kind, reversal_date::text FROM app.payout_settlements WHERE pending_entry_id = $1 ORDER BY received_date",
    [ids.payout],
  ),
});

async function reportIn(currency: string) {
  await open(page, "/settings?tab=workspace");
  const select = page.getByLabel("Reporting currency", { exact: true });
  if ((await select.inputValue()) === currency) return;
  await select.selectOption(currency);
  await page.getByRole("button", { name: "Save reporting currency" }).click();
  await expect(status(`Saved. Totals are now shown in ${currency}.`)).toBeVisible();
  expect((await sql<{ c: string }>("SELECT base_currency AS c FROM app.workspaces"))[0].c).toBe(currency);
}

async function finances(tab: "Prop firm cash" | "Pending payouts" = "Prop firm cash") {
  await open(page, "/finances");
  await page.getByLabel("Date range", { exact: true }).selectOption("all");
  await page.getByRole("group", { name: "Finance scope" }).getByRole("button", { name: "Prop Firms", exact: true }).click();
  if (tab === "Pending payouts") await page.getByRole("group", { name: "Financial record type" }).getByRole("button", { name: "Pending payouts" }).click();
}

async function openDrawer() {
  await finances();
  await page.getByRole("button", { name: new RegExp(`^View .+ of ${esc(D.d12)}$`) }).first().click();
  await expect(drawer()).toBeVisible();
}

/** The drawer always shows the payout in USD, whatever the reporting currency. */
async function expectNativeDrawer(received: string, outstanding: string) {
  await expect(drawer()).toContainText("Requested payout$1,000.00");
  await expect(drawer()).toContainText(`Total received${received}`);
  await expect(drawer()).toContainText(`Outstanding${outstanding}`);
  await expect(drawer()).toContainText("CurrencyUSD");
  await expect(drawer()).not.toContainText(/€|₱/);
}

test("setup: USD and PHP rates for three dates, a real USD prop account and a USD 1,000 pending payout", async () => {
  await open(page, "/settings?tab=workspace");
  const form = page.getByRole("form", { name: "Add exchange rate" });
  for (const [quote, date, rate] of RATES) {
    await form.getByLabel("Original currency").selectOption("USD");
    await form.getByLabel("Quote / reporting currency").selectOption(quote);
    await form.getByLabel("Effective date").fill(date);
    await form.getByLabel("Exchange rate", { exact: true }).fill(rate);
    await form.getByLabel("Source", { exact: true }).fill(SOURCE);
    await form.getByRole("button", { name: "Save exchange rate" }).click();
    await expect(form.getByRole("alert")).toHaveText(`Rate saved: 1 USD = ${rate} ${quote} on ${date}. Every view was converted again.`);
  }
  expect((await sql("SELECT id FROM app.exchange_rates WHERE source = $1 AND superseded_at IS NULL", [SOURCE])).length).toBe(6);

  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByLabel("Prop firm or broker name").fill(FIRM);
  await page.getByLabel("Account name / plan").fill(ACCOUNT);
  await page.getByLabel("MT5 account number").fill("92000001");
  await page.getByLabel("Exact broker server").fill("PayoutFX-Server");
  await page.getByLabel("Setup / payment date").fill(D.d01);
  await page.getByLabel(/^Nominal account size/).fill("50000");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(status("manual / not connected")).toBeVisible();

  await open(page, "/finances");
  await page.getByRole("button", { name: "Add financial record" }).click();
  await page.getByLabel("Record scope").selectOption("account");
  await choose(page.getByLabel("Trading account"), ACCOUNT);
  await page.getByLabel("Record type / category").selectOption({ label: "Payout pending (not received)" });
  await page.getByLabel("Actual amount (USD)").fill("1000");
  await page.getByLabel("Paid / received date").fill(D.d05);
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(status("Financial record saved.")).toBeVisible();
  ids.payout = (await sql<{ id: string }>("SELECT id FROM app.ledger_entries WHERE \"group\" = 'pending'"))[0].id;
  expect((await saved()).payout).toEqual([{ amount: "1000.00", currency: "USD", date: D.d05, kind: "pending" }]);
});

test("EUR: the form settles in USD; USD 600 received, USD 500 refused as overpayment, the remaining USD 400 received", async () => {
  await reportIn("EUR");
  await finances("Pending payouts");
  // The table shows the display equivalent: 1,000 × 0.80 = EUR 800.
  await page.getByRole("button", { name: "Record payment for payout of €800.00" }).click();
  await expect(settleForm()).toContainText("requested $1,000.00 · outstanding $1,000.00");
  await expect(settleForm()).toContainText(
    `Settled in USD: enter the amount received in USD. Reporting equivalent of the request: €800.00 at the ${D.d05} rate, for information only.`,
  );
  await expect(settleForm().getByLabel("Received amount (USD)")).toHaveValue("1000.00");
  await expect(settleForm()).toContainText("Up to the outstanding $1,000.00.");
  await settleForm().getByLabel("Received amount (USD)").fill("600");
  await settleForm().getByLabel("Received date").fill(D.d12);
  await settleForm().getByRole("button", { name: "Confirm received" }).click();
  await expect(status("Payment recorded.")).toBeVisible();
  expect(await saved()).toEqual({
    payout: [{ amount: "1000.00", currency: "USD", date: D.d05, kind: "pending" }],
    receipts: [{ amount: "600.00", received_date: D.d12, receipt_entry_id: null, reversal_kind: null, reversal_date: null }],
  });
  // Converted received: 600 × 0.80 (rate of the 12th) = EUR 480.
  await expect(value("Payouts received")).toHaveText("€480.00");

  await finances("Pending payouts");
  await expect(page.locator("main tbody tr").first()).toContainText("Partially Received");
  await page.getByRole("button", { name: /^Record payment for payout of / }).click();
  await expect(settleForm()).toContainText("requested $1,000.00 · outstanding $400.00");
  await expect(settleForm().getByLabel("Received amount (USD)")).toHaveValue("400.00");
  // USD 500 is above the native USD 400 (EUR 320 converted is never what is checked).
  await settleForm().getByLabel("Received amount (USD)").fill("500");
  await settleForm().getByLabel("Received date").fill(D.d19);
  await settleForm().getByRole("button", { name: "Confirm received" }).click();
  await expect(settleForm().getByRole("alert")).toHaveText("This is more than the outstanding $400.00. An overpayment needs its own reconciliation.");
  expect((await saved()).receipts).toHaveLength(1);
  await settleForm().getByLabel("Received amount (USD)").fill("400");
  await settleForm().getByRole("button", { name: "Confirm received" }).click();
  await expect(status("Payout fully received.")).toBeVisible();
  expect((await saved()).receipts.map((r) => [r.amount, r.received_date])).toEqual([["600.00", D.d12], ["400.00", D.d19]]);
  // Each receipt at its own date: 480 + 400 × 0.90 = 480 + 360 = EUR 840, not 1,000 × 0.80 = 800.
  await expect(value("Payouts received")).toHaveText("€840.00");

  await openDrawer();
  await expectNativeDrawer("$1,000.00", "$0.00");
  await expect(drawer().getByRole("list", { name: "Receipt history" })).toContainText(`$600.00 · ${D.d12}`);
  await expect(drawer().getByRole("list", { name: "Receipt history" })).toContainText(`$400.00 · ${D.d19}`);
});

test("PHP and USD: converted totals follow each receipt's date; the native payout and receipts never change", async () => {
  const before = await saved();
  await reportIn("PHP");
  await finances();
  // 600 × 57 + 400 × 58 = 34,200 + 23,200 = PHP 57,400.
  await expect(value("Payouts received")).toHaveText("₱57,400.00");
  await openDrawer();
  await expectNativeDrawer("$1,000.00", "$0.00");
  expect(await saved()).toEqual(before);

  await reportIn("USD");
  await finances();
  await expect(value("Payouts received")).toHaveText("$1,000.00");
  expect(await saved()).toEqual(before);
});

test("EUR reversals keep their treatment: a recording error never counts, a return counts on its own date at its own rate", async () => {
  await reportIn("EUR");
  await openDrawer();
  await drawer().getByRole("button", { name: `Reverse receipt of $400.00 received ${D.d19}` }).click();
  await drawer().getByLabel("Reason").fill("Entered twice");
  await drawer().getByRole("button", { name: "Confirm reversal of $400.00" }).click();
  await expect(status("Receipt reversed.")).toBeVisible();
  // The USD 400 is outstanding again; received EUR 480 only.
  await finances();
  await expect(value("Payouts received")).toHaveText("€480.00");

  await openDrawer();
  await expectNativeDrawer("$600.00", "$400.00");
  await drawer().getByRole("button", { name: `Reverse receipt of $600.00 received ${D.d12}` }).click();
  await drawer().getByLabel("Reversal type").selectOption("returned");
  await drawer().getByLabel("Date the money went back").fill(D.d19);
  await drawer().getByLabel("Reason").fill("Chargeback");
  await drawer().getByRole("button", { name: "Confirm reversal of $600.00" }).click();
  await expect(status("Receipt reversed.")).toBeVisible();
  // The receipt stays on the 12th (+EUR 480); the return counts on the 19th: −600 × 0.90 = −EUR 540; net −EUR 60.
  await finances();
  await expect(value("Payouts received")).toHaveText("−€60.00");
  expect((await saved()).receipts.map((r) => [r.amount, r.received_date, r.reversal_kind, r.reversal_date])).toEqual([
    ["600.00", D.d12, "returned", D.d19],
    ["400.00", D.d19, "error", null],
  ]);
  expect((await saved()).payout).toEqual([{ amount: "1000.00", currency: "USD", date: D.d05, kind: "pending" }]);
});

test("clean-up: back to USD, the account with its payout and receipts, and the firm", async () => {
  await reportIn("USD");
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Delete ${ACCOUNT}` }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete account permanently?" });
  await confirm.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${ACCOUNT}`);
  await confirm.getByRole("button", { name: "Delete account" }).click();
  await expect(page.locator("#account-notice")).toContainText(`${ACCOUNT} was deleted.`);
  await open(page, "/prop-firms");
  await page.getByRole("button", { name: `Delete ${FIRM}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete firm" }).click();
  await page.reload();
  await expect(page.getByText("No prop firms yet.")).toBeVisible();
  // Rates are never deleted: the acceptance spec's 9 and these 6 stay. CI checks the counts.
  const [left] = await sql(
    "SELECT (SELECT count(*) FROM app.accounts)::int AS accounts, (SELECT count(*) FROM app.ledger_entries)::int AS ledger, (SELECT count(*) FROM app.payout_settlements)::int AS receipts, (SELECT count(*) FROM app.exchange_rates)::int AS rates, (SELECT base_currency FROM app.workspaces) AS currency",
  );
  expect(left).toEqual({ accounts: 0, ledger: 0, receipts: 0, rates: 15, currency: "USD" });
});
