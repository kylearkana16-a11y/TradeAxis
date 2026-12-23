import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";
import { open } from "../e2e/hydrated";
import { readPdf } from "./pdf-text";

/**
 * P2G-R authenticated acceptance: multi-currency, journal, Real/Demo and reports in a personal build, signed in, against the disposable
 * local stack only. The name starts with "z" so it runs after workspace-trading.spec.ts, whose two strategies it leaves alone.
 *
 * Every expected amount below was worked out by hand from the fixture (shown in the comments), never taken from the app's own functions.
 * Rounding: each record or trade is converted once, half away from zero to minor units; totals add the rounded values.
 * Records are entered through the pages; trades are synthetic fixtures written straight into this disposable database (`LOCAL_URL`),
 * because TradeAxis creates no trade by hand. Every value is also read back from the database, independently of the app.
 * Representative PDFs, the CSVs, the database readback and the timings are written to artifacts/acceptance (a CI artifact).
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const FIRM = "Acceptance Capital";
const BROKER = "Acceptance Broker";
const PROP = "Accept Prop EUR";
const LIVE = "Accept Live USD";
const DEMO = "Accept Demo USD";
const STRATEGY = "Acceptance Momentum";
const SOURCE = "Acceptance rate sheet";
const OUT = "artifacts/acceptance";

/** The previous calendar month, always in the past for the app's "not after today" checks, so every date is a historical one. */
const now = new Date();
const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const YEAR = first.getUTCFullYear();
const MONTH = first.getUTCMonth();
const YM = `${YEAR}-${String(MONTH + 1).padStart(2, "0")}`;
const day = (d: number) => `${YM}-${String(d).padStart(2, "0")}`;
const FIRST = day(1);
const LAST = day(new Date(Date.UTC(YEAR, MONTH + 1, 0)).getUTCDate());
const MONTH_SHORT = first.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
const D = { d03: day(3), d04: day(4), d09: day(9), d10: day(10), d16: day(16), d22: day(22) };

test.describe.configure({ mode: "serial", timeout: 300_000 });

let page: Page;
const ids: Record<string, string> = {};
const evidence: Record<string, unknown> = {};
const timings: { step: string; ms: number; browser?: Record<string, number> }[] = [];

const signIn = async () => {
  await open(page, "/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
};
test.beforeAll(async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const context = await browser.newContext({ acceptDownloads: true });
  // The report's own print window calls window.print(); the native dialog is not under test, the printed document is.
  await context.addInitScript(() => {
    window.print = () => undefined;
  });
  page = await context.newPage();
  await signIn();
});
test.afterAll(async () => {
  writeFileSync(`${OUT}/db-readback.json`, JSON.stringify(evidence, null, 2));
  writeFileSync(
    `${OUT}/performance.json`,
    JSON.stringify(
      {
        note: "Production build (next start) on a GitHub-hosted runner, one Playwright worker, local Supabase stack. Not comparable with the owner's PC.",
        environment: {
          runner: process.env.RUNNER_NAME ?? "local", os: `${os.type()} ${os.release()}`, cpus: os.cpus().length, cpu: os.cpus()[0]?.model,
          memoryGb: Math.round(os.totalmem() / 2 ** 30), node: process.version, browser: page.context().browser()?.version(),
        },
        timings,
      },
      null,
      2,
    ),
  );
  console.table(timings.map(({ step, ms }) => ({ step, ms })));
  await page.context().close();
});

/** Runs SQL as the administrator of the disposable CI database. Never the official project. */
async function sql<T extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("The acceptance readback needs the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    return (await db.query(text, values)).rows as T[];
  } finally {
    await db.end();
  }
}

