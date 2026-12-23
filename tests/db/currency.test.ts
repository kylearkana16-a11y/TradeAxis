import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields, toAccount, type AccountValues } from "@/lib/accounts/account-input";
import type { CashRecord } from "@/lib/domain/types";
import type { GeneralRecordInput } from "@/lib/finance/general";
import { overviewData } from "@/lib/finance/overview";
import { realizedR } from "@/lib/finance/r-multiple";
import { applySettlements } from "@/lib/finance/settlement";
import { financialSummary } from "@/lib/finance/summary";
import { rateBook, toReportingCash, toReportingTrades } from "@/lib/finance/fx";
import { buildReport } from "@/lib/report-builder";
import type { ReportSettings } from "@/lib/reports";

/**
 * P2G-R: exchange rates, locked conversions, corrections and the reporting currency, saved through the app's restricted role in a
 * disposable database. Rates are illustrative fixtures, never market values.
 */
type Viewer = { sub: string };
const admin = new Client(inject("adminUrl"));
let dal: {
  accounts: typeof import("@/server/dal/accounts");
  ledger: typeof import("@/server/dal/ledger");
  currency: typeof import("@/server/dal/currency");
  analytics: typeof import("@/server/dal/analytics");
  openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
};
const TODAY = "2026-12-23";
const DAY = "2026-12-10";

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  dal = {
    accounts: await import("@/server/dal/accounts"),
    ledger: await import("@/server/dal/ledger"),
    currency: await import("@/server/dal/currency"),
    analytics: await import("@/server/dal/analytics"),
    openWorkspace: (await import("@/server/dal/workspace")).openWorkspace,
  };
  await admin.connect();
});
afterAll(() => admin.end());

async function newUser() {
  const viewer = { sub: randomUUID() };
  const { workspace } = await dal.openWorkspace(viewer);
  return { viewer, workspace: workspace.id };
}
const values = (raw: Record<string, string> = {}): AccountValues => {
  const parsed = parseAccountFields(
    {
      type: "Prop Funded", provider: "Alpha Capital", label: "Alpha 50K", login: String(Math.floor(Math.random() * 1e9)), server: "Alpha-Live",
      status: "Active", size: "50000", openedOn: "2026-12-01", openingBalance: "", ...raw,
    },
    TODAY,
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.value;
};
const addAccount = async (viewer: Viewer, raw: Record<string, string> = {}) => {
  const v = values(raw);
  return (await dal.accounts.createAccount(viewer, v, firmKey(v.providerName))).account;
};
const general = (patch: Partial<GeneralRecordInput> = {}, rate = { rate: "", source: "" }) => ({
  scope: "general" as const,
  fields: {
    type: "expense", category: "TradingView", customCategory: "", description: "Pro plan", amount: "100", currency: "EUR", status: "Paid",
    date: DAY, accountId: "", recurring: "", deductibility: "unreviewed", reference: "", ...patch,
  },
  rate,
});
const addRate = (viewer: Viewer, base: string, quote: string, rate: string, date = DAY, id = randomUUID()) =>
  dal.currency.createExchangeRate(viewer, { id, base, quote, date, rate, source: "Test fixture", reference: "" }, TODAY);
const entry = async (id: string) =>
  (await admin.query("SELECT amount::text, currency, fx_rate_id, description FROM app.ledger_entries WHERE id = $1", [id])).rows[0];
const auditOf = async (workspace: string, action: string) =>
  (await admin.query("SELECT entity_id, changes FROM app.audit_events WHERE workspace_id = $1 AND action = $2 ORDER BY created_at", [workspace, action])).rows;
/** The saved cash projected exactly as the pages do. */
async function projected(viewer: Viewer) {
  const read = await dal.analytics.loadWorkspaceRecords(viewer);
  return { read, cash: toReportingCash(applySettlements(read.cash, read.settlements), rateBook(read.rates), read.reportingCurrency) };
}
async function seedTrade(workspace: string, account: string, day: string, net: string, risk: string | null) {
  await admin.query(
    `INSERT INTO app.trades (id, workspace_id, account_id, trading_day, opened_at, closed_at, source_timezone, symbol, direction, recorded_net, initial_risk)
     VALUES ($1, $2, $3, $4, $5, $6, 'Asia/Manila', 'EURUSD', 'Buy', $7, $8)`,
    [randomUUID(), workspace, account, day, `${day}T01:00:00Z`, `${day}T01:30:00Z`, net, risk],
  );
}
async function asApp<T>(viewer: Viewer, work: (app: Client) => Promise<T>) {
  const app = new Client(inject("appUrl"));
  await app.connect();
  try {
    await app.query("BEGIN");
    await app.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: viewer.sub })]);
    return await work(app);
  } finally {
    await app.query("ROLLBACK");
    await app.end();
  }
}