/** Wall-clock time of one user action, until its result is on screen. */
async function timed<T>(step: string, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await run();
  timings.push({ step, ms: Math.round(performance.now() - start) });
  return result;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A metric card: a group named "Label: value. hint". */
const metric = (name: string, within: Page | Locator = page) => within.getByRole("group", { name: new RegExp(`^${esc(name)}: `) }).first();
const value = (name: string, within: Page | Locator = page) => metric(name, within).locator(".metric-val");
const status = (text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
const notice = () => page.locator(".conversion-notice");
async function choose(select: Locator, text: string | RegExp) {
  const option = await select.locator("option", { hasText: text }).first().getAttribute("value");
  if (option === null) throw new Error(`No option ${text}`);
  await select.selectOption(option);
}
const allTime = (label = "Date range") => page.getByLabel(label, { exact: true }).selectOption("all");
const settings = () => open(page, "/settings?tab=workspace");
const rateForm = () => page.getByRole("form", { name: "Add exchange rate" });
const correctionForm = () => page.getByRole("form", { name: "Correct exchange rate" });
const activeRates = async () => Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.exchange_rates WHERE superseded_at IS NULL"))[0].n);
const rateId = async (base: string, quote: string, date: string) =>
  (await sql<{ id: string }>("SELECT id FROM app.exchange_rates WHERE base_currency = $1 AND quote_currency = $2 AND rate_date = $3 AND superseded_at IS NULL", [base, quote, date]))[0]?.id;
const savedCurrency = async () => (await sql<{ c: string }>("SELECT base_currency AS c FROM app.workspaces"))[0].c;
/** Execution columns of a trade, to show that nothing but annotations ever changes them. */
const execution = async (id: string) =>
  (await sql("SELECT account_id, symbol, direction, trading_day::text, closed_at, recorded_net::text, commission::text, swap::text, voided_at FROM app.trades WHERE id = $1", [id]))[0];

async function addAccount(o: { label: string; live?: boolean; demo?: boolean; currency?: string; date: string; fee?: string; deposit?: string }) {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  if (o.live) await page.getByLabel("Account type").selectOption("live");
  await page.getByLabel("Prop firm or broker name").fill(o.live ? BROKER : FIRM);
  await page.getByLabel("Account name / plan").fill(o.label);
  await page.getByLabel("MT5 account number").fill(String(91000000 + Object.keys(ids).length));
  await page.getByLabel("Exact broker server").fill("Acceptance-Server");
  if (o.currency) await page.getByLabel("Account currency").selectOption(o.currency);
  await page.getByLabel("Setup / payment date").fill(o.date);
  if (o.live) {
    if (o.deposit) await page.getByLabel("Actual initial broker deposit (USD, optional)").fill(o.deposit);
  } else {
    await page.getByLabel(/^Nominal account size/).fill("50000");
    if (o.demo) {
      await page.getByLabel("Prop account stage").selectOption("Free Trial");
      await page.getByLabel("Environment", { exact: true }).selectOption("demo");
    }
    if (o.fee) await page.getByLabel("Amount actually paid (USD)").fill(o.fee);
  }
  await timed(`save account (${o.label})`, async () => {
    await page.getByRole("button", { name: "Save account" }).click();
    await expect(status("manual / not connected")).toBeVisible();
  });
  ids[o.label] = (await sql<{ id: string }>("SELECT id FROM app.accounts WHERE label = $1", [o.label]))[0].id;
}

async function addRate(base: string, date: string, rate: string, quote = "USD") {
  const form = rateForm();
  await form.getByLabel("Original currency").selectOption(base);
  await form.getByLabel("Quote / reporting currency").selectOption(quote);
  await form.getByLabel("Effective date").fill(date);
  await form.getByLabel("Exchange rate", { exact: true }).fill(rate);
  await form.getByLabel("Source", { exact: true }).fill(SOURCE);
  await form.getByLabel("Reference (optional)").fill(`Sheet ${date}`);
  await form.getByRole("button", { name: "Save exchange rate" }).click();
}

/** One synthetic trade closed at noon Manila time on `date`, in the account's own currency. */
async function seedTrade(account: string, date: string, net: string, risk: string | null, extra: { commission?: string; swap?: string; strategy?: boolean } = {}) {
  const [row] = await sql<{ id: string }>(
    `INSERT INTO app.trades (workspace_id, account_id, trading_day, closed_at, source_timezone, symbol, direction, recorded_net, initial_risk, commission, swap, strategy_id)
     SELECT a.workspace_id, a.id, $2::date, ($2 || 'T04:00:00Z')::timestamptz, 'Asia/Manila', 'XAUUSD', 'Buy', $3::numeric, $4::numeric, $5::numeric, $6::numeric,
            CASE WHEN $7 THEN (SELECT s.id FROM app.strategies s WHERE s.workspace_id = a.workspace_id AND s.name = $8) END
     FROM app.accounts a WHERE a.id = $1 RETURNING id`,
    [account, date, net, risk, extra.commission ?? null, extra.swap ?? null, Boolean(extra.strategy), STRATEGY],
  );
  return row.id;
}

async function addGeneral(o: { category: string; currency: string; amount: string; rate?: string }) {
  await open(page, "/finances");
  await page.getByRole("button", { name: "Add financial record" }).click();
  await page.getByLabel("Record scope").selectOption("general");
  await page.getByLabel("Category", { exact: true }).selectOption(o.category);
  await page.getByLabel("Description").fill(`Acceptance ${o.currency}`);
  await page.getByLabel("Transaction currency").selectOption(o.currency);
  await page.getByLabel("Actual amount", { exact: true }).fill(o.amount);
  await page.getByLabel("Paid, received or due date").fill(D.d10);
  if (o.rate) {
    await page.getByLabel(`Exchange rate for ${D.d10} (optional)`).fill(o.rate);
    await page.getByLabel("Rate source").fill("Acceptance bank statement");
  }
}
const equivalent = () => page.locator(".detail-pair").filter({ hasText: "Reporting-currency equivalent" }).locator("strong");
async function saveRecord(step: string) {
  await timed(step, async () => {
    await page.getByRole("button", { name: "Save financial record" }).click();
    await expect(status("Financial record saved.")).toBeVisible();
  });
}

test("defaults: the reporting currency starts at USD, saved on the server; a strategy for attribution", async () => {
  await settings();
  await expect(page.locator(".detail-pair").filter({ hasText: "Saved reporting currency" }).locator("strong")).toHaveText("USD");
  await expect(page.getByLabel("Reporting currency", { exact: true })).toHaveValue("USD");
  expect(await savedCurrency()).toBe("USD");

  await open(page, "/strategies");
  await page.getByRole("button", { name: "Create strategy" }).click();
  await page.getByLabel("Strategy name").fill(STRATEGY);
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page).toHaveURL(/\/strategies\/[0-9a-f-]{36}/);
  ids.strategy = (await sql<{ id: string }>("SELECT id FROM app.strategies WHERE name = $1", [STRATEGY]))[0].id;
});

test("accounts keep their own currencies: a real EUR prop account, a real USD live account and a demo account", async () => {
  await addAccount({ label: PROP, currency: "EUR", date: D.d03, fee: "300" });
  await addAccount({ label: LIVE, live: true, date: D.d16, deposit: "5000" });
  await addAccount({ label: DEMO, demo: true, date: D.d04 });
  const accounts = await sql("SELECT label, currency, environment FROM app.accounts WHERE label LIKE 'Accept %' ORDER BY label");
  expect(accounts).toEqual([
    { label: DEMO, currency: "USD", environment: "demo" },
    { label: LIVE, currency: "USD", environment: "real" },
    { label: PROP, currency: "EUR", environment: "real" },
  ]);
  // The initial fee and deposit are saved in USD, on the setup dates, in the same transaction as their accounts.
  const cash = await sql("SELECT \"group\", kind, amount::text, currency, entry_date::text AS date FROM app.ledger_entries ORDER BY entry_date");
  expect(cash).toEqual([
    { group: "expense", kind: "Evaluation fee", amount: "300.00", currency: "USD", date: D.d03 },
    { group: "transfer", kind: "Deposit", amount: "5000.00", currency: "USD", date: D.d16 },
  ]);
  evidence.accounts = accounts;
});

test("historical exchange rates are entered by hand; duplicates in either direction and same-currency pairs are refused", async () => {
  await settings();
  for (const [date, rate] of [[D.d03, "1.10"], [D.d04, "1.10"], [D.d09, "1.10"], [D.d10, "1.10"], [D.d16, "1.25"]]) {
    await timed(`save exchange rate (${date})`, async () => {
      await addRate("EUR", date, rate);
      await expect(rateForm().getByRole("alert")).toHaveText(`Rate saved: 1 EUR = ${rate} USD on ${date}. Every view was converted again.`);
    });
  }
  expect(await activeRates()).toBe(5);
  // The inverse of a saved pair and day is the same rate: refused, nothing saved.
  await addRate("USD", D.d10, "0.9", "EUR");
  await expect(rateForm().getByRole("alert")).toContainText(/already/i);
  await addRate("EUR", D.d22, "1", "EUR");
  await expect(rateForm().getByRole("alert")).not.toContainText("Rate saved");
  expect(await activeRates()).toBe(5);
  const rows = page.locator("table").last().locator("tbody tr");
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: "Active" })).toHaveCount(5);
  evidence.rates = await sql("SELECT base_currency, quote_currency, rate_date::text, rate::text, source, superseded_at FROM app.exchange_rates ORDER BY rate_date");
});

test("synthetic trades: Real and Demo stay apart, a missing rate is disclosed, and no trade can be added by hand", async () => {
  // EUR prop: +250 (costs 7 + 2 already deducted), −100, −60; USD live: +40; USD demo: +900.
  ids.t1 = await seedTrade(ids[PROP], D.d03, "250.00", "100.00", { commission: "-7.00", swap: "-2.00", strategy: true });
  ids.t2 = await seedTrade(ids[PROP], D.d09, "-100.00", "100.00", { strategy: true });
  ids.t3 = await seedTrade(ids[LIVE], D.d16, "40.00", null);
  ids.t4 = await seedTrade(ids[PROP], D.d22, "-60.00", "30.00");
  ids.t5 = await seedTrade(ids[DEMO], D.d04, "900.00", "300.00");

  await open(page, "/journal");
  await allTime();
  const rows = page.getByRole("button", { name: /^Open journal for/ });
  await expect(page.getByLabel("Journal environment")).toHaveValue("real");
  await expect(rows).toHaveCount(4);
  // 250 × 1.10 = 275.00; −100 × 1.10 = −110.00; +40.00; the EUR trade of the 22nd has no rate and is left out: 275 − 110 + 40 = 205.00
  await expect(value("Realized net P&L")).toHaveText("+$205.00");
  await expect(notice()).toContainText("Incomplete conversion: totals in USD are partial.");
  await expect(notice()).toContainText("trades (net P&L): −€60.00 in 1 trade");
  await page.getByLabel("Journal environment").selectOption("demo");
  await expect(rows).toHaveCount(1);
  await expect(page.getByText("Simulated results", { exact: true })).toBeVisible();
  await expect(value("Realized net P&L")).toHaveText("+$900.00");
  await page.getByLabel("Journal environment").selectOption("all");
  await expect(rows).toHaveCount(5);
  await page.getByLabel("Journal environment").selectOption("real");

  // TradeAxis never creates a trade by hand: no such control on the journal, an account or the overview.
  for (const path of ["/journal", `/accounts/${ids[PROP]}`, "/"]) {
    await open(page, path);
    await expect(page.getByRole("button", { name: /add (manual )?trade|new trade|record trade/i }), path).toHaveCount(0);
    await expect(page.getByRole("link", { name: /add (manual )?trade|new trade/i }), path).toHaveCount(0);
  }
});

test("financial records in four currencies: automatic conversion, same currency, a rate entered with the record, a missing rate", async () => {
  // Same currency: nothing to convert, no rate field.
  await addGeneral({ category: "Education", currency: "USD", amount: "100.00" });
  await expect(page.getByText("Reporting-currency equivalent", { exact: false })).toHaveCount(0);
  await saveRecord("save financial record (USD)");

  // A saved rate of the record's own date is used automatically: 200 × 1.10 = 220.00.
  await addGeneral({ category: "Trading software", currency: "EUR", amount: "200.00" });
  await expect(page.locator(".detail-pair").filter({ hasText: `Exchange rate for ${D.d10}` }).locator("strong")).toHaveText(`1 EUR = 1.1 USD · ${SOURCE}`);
  await expect(equivalent()).toHaveText("$220.00");
  await saveRecord("save financial record (EUR, saved rate)");

  // No PHP rate yet: entered with the record and saved to the catalog. 3,000 × 0.0175 = 52.50.
  await addGeneral({ category: "Market data", currency: "PHP", amount: "3000.00", rate: "0.0175" });
  await expect(equivalent()).toHaveText("$52.50");
  await saveRecord("save financial record (PHP, new rate)");

  // No CHF rate: saved unconverted, never blocked, never zero.
  await addGeneral({ category: "VPS and hosting", currency: "CHF", amount: "50.00" });
  await expect(equivalent()).toHaveText("N/A · not converted");
  await saveRecord("save financial record (CHF, no rate)");

  // A received payout of the EUR prop account, recorded in USD.
  await open(page, "/finances");
  await page.getByRole("button", { name: "Add financial record" }).click();
  await page.getByLabel("Record scope").selectOption("account");
  await choose(page.getByLabel("Trading account"), PROP);
  await page.getByLabel("Record type / category").selectOption({ label: "Payout received" });
  await page.getByLabel("Actual amount (USD)").fill("500");
  await page.getByLabel("Paid / received date").fill(D.d16);
  await saveRecord("save financial record (payout)");

  // Database: originals exactly as entered; the EUR and PHP records are locked to the rates they used; USD and CHF have none.
  ids.eurD10 = await rateId("EUR", "USD", D.d10);
  ids.php = await rateId("PHP", "USD", D.d10);
  expect(ids.php).toBeTruthy();
  const records = await sql<{ kind: string; amount: string; currency: string; fx: string | null }>(
    "SELECT kind, amount::text, currency, fx_rate_id AS fx FROM app.ledger_entries WHERE \"group\" = 'overhead' ORDER BY kind",
  );
  expect(records).toEqual([
    { kind: "Education", amount: "100.00", currency: "USD", fx: null },
    { kind: "Market data", amount: "3000.00", currency: "PHP", fx: ids.php },
    { kind: "Trading software", amount: "200.00", currency: "EUR", fx: ids.eurD10 },
    { kind: "VPS and hosting", amount: "50.00", currency: "CHF", fx: null },
  ]);
  const [php] = await sql("SELECT rate::text, source FROM app.exchange_rates WHERE id = $1", [ids.php]);
  expect(php).toEqual({ rate: "0.0175000000", source: "Acceptance bank statement" });
  evidence.recordsAsSaved = records;

  // Finances in USD: expenses 300 + 220 + 52.50 + 100 = 672.50; payouts 500; net 500 − 672.50 = −172.50; CHF left out and disclosed.
  await open(page, "/finances");
  await allTime();
  await expect(value("Expenses")).toHaveText("$672.50");
  await expect(value("Payouts received")).toHaveText("$500.00");
  await expect(value("Net financial result")).toHaveText("−$172.50");
  await expect(page.getByText("1 record in another currency is listed below but not part of the USD totals", { exact: false })).toBeVisible();
  const table = page.locator("main tbody");
  await expect(table.locator("tr").filter({ hasText: "VPS and hosting" })).toContainText(`Not converted · no CHF→USD rate for ${D.d10}`);
  await expect(table.locator("tr").filter({ hasText: "Trading software" })).toContainText(`€200.00 · 1 EUR = 1.1 USD · ${D.d10}`);
  await expect(table.locator("tr").filter({ hasText: "Trading software" })).toContainText("$220.00");
  await expect(notice()).toContainText(/financial records: .*CHF\s50\.00 in 1 record/);
});