describe("exchange-rate catalog", () => {
  test("saves an exact rate once, refuses duplicates and inverse duplicates of the same day, and invalid values", async () => {
    const { viewer, workspace } = await newUser();
    const id = randomUUID();
    const first = await addRate(viewer, "PHP", "USD", "0.0175", DAY, id);
    expect(first.rates).toEqual([expect.objectContaining({ id, base: "PHP", quote: "USD", date: DAY, rate: "0.0175000000", source: "Test fixture" })]);
    expect(await addRate(viewer, "PHP", "USD", "0.0175", DAY, id)).toMatchObject({ repeated: true });
    await expect(addRate(viewer, "PHP", "USD", "0.0180")).rejects.toMatchObject({ code: "duplicate" });
    await expect(addRate(viewer, "USD", "PHP", "57.14")).rejects.toMatchObject({ code: "duplicate" });
    for (const [base, quote, rate, date] of [
      ["PHP", "PHP", "1", DAY], ["XYZ", "USD", "1", DAY], ["PHP", "USD", "0", DAY], ["PHP", "USD", "-1", DAY], ["PHP", "USD", "1e3", DAY],
      ["PHP", "USD", "NaN", DAY], ["PHP", "USD", "Infinity", DAY], ["PHP", "USD", "0.01", "2026-02-30"], ["PHP", "USD", "0.01", "2026-12-24"],
    ]) {
      await expect(addRate(viewer, base, quote, rate, date), `${base} ${quote} ${rate} ${date}`).rejects.toMatchObject({ code: "invalid" });
    }
    const count = await admin.query("SELECT count(*)::int AS n FROM app.exchange_rates WHERE workspace_id = $1", [workspace]);
    expect(count.rows[0].n).toBe(1);
    expect(await auditOf(workspace, "exchange_rate.created")).toHaveLength(1);
  });

  test("the database refuses changing, deleting, zero or same-pair rates past the app", async () => {
    const { viewer, workspace } = await newUser();
    const { rates } = await addRate(viewer, "EUR", "USD", "1.10");
    const id = rates[0].id;
    await asApp(viewer, async (app) => {
      await app.query("SAVEPOINT s");
      await expect(app.query("UPDATE app.exchange_rates SET rate = 1.2 WHERE id = $1", [id])).rejects.toMatchObject({ code: "42501" });
      await app.query("ROLLBACK TO s");
      await expect(app.query("DELETE FROM app.exchange_rates WHERE id = $1", [id])).rejects.toMatchObject({ code: "42501" });
      await app.query("ROLLBACK TO s");
      await expect(app.query("INSERT INTO app.exchange_rates (workspace_id, base_currency, quote_currency, rate_date, rate, source) VALUES ($1, 'EUR', 'USD', '2026-12-11', 0, 'x')", [workspace])).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO s");
      await expect(app.query("INSERT INTO app.exchange_rates (workspace_id, base_currency, quote_currency, rate_date, rate, source) VALUES ($1, 'EUR', 'EUR', '2026-12-11', 1, 'x')", [workspace])).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO s");
      // Marking superseded is the only update, and only once.
      await app.query("UPDATE app.exchange_rates SET superseded_at = now() WHERE id = $1", [id]);
      await expect(app.query("UPDATE app.exchange_rates SET superseded_at = now() WHERE id = $1", [id])).rejects.toMatchObject({ code: "23514" });
    });
  });
});