test("rate corrections: reconverted items need an explicit confirmation, locked records move only when asked, originals never change", async () => {
  const before = { t1: await execution(ids.t1), records: await sql("SELECT id, amount::text, currency FROM app.ledger_entries ORDER BY id") };
  await settings();
  // The 3rd: the EUR trade follows the active rate of its day and has no lock of its own, so the form lists it and asks for a review.
  await page.getByRole("button", { name: `Correct 1 EUR = 1.1 USD on ${D.d03}`, exact: true }).click();
  const form = correctionForm();
  await expect(form.getByLabel("Records the correction reconverts")).toContainText(`Trade ${D.d03} · XAUUSD · €250.00`);
  await form.getByLabel("Corrected rate").fill("1.12");
  await form.getByLabel("Reason for the correction").fill("Bank statement shows 1.12");
  await form.getByRole("button", { name: "Save correction" }).click();
  const confirm = form.getByRole("checkbox", { name: "I reviewed the 1 reconverted item" });
  expect(await confirm.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
  await expect(form).toBeVisible();
  expect(await sql("SELECT id FROM app.exchange_rates WHERE supersedes_id IS NOT NULL")).toEqual([]);
  await confirm.check();
  await timed("save rate correction (reconverts a trade)", async () => {
    await form.getByRole("button", { name: "Save correction" }).click();
    await expect(form).toHaveCount(0);
  });
  const [d03] = await sql("SELECT r.rate::text, r.correction_reason, o.rate::text AS old, o.superseded_at IS NOT NULL AS superseded FROM app.exchange_rates r JOIN app.exchange_rates o ON o.id = r.supersedes_id WHERE r.rate_date = $1", [D.d03]);
  expect(d03).toEqual({ rate: "1.1200000000", correction_reason: "Bank statement shows 1.12", old: "1.1000000000", superseded: true });

  // The 10th: one record is locked to it. It keeps that rate unless the owner explicitly moves it.
  await page.getByRole("button", { name: `Correct 1 EUR = 1.1 USD on ${D.d10}`, exact: true }).click();
  await expect(form.getByRole("checkbox", { name: /reconverted/ })).toHaveCount(0);
  await form.getByLabel("Corrected rate").fill("1.20");
  await form.getByLabel("Reason for the correction").fill("Card statement rate");
  await form.getByRole("checkbox", { name: "Also convert the 1 saved record locked to this rate with the correction (each change is audited)" }).check();
  await timed("save rate correction (moves a locked record)", async () => {
    await form.getByRole("button", { name: "Save correction" }).click();
    await expect(form).toHaveCount(0);
  });
  const corrected = await rateId("EUR", "USD", D.d10);
  expect(corrected).not.toBe(ids.eurD10);
  const [moved] = await sql("SELECT amount::text, currency, fx_rate_id AS fx FROM app.ledger_entries WHERE kind = 'Trading software'");
  expect(moved).toEqual({ amount: "200.00", currency: "EUR", fx: corrected });
  expect((await sql("SELECT id FROM app.exchange_rates WHERE id = $1 AND superseded_at IS NOT NULL", [ids.eurD10])).length).toBe(1);
  const audit = await sql("SELECT action FROM app.audit_events WHERE entity_id = (SELECT id FROM app.ledger_entries WHERE kind = 'Trading software')");
  expect(audit.length).toBeGreaterThan(0);

  // The missing rate of the 22nd is added: the trade notice goes, the CHF record's stays.
  await addRate("EUR", D.d22, "1.10");
  await expect(rateForm().getByRole("alert")).toContainText("Rate saved");
  await expect(notice()).not.toContainText("trades (net P&L)");
  await expect(notice()).toContainText(/CHF\s50\.00 in 1 record/);

  // Original amounts and execution values are exactly as before; only rate rows and one record's lock changed.
  expect(await execution(ids.t1)).toEqual(before.t1);
  expect(await sql("SELECT id, amount::text, currency FROM app.ledger_entries ORDER BY id")).toEqual(before.records);
  evidence.ratesAfterCorrections = await sql("SELECT base_currency, quote_currency, rate_date::text, rate::text, supersedes_id IS NOT NULL AS correction, superseded_at IS NOT NULL AS superseded, correction_reason FROM app.exchange_rates ORDER BY rate_date, created_at");
  evidence.auditOfMovedRecord = audit;

  // The record now shows 200 × 1.20 = 240.00; the trade 250 × 1.12 = 280.00, beside its original.
  await open(page, "/finances");
  await allTime();
  await expect(page.locator("main tbody tr").filter({ hasText: "Trading software" })).toContainText("$240.00");
  await open(page, `/journal/${ids.t1}`);
  await expect(value("Net realized P&L")).toHaveText("+€250.00");
  await expect(metric("Net realized P&L")).toHaveAccessibleName(new RegExp(`\\+\\$280\\.00 in USD · rate of ${D.d03}`));
});

test("journal annotations save once and persist; strategy attribution; execution values are protected", async () => {
  const before = await execution(ids.t1);
  await open(page, `/journal/${ids.t1}`);
  const form = page.getByRole("form", { name: "Edit journal" });
  // Only annotations can be edited: strategy, notes, lessons, improvements, risk. Risk is in the account's currency.
  const fields = await form.locator("input, select, textarea").evaluateAll((els) => els.map((e) => e.id).sort());
  expect(fields).toEqual(["tradeImprovements", "tradeInitialRisk", "tradeLesson", "tradeNotes", "tradePlannedReward", "tradePlannedRisk", "tradePlannedRr", "tradeRrPreset", "tradeStrategySelect"]);
  await expect(form.getByLabel("Initial risk (EUR)")).toHaveValue("100.00");
  await expect(form.getByText("execution values are protected", { exact: false })).toBeVisible();
  await expect(value("Realized R")).toHaveText("+2.5R");

  await page.getByLabel("Trade notes").fill("EUR breakout, held to target");
  await page.getByLabel("Lessons learned").fill("Patience paid");
  await page.getByLabel("Improvements").fill("Trail the stop at 2R");
  await timed("save journal", async () => {
    await page.getByRole("button", { name: "Save journal" }).dblclick();
    await expect(status("Journal saved.")).toBeVisible();
  });
  await page.reload();
  await expect(page.getByLabel("Trade notes")).toHaveValue("EUR breakout, held to target");
  await expect(page.getByLabel("Improvements")).toHaveValue("Trail the stop at 2R");

  // The live trade had no strategy: attributed now. Its P&L does not change.
  await open(page, `/journal/${ids.t3}`);
  await choose(page.getByLabel("Primary trade strategy"), STRATEGY);
  await page.getByRole("button", { name: "Save journal" }).click();
  await expect(status("Journal saved.")).toBeVisible();
  await expect(value("Net realized P&L")).toHaveText("+$40.00");

  const journal = await sql("SELECT trade_id, notes, lesson, improvements FROM app.journal_entries WHERE trade_id = $1", [ids.t1]);
  expect(journal).toEqual([{ trade_id: ids.t1, notes: "EUR breakout, held to target", lesson: "Patience paid", improvements: "Trail the stop at 2R" }]);
  expect((await sql("SELECT strategy_id FROM app.trades WHERE id = $1", [ids.t3]))[0].strategy_id).toBe(ids.strategy);
  expect(await execution(ids.t1)).toEqual(before);
  expect(Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.trades WHERE voided_at IS NULL AND account_id = ANY($1)", [[ids[PROP], ids[LIVE], ids[DEMO]]]))[0].n)).toBe(5);
  evidence.journal = journal;
});

/**
 * Hand-calculated USD figures. Trades: 250 × 1.12 = 280.00; −100 × 1.10 = −110.00; +40.00; −60 × 1.10 = −66.00 (real); demo +900.00.
 * Real 280 − 110 + 40 − 66 = 144.00 (2W 2L); prop 104.00; live 40.00; strategy (t1, t2, t3) 210.00; demo 900.00; real and demo 1,044.00.
 * Cash: prop fee 300 + general 240 + 52.50 + 100 = 692.50 expenses ($392.50 other); payout 500; net −192.50; ROI −192.50 / 692.50 = −27.8%.
 * Prop cash: 300 paid, 500 received, net +200.00, ROI 66.7%. CHF 50 is not converted.
 */
test("USD: every page shows the hand-calculated amounts", async () => {
  await open(page, "/");
  await page.getByLabel("Overview period").selectOption("all");
  await expect(value("Net P&L")).toHaveText("+$144.00");
  await expect(value("Win rate")).toHaveText("50.0%");
  await expect(value("Closed trades")).toHaveText("4");
  await expect(value("Expenses")).toHaveText("$692.50");
  await expect(metric("Expenses")).toContainText("$300.00 prop · $392.50 other");
  await expect(value("Payouts received")).toHaveText("$500.00");
  await expect(value("Net financial result")).toHaveText("−$192.50");
  await expect(value("Financial ROI")).toHaveText("-27.8%");
  const monthly = page.getByTestId("monthly-analytics");
  if (YEAR !== now.getUTCFullYear()) await monthly.getByLabel("Monthly analytics year").selectOption(String(YEAR));
  await expect(monthly.getByLabel("Month", { exact: true }).locator("option", { hasText: `${MONTH_SHORT} ${YEAR}:` })).toHaveText(`${MONTH_SHORT} ${YEAR}: +$144.00`);
  await timed("environment filter change (Overview, real → demo)", async () => {
    await page.getByLabel("Overview environment").selectOption("demo");
    await expect(value("Net P&L")).toHaveText("+$900.00");
  });
  await page.getByLabel("Overview environment").selectOption("all");
  await expect(value("Net P&L")).toHaveText("+$1,044.00");
  // Cash is real only, whatever the trading environment.
  await expect(value("Expenses")).toHaveText("$692.50");
  await page.getByLabel("Overview environment").selectOption("real");

  await open(page, "/finances");
  await allTime();
  await expect(value("Expenses")).toHaveText("$692.50");
  await expect(value("Net financial result")).toHaveText("−$192.50");

  await open(page, `/accounts/${ids[PROP]}`);
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+$104.00");
  await open(page, `/accounts/${ids[LIVE]}`);
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+$40.00");

  await open(page, "/prop-firms");
  await allTime();
  await expect(value("Paid expenses")).toHaveText("$300.00");
  await expect(value("Payouts received")).toHaveText("$500.00");
  await expect(value("Net prop cash")).toHaveText("+$200.00");
  await expect(value("Prop ROI")).toHaveText("66.7%");

  await open(page, `/calendar/month/${YM}`);
  await expect(value("Net P&L")).toHaveText("+$144.00");
  await expect(value("Net financial result")).toHaveText("−$192.50");
  // The weekly totals, read off the calendar, add up to the month.
  const weeks = await page.getByRole("group", { name: /^Week total, / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  const amount = (label: string) => {
    const m = /: ([+−-]?)\$([\d,]+(?:\.\d+)?)/.exec(label);
    return m ? (m[1] === "+" || m[1] === "" ? 1 : -1) * Number(m[2].replace(/,/g, "")) : 0;
  };
  expect(Math.round(weeks.reduce((sum, w) => sum + amount(w), 0) * 100) / 100, weeks.join(" | ")).toBe(144);

  await open(page, "/journal");
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+$144.00");

  await open(page, "/analytics");
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+$144.00");

  await open(page, `/strategies/${ids.strategy}`);
  await page.getByLabel("Strategy reporting period").selectOption("all");
  await expect(value("Strategy net P&L")).toHaveText("+$210.00");

  await open(page, "/reports");
  await page.getByLabel("Report type").selectOption("portfolio");
  await page.getByLabel("From", { exact: true }).fill(FIRST);
  await page.getByLabel("To", { exact: true }).fill(LAST);
  await expect(value("Realized net P&L", page.locator(".report-preview"))).toHaveText("+$144.00");
  await timed("report generation (Financial Summary preview)", async () => {
    await page.getByLabel("Report type").selectOption("financial");
    await expect(value("Net financial result", page.locator(".report-preview"))).toHaveText("−$192.50");
  });
  await expect(value("Total paid expenses", page.locator(".report-preview"))).toHaveText("$692.50");
});

/** Parses the app's CSV export (RFC 4180 quoting). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else cell += c;
  }
  if (cell || row.length) endRow();
  return rows.map((r) => r.map((v) => v.replace(/^\uFEFF/, "")));
}

async function download(button: string, name: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
  const path = `${OUT}/${name}`;
  await file.saveAs(path);
  return readFileSync(path, "utf8");
}

/**
 * Prints the report through the app's own "Print / Save PDF" window with headless Chromium, on A4 and on Letter. Every heading, figure,
 * table cell and note of the printed document must be in each PDF's text (a clipped column would be missing), no text may lie outside
 * the page, and in print layout at each printable width no table or the page itself may be wider than the paper.
 */
async function printPdf(name: string, title: string, required: string[]) {
  const [popup] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Print / Save PDF" }).click()]);
  await popup.waitForLoadState();
  await expect(page.locator(".report-status")).toHaveText("Print view opened. Choose “Save as PDF” as the destination.");
  expect(await popup.title()).toBe(`AXIS ${title}`);
  const shown = await popup.evaluate(() =>
    [...document.querySelectorAll("h2, h3, th, td, .metric-label, .metric-val, .report-meta, .report-caution")].map((e) => (e as HTMLElement).innerText.trim()).filter(Boolean),
  );
  for (const [format, printable] of [["A4", 186], ["Letter", 191.9]] as const) {
    const bytes = await timed(`PDF generation (${name}, ${format})`, () => popup.pdf({ format, printBackground: true }));
    writeFileSync(`${OUT}/${name}-${format}.pdf`, bytes);
    const pdf = await readPdf(bytes);
    const [width, height] = format === "A4" ? [595, 842] : [612, 792];
    expect(Math.abs(pdf.size.width - width), `${format} width ${pdf.size.width}`).toBeLessThanOrEqual(2);
    expect(Math.abs(pdf.size.height - height), `${format} height ${pdf.size.height}`).toBeLessThanOrEqual(2);
    expect(pdf.outside, format).toEqual([]);
    const flat = pdf.text.replace(/\s/g, "");
    for (const text of [...new Set([...shown, ...required])]) expect(flat.includes(text.replace(/\s/g, "")), `${name} ${format} is missing: ${text}`).toBe(true);
    await popup.emulateMedia({ media: "print" });
    await popup.setViewportSize({ width: Math.floor((printable / 25.4) * 96), height: 1000 });
    const overflow = await popup.evaluate(() => ({
      page: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      wide: [...document.querySelectorAll("table, .metric-grid, .report-section")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName),
    }));
    expect(overflow, `${name} ${format} print layout`).toEqual({ page: false, wide: [] });
    evidence[`pdf ${name} ${format}`] = { pages: pdf.pages, size: pdf.size, checkedTexts: new Set([...shown, ...required]).size };
  }
  await popup.close();
}

test("USD reports: the PDF on A4 and Letter, the HTML and both CSVs agree with each other and with the hand-calculated amounts", async () => {
  await open(page, "/reports");
  await page.getByLabel("Report type").selectOption("financial");
  await page.getByLabel("From", { exact: true }).fill(FIRST);
  await page.getByLabel("To", { exact: true }).fill(LAST);
  await page.getByRole("checkbox", { name: "Include individual financial records" }).check();
  const preview = page.locator(".report-preview");
  await expect(value("Net financial result", preview)).toHaveText("−$192.50");
  // Originals, rates and the missing rate stay visible in the report itself.
  await expect(preview).toContainText(`EUR -200.00 · 1.2 · ${D.d10}`);
  await expect(preview).toContainText(`PHP -3000.00 · 0.0175 · ${D.d10}`);
  await expect(preview).toContainText(`CHF -50.00 · no rate for ${D.d10}`);
  await expect(preview).toContainText("Incomplete conversion: these totals are partial. 1 record has no exchange rate for its date and is left out");
  await printPdf("financial-summary-USD", "Financial Summary", [
    "$692.50", "$500.00", "−$192.50", "-27.8%", `EUR -200.00 · 1.2 · ${D.d10}`, `CHF -50.00 · no rate for ${D.d10}`, "Incomplete conversion",
  ]);

  const html = await download("Export HTML", "financial-summary-USD.html");
  expect(html).toContain("<title>AXIS Financial Summary</title>");
  for (const text of ["$692.50", "−$192.50", `EUR -200.00 · 1.2 · ${D.d10}`, `CHF -50.00 · no rate for ${D.d10}`]) expect(html).toContain(text);

  const summary = parseCsv(await download("Export CSV", "financial-summary-USD.csv"));
  const figure = (label: string) => Number(summary.find((r) => r[4] === "Summary" && r[6] === label)?.[7]);
  expect(summary[1].slice(0, 4)).toEqual(["Financial Summary", FIRST, LAST, "USD"]);
  expect([figure("Total paid expenses"), figure("Payouts received"), figure("Net financial result")]).toEqual([692.5, 500, -192.5]);
  expect(figure("Financial ROI")).toBeCloseTo((-192.5 / 692.5) * 100, 3);

  const detail = parseCsv(await download("Export detail CSV", "financial-summary-USD-detail.csv"));
  const col = (name: string) => detail[0].indexOf(name);
  const row = (currency: string) => detail.find((r) => r[col("Original currency")] === currency)!;
  expect([row("EUR")[col("Amount")], row("EUR")[col("Original amount")], row("EUR")[col("Exchange rate")], row("EUR")[col("Rate date")]]).toEqual(["-240", "-200.00", "1.2", D.d10]);
  expect(row("EUR")[col("Conversion")]).toBe("Converted (rate locked when saved)");
  expect(row("EUR")[col("Rate source")]).toContain(SOURCE);
  expect([row("PHP")[col("Amount")], row("PHP")[col("Exchange rate")]]).toEqual(["-52.5", "0.0175"]);
  expect([row("CHF")[col("Amount")], row("CHF")[col("Original amount")], row("CHF")[col("Conversion")]]).toEqual(["N/A", "-50.00", "Not converted: no rate for this date"]);
  // The detail adds up to the summary: expenses −692.50 + payout 500 = −192.50. The CHF record has no converted amount, and the broker
  // deposit is listed but is the owner's capital, never part of the net result.
  const counted = detail.slice(1).filter((r) => r[col("Type")] !== "Broker transfer" && r[col("Amount")] !== "N/A");
  expect(detail.slice(1).filter((r) => r[col("Type")] === "Broker transfer").map((r) => r[col("Amount")])).toEqual(["5000"]);
  const total = counted.reduce((sum, r) => sum + Number(r[col("Amount")]), 0);
  expect(Math.round(total * 100) / 100).toBe(-192.5);

  await page.getByLabel("Report type").selectOption("portfolio");
  await page.getByLabel("From", { exact: true }).fill(FIRST);
  await page.getByLabel("To", { exact: true }).fill(LAST);
  await expect(value("Realized net P&L", preview)).toHaveText("+$144.00");
  await printPdf("portfolio-USD", "Trading Portfolio", ["+$144.00", "50.0%"]);
});

/**
 * Hand-calculated EUR figures. Trades: EUR 250, −100, −60 unchanged; USD 40 / 1.25 = 32.00; demo 900 / 1.10 = 818.18.
 * Real 250 − 100 − 60 + 32 = 122.00; prop 90.00; live 32.00; strategy 250 − 100 + 32 = 182.00; real and demo 940.18.
 * Cash: fee 300 / 1.12 = 267.86; payout 500 / 1.25 = 400.00; deposit 5,000 / 1.25 = 4,000.00; general EUR 200 + USD 100 / 1.20 = 83.33 → 283.33;
 * PHP and CHF have no EUR rate (no cross rates). Expenses 551.19; net 400 − 551.19 = −151.19; ROI −27.4%. Prop cash net +132.14, ROI 49.3%.
 */
test("EUR: the reporting currency persists after a reload and a new sign-in; every page shows the hand-calculated EUR amounts", async () => {
  await settings();
  await page.getByLabel("Reporting currency", { exact: true }).selectOption("EUR");
  await timed("reporting currency change (USD → EUR, saved)", async () => {
    await page.getByRole("button", { name: "Save reporting currency" }).click();
    await expect(status("Saved. Totals are now shown in EUR.")).toBeVisible();
  });
  expect(await savedCurrency()).toBe("EUR");
  await page.reload();
  await expect(page.locator(".detail-pair").filter({ hasText: "Saved reporting currency" }).locator("strong")).toHaveText("EUR");
  await expect(page.getByLabel("Reporting currency", { exact: true })).toHaveValue("EUR");
  await page.getByRole("button", { name: "Trader account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  await signIn();
  await settings();
  // The form shows the saved currency, also when it arrives after the page's first render: saving again would otherwise revert it.
  await expect(page.locator(".detail-pair").filter({ hasText: "Saved reporting currency" }).locator("strong")).toHaveText("EUR");
  await expect(page.getByLabel("Reporting currency", { exact: true })).toHaveValue("EUR");
  await expect(page.getByRole("button", { name: "Save reporting currency" })).toBeDisabled();
  await expect(rateForm().getByLabel("Quote / reporting currency")).toHaveValue("EUR");

  await open(page, "/");
  await page.getByLabel("Overview period").selectOption("all");
  await expect(value("Net P&L")).toHaveText("+€122.00");
  await expect(value("Expenses")).toHaveText("€551.19");
  await expect(metric("Expenses")).toContainText("€267.86 prop · €283.33 other");
  await expect(value("Payouts received")).toHaveText("€400.00");
  await expect(value("Net financial result")).toHaveText("−€151.19");
  await expect(value("Financial ROI")).toHaveText("-27.4%");
  await expect(notice()).toContainText("Incomplete conversion: totals in EUR are partial.");
  await expect(notice()).toContainText(/₱3,000\.00 in 1 record/);
  await expect(notice()).toContainText(/CHF\s50\.00 in 1 record/);
  await expect(notice()).not.toContainText("trades (net P&L)");
  await page.getByLabel("Overview environment").selectOption("all");
  await expect(value("Net P&L")).toHaveText("+€940.18");
  await page.getByLabel("Overview environment").selectOption("real");

  await open(page, "/finances");
  await allTime();
  await expect(value("Expenses")).toHaveText("€551.19");
  await expect(page.getByText("2 records in another currency are listed below but not part of the EUR totals", { exact: false })).toBeVisible();
  await expect(page.locator("main tbody tr").filter({ hasText: "Education" })).toContainText(`$100.00 · 1 EUR = 1.2 USD · ${D.d10}`);

  await open(page, `/accounts/${ids[PROP]}`);
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+€90.00");
  await open(page, `/accounts/${ids[LIVE]}`);
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+€32.00");
  await open(page, "/prop-firms");
  await allTime();
  await expect(value("Paid expenses")).toHaveText("€267.86");
  await expect(value("Net prop cash")).toHaveText("+€132.14");
  await expect(value("Prop ROI")).toHaveText("49.3%");
  await open(page, `/calendar/month/${YM}`);
  await expect(value("Net P&L")).toHaveText("+€122.00");
  await open(page, "/journal");
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+€122.00");
  await open(page, "/analytics");
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+€122.00");
  await open(page, `/strategies/${ids.strategy}`);
  await page.getByLabel("Strategy reporting period").selectOption("all");
  await expect(value("Strategy net P&L")).toHaveText("+€182.00");

  // A trade keeps its original amount; the other currency's equivalent is shown beside it, and R never changes with the currency.
  await open(page, `/journal/${ids.t1}`);
  await expect(value("Net realized P&L")).toHaveText("+€250.00");
  await expect(value("Realized R")).toHaveText("+2.5R");
  await open(page, `/journal/${ids.t3}`);
  await expect(value("Net realized P&L")).toHaveText("+$40.00");
  await expect(metric("Net realized P&L")).toHaveAccessibleName(new RegExp(`\\+€32\\.00 in EUR · rate of ${D.d16}`));

  await open(page, "/reports");
  await page.getByLabel("Report type").selectOption("financial");
  await page.getByLabel("From", { exact: true }).fill(FIRST);
  await page.getByLabel("To", { exact: true }).fill(LAST);
  await page.getByRole("checkbox", { name: "Include individual financial records" }).check();
  const preview = page.locator(".report-preview");
  await expect(value("Net financial result", preview)).toHaveText("−€151.19");
  await expect(preview).toContainText("2 records have no exchange rate for their date and are left out");
  await printPdf("financial-summary-EUR", "Financial Summary", ["€551.19", "€400.00", "−€151.19", `PHP -3000.00 · no rate for ${D.d10}`, `CHF -50.00 · no rate for ${D.d10}`]);
  const summary = parseCsv(await download("Export CSV", "financial-summary-EUR.csv"));
  const figure = (label: string) => Number(summary.find((r) => r[4] === "Summary" && r[6] === label)?.[7]);
  expect([summary[1][3], figure("Total paid expenses"), figure("Payouts received"), figure("Net financial result")]).toEqual(["EUR", 551.19, 400, -151.19]);

  // Live trading financial report in EUR: the trading column is labelled without a currency that is not its own.
  await page.getByLabel("Report type").selectOption("liveFinance");
  await page.getByLabel("From", { exact: true }).fill(FIRST);
  await page.getByLabel("To", { exact: true }).fill(LAST);
  const live = preview.locator("table").first();
  await expect(live.locator("th").last()).toHaveText("Net trading P&L");
  await expect(live.locator("tr").filter({ hasText: LIVE })).toContainText("€4,000.00");
  await expect(live.locator("tr").filter({ hasText: LIVE })).toContainText("+€32.00");
  await expect(preview).not.toContainText("(USD)");
});

test("performance: production build, signed in, measured on the CI runner", async () => {
  await settings();
  await page.getByLabel("Reporting currency", { exact: true }).selectOption("USD");
  await timed("reporting currency change (EUR → USD, saved)", async () => {
    await page.getByRole("button", { name: "Save reporting currency" }).click();
    await expect(status("Saved. Totals are now shown in USD.")).toBeVisible();
  });
  expect(await savedCurrency()).toBe("USD");

  // [address, sidebar link, page heading]; Settings is opened from the header, not the sidebar.
  const pages: [string, string | null, string][] = [
    ["/", "Overview", "Overview"], ["/finances", "Finances", "Finances"], ["/accounts", "Accounts", "Accounts"],
    ["/prop-firms", "Prop Firms", "Prop firms"], ["/calendar", "Calendar", "Calendar"], ["/journal", "Journal", "Trade journal"],
    ["/analytics", "Analytics", "Analytics"], ["/strategies", "Strategies", "Strategies"], ["/reports", "Reports", "Reports"],
    ["/settings", null, "Settings"],
  ];
  for (const [path, , title] of pages) {
    await timed(`initial load ${path}`, async () => {
      await open(page, path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    });
    const nav = await page.evaluate(() => {
      const n = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      return { ttfb: Math.round(n.responseStart), domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) };
    });
    timings[timings.length - 1].browser = nav;
  }
  await open(page, "/");
  for (const [, link, title] of pages.slice(1)) {
    if (!link) continue;
    await timed(`sidebar navigation → ${link}`, async () => {
      await page.locator("#sidebar").getByRole("link", { name: link, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    });
  }
});

test("clean-up through the pages: the general records, the three accounts with their trades and records, and the firm", async () => {
  await open(page, "/finances");
  await allTime();
  // The confirmation names the saved amount in the record's own currency, as the server checks it, also for a converted record
  // (the EUR and PHP ones here): before the fix it named the converted amount, which the server refused, so they could not be deleted.
  for (const [kind, amount] of [["Education", "100.00"], ["Trading software", "200.00"], ["Market data", "3000.00"], ["VPS and hosting", "50.00"]]) {
    await page.getByRole("button", { name: `Delete ${kind} of ${D.d10}` }).click();
    const dialog = page.getByRole("alertdialog", { name: "Delete financial record permanently?" });
    await expect(dialog.locator("code")).toHaveText(`DELETE ${kind} ${amount}`);
    await dialog.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${kind} ${amount}`);
    await dialog.getByRole("button", { name: "Delete record" }).click();
    await expect(status("Financial record deleted.")).toBeVisible();
  }
  for (const label of [PROP, LIVE, DEMO]) {
    await open(page, "/accounts");
    await page.getByRole("button", { name: `Delete ${label}` }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete account permanently?" });
    await confirm.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${label}`);
    await confirm.getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator("#account-notice")).toContainText(`${label} was deleted.`);
  }
  await open(page, "/prop-firms");
  await page.getByRole("button", { name: `Delete ${FIRM}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete firm" }).click();
  await page.reload();
  await expect(page.getByText("No prop firms yet.")).toBeVisible();
  // Rates are never deleted (a correction is a new row); the strategy stays. CI checks the counts.
  const [left] = await sql("SELECT (SELECT count(*) FROM app.accounts)::int AS accounts, (SELECT count(*) FROM app.trades)::int AS trades, (SELECT count(*) FROM app.ledger_entries)::int AS ledger, (SELECT count(*) FROM app.exchange_rates)::int AS rates, (SELECT base_currency FROM app.workspaces) AS currency");
  expect(left).toEqual({ accounts: 0, trades: 0, ledger: 0, rates: 9, currency: "USD" });
  evidence.afterCleanUp = left;
});