describe("financial records keep their conversion", () => {
  test("C, D: a EUR expense locks its rate; unrelated edits, later rates and corrections leave USD 110 unless the owner reprices", async () => {
    const { viewer, workspace } = await newUser();
    const id = randomUUID();
    const saved = (await dal.ledger.createLedgerEntry(viewer, id, general({}, { rate: "1.10", source: "Card statement" }), TODAY)).record;
    const row = await entry(id);
    expect(row).toMatchObject({ amount: "100.00", currency: "EUR" });
    expect(row.fx_rate_id).toBe(saved.fxRateId);
    expect((await projected(viewer)).cash.find((r) => r.id === id)).toMatchObject({ amount: 110, currency: "USD", native: { amount: 100, currency: "EUR" } });
    // An unrelated correction keeps the original amount, currency and locked rate.
    await dal.ledger.updateLedgerEntry(viewer, id, general({ description: "Pro plan annual" }), TODAY);
    expect(await entry(id)).toMatchObject({ amount: "100.00", currency: "EUR", fx_rate_id: row.fx_rate_id, description: "Pro plan annual" });
    // A later rate does not touch it.
    await addRate(viewer, "EUR", "USD", "1.20", "2026-12-20");
    expect((await projected(viewer)).cash.find((r) => r.id === id)?.amount).toBe(110);
    // A different rate typed for the same day is refused: the catalog is corrected in Settings, never overwritten from a form.
    await expect(dal.ledger.updateLedgerEntry(viewer, id, general({}, { rate: "1.25", source: "x" }), TODAY)).rejects.toMatchObject({ code: "invalid" });
    // Correction without repricing: the record keeps its rate; the old rate stays as evidence.
    const correction = randomUUID();
    await dal.currency.correctExchangeRate(viewer, row.fx_rate_id, { id: correction, rate: "1.12", source: "Bank", reference: "", reason: "Typo", reprice: false }, TODAY);
    expect((await entry(id)).fx_rate_id).toBe(row.fx_rate_id);
    expect((await projected(viewer)).cash.find((r) => r.id === id)?.amount).toBe(110);
    // An unlocked record of that day uses the corrected rate.
    const fresh = randomUUID();
    await dal.ledger.createLedgerEntry(viewer, fresh, general({ amount: "50" }), TODAY);
    expect((await entry(fresh)).fx_rate_id).toBe(correction);
    // Correcting again with repricing moves the locked records and audits each with both rates.
    const second = randomUUID();
    const done = await dal.currency.correctExchangeRate(viewer, correction, { id: second, rate: "1.11", source: "Bank", reference: "", reason: "Rounding", reprice: true }, TODAY);
    expect(done.records).toEqual([fresh]);
    expect((await entry(fresh)).fx_rate_id).toBe(second);
    expect((await entry(id)).fx_rate_id).toBe(row.fx_rate_id);
    expect(await auditOf(workspace, "ledger_entry.repriced")).toEqual([{ entity_id: fresh, changes: { fields: ["fxRateId"], previousRateId: correction, rateId: second } }]);
    expect((await auditOf(workspace, "exchange_rate.corrected")).map((a) => a.changes)).toEqual([
      expect.objectContaining({ previousRate: "1.1", rate: "1.12", repriced: 0 }),
      expect.objectContaining({ previousRate: "1.12", rate: "1.11", repriced: 1 }),
    ]);
    await expect(dal.currency.correctExchangeRate(viewer, row.fx_rate_id, { id: randomUUID(), rate: "1.3", source: "Bank", reference: "", reason: "x", reprice: false }, TODAY))
      .rejects.toMatchObject({ code: "changed" });
  });

  test("E, F: without a rate the original is saved unconverted and disclosed; the mixed total of converted records is USD 236.25", async () => {
    const { viewer } = await newUser();
    const missing = randomUUID();
    await dal.ledger.createLedgerEntry(viewer, missing, general({ amount: "100", date: "2026-12-11" }), TODAY);
    expect(await entry(missing)).toMatchObject({ amount: "100.00", currency: "EUR", fx_rate_id: null });
    await addRate(viewer, "EUR", "USD", "1.10");
    await addRate(viewer, "PHP", "USD", "0.0175");
    for (const [amount, currency] of [["100", "USD"], ["100", "EUR"], ["1500", "PHP"]]) {
      await dal.ledger.createLedgerEntry(viewer, randomUUID(), general({ amount, currency }), TODAY);
    }
    const { cash } = await projected(viewer);
    expect(cash.find((r) => r.id === missing)).toMatchObject({ amount: 100, currency: "EUR", fx: { status: "missing" } });
    const summary = financialSummary(cash, "USD");
    expect(summary).toMatchObject({ general: 236.25, excluded: 1 });
    // JPY has no minor units: decimals are refused.
    await expect(dal.ledger.createLedgerEntry(viewer, randomUUID(), general({ amount: "1500.50", currency: "JPY" }), TODAY)).rejects.toMatchObject({ code: "invalid" });
  });

  test("M: changing the reporting currency keeps every original row and converts with the new currency's own rates", async () => {
    const { viewer, workspace } = await newUser();
    await addRate(viewer, "EUR", "USD", "1.10");
    await dal.ledger.createLedgerEntry(viewer, randomUUID(), general(), TODAY);
    const snapshot = async () => (await admin.query("SELECT md5(string_agg(t::text, ',' ORDER BY id)) AS h FROM app.ledger_entries t WHERE workspace_id = $1", [workspace])).rows[0].h;
    const before = await snapshot();
    expect(await dal.currency.setReportingCurrency(viewer, "PHP")).toEqual({ reportingCurrency: "PHP" });
    expect(await snapshot()).toBe(before);
    let { cash } = await projected(viewer);
    expect(cash[0]).toMatchObject({ amount: 100, currency: "EUR", fx: { status: "missing", to: "PHP" } });
    await addRate(viewer, "EUR", "PHP", "62.5");
    ({ cash } = await projected(viewer));
    expect(cash[0]).toMatchObject({ amount: 6250, currency: "PHP" });
    await expect(dal.currency.setReportingCurrency(viewer, "XYZ")).rejects.toMatchObject({ code: "invalid" });
    expect((await auditOf(workspace, "workspace.reporting_currency_changed")).map((a) => a.changes)).toEqual([{ fields: ["baseCurrency"], from: "USD", to: "PHP" }]);
  });
});

describe("accounts and trades", () => {
  test("H, R: a EUR account keeps its denomination; R is invariant and report, overview and summary agree in the reporting currency", async () => {
    const { viewer, workspace } = await newUser();
    const created = await addAccount(viewer, { currency: "EUR" });
    expect(created.currency).toBe("EUR");
    await seedTrade(workspace, created.id, DAY, "150.00", "50.00");
    await seedTrade(workspace, created.id, "2026-12-11", "-50.00", "50.00");
    await addRate(viewer, "EUR", "USD", "1.10");
    // The currency of an account with trades stays.
    await expect(dal.accounts.updateAccount(viewer, created.id, values({ currency: "USD" }), firmKey("Alpha Capital"))).rejects.toMatchObject({ code: "invalid" });
    const read = await dal.analytics.loadWorkspaceRecords(viewer);
    const accounts = read.accounts.map(toAccount);
    const { converted, unconverted } = toReportingTrades(read.trades, accounts, rateBook(read.rates), "USD");
    expect(converted.map((t) => [t.net, realizedR(t)])).toEqual([[165, 3]]);
    expect(unconverted.map((t) => [t.net, t.currency, realizedR(t)])).toEqual([[-50, "EUR", -1]]);
    for (const to of ["EUR", "USD", "GBP"]) {
      expect(toReportingTrades(read.trades, accounts, rateBook(read.rates), to).converted.concat(toReportingTrades(read.trades, accounts, rateBook(read.rates), to).unconverted).map(realizedR).sort()).toEqual([-1, 3]);
    }
    const settings: ReportSettings = {
      type: "portfolio", scope: "all", from: "2026-12-01", to: "2026-12-31", strategyId: "all", firm: "all", accountType: "all", category: "all",
      group: "all", status: "all", deductibility: "all", currency: "USD", maskLogins: true, includeTrades: true, includeCertificates: false,
    };
    const report = buildReport({ accounts, trades: converted, cash: [], strategies: [], unconvertedTrades: unconverted }, settings)!;
    expect(report.figures[0].value).toBe(165);
    expect(report.notes.join(" ")).toMatch(/Incomplete conversion: 1 trade has no exchange rate/);
    const overview = overviewData({ accounts, trades: converted, cash: [], period: "all", type: "all", accountId: "all" });
    expect(overview.stats.net).toBe(165);
  });

  test("S, U: balances stay N/A without snapshots; rates and the reporting currency survive a new read (refresh, sign-in)", async () => {
    const { viewer } = await newUser();
    const created = await addAccount(viewer, { type: "Personal Live", size: "", currency: "GBP" });
    await addRate(viewer, "GBP", "USD", "1.27");
    await dal.currency.setReportingCurrency(viewer, "EUR");
    const read = await dal.analytics.loadWorkspaceRecords(viewer);
    expect(read.reportingCurrency).toBe("EUR");
    expect(read.rates).toHaveLength(1);
    expect(toAccount(read.accounts.find((a) => a.id === created.id)!)).toMatchObject({ currency: "GBP", balance: null, equity: null });
  });
});

describe("workspace isolation", () => {
  test("N: another workspace cannot read, use or correct private rates, or see its records", async () => {
    const a = await newUser();
    const b = await newUser();
    const { rates } = await addRate(a.viewer, "EUR", "USD", "1.10");
    expect((await dal.currency.listRates(b.viewer)).rates).toEqual([]);
    await expect(dal.currency.correctExchangeRate(b.viewer, rates[0].id, { id: randomUUID(), rate: "2", source: "x", reference: "", reason: "x", reprice: true }, TODAY))
      .rejects.toMatchObject({ code: "missing" });
    // B's EUR expense on the same day does not find A's rate.
    const id = randomUUID();
    await dal.ledger.createLedgerEntry(b.viewer, id, general(), TODAY);
    expect((await entry(id)).fx_rate_id).toBeNull();
    await asApp(b.viewer, async (app) => {
      expect((await app.query("SELECT count(*)::int AS n FROM app.exchange_rates")).rows[0].n).toBe(0);
      await expect(app.query("UPDATE app.ledger_entries SET fx_rate_id = $1 WHERE id = $2", [rates[0].id, id])).rejects.toMatchObject({ code: "23503" });
    });
    const records: CashRecord[] = (await dal.analytics.loadWorkspaceRecords(b.viewer)).cash;
    expect(records.map((r) => r.id)).toEqual([id]);
  });
});
