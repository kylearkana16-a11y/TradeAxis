import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields, toAccount, type AccountValues } from "@/lib/accounts/account-input";
import { monthTotals, monthWeeks, spanResult } from "@/lib/analytics/calendar";
import { monthlyValues, monthRange } from "@/lib/analytics/monthly";
import { analyze } from "@/lib/analytics/query";
import type { Account, CashRecord, EnvironmentScope, Trade } from "@/lib/domain/types";
import { rateBook, toReportingCash, toReportingTrades } from "@/lib/finance/fx";
import type { GeneralRecordInput } from "@/lib/finance/general";
import { overviewData } from "@/lib/finance/overview";
import { realizedR, summarizeR } from "@/lib/finance/r-multiple";
import { cashInScope } from "@/lib/finance/scope";
import { applySettlements } from "@/lib/finance/settlement";
import { deductibilityTotals, financialSummary } from "@/lib/finance/summary";
import { SUPPORTED_CURRENCIES } from "@/lib/finance/currency";
import { buildReport, detailCsv, summaryCsv } from "@/lib/report-builder";
import type { ReportSettings } from "@/lib/reports";

/**
 * P2G-R acceptance, kept as reusable tests (first run in the P2G-R automated acceptance). One synthetic workspace through the restricted
 * app role; every expected value below was worked out by hand from the fixture rates (shown in the comments), never taken from the app's
 * own calculation. Rounding policy: each record converted once, half away from zero to minor units; totals add the rounded values.
 * The signed-in browser counterpart is tests/auth/workspace-z-acceptance.spec.ts.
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
const TODAY = "2026-12-31";
const DECEMBER = monthRange("2026-12");
const RATE_DAYS = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-15", "2026-12-16", "2026-12-20", "2026-12-22"];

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
const values = (raw: Record<string, string>): AccountValues => {
  const parsed = parseAccountFields(
    {
      type: "Prop Evaluation", provider: "Alpha Capital", label: "Alpha 50K", login: String(Math.floor(Math.random() * 1e9)), server: "Alpha-Live",
      status: "Created", size: "50000", openedOn: "2026-11-01", openingBalance: "", ...raw,
    },
    TODAY,
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.value;
};
const addAccount = async (viewer: Viewer, raw: Record<string, string> = {}) => {
  const v = values(raw);
  return (await dal.accounts.createAccount(viewer, v, firmKey(v.providerName))).account.id;
};
async function seedTrade(workspace: string, account: string, day: string, net: string, risk: string | null, over: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    id: randomUUID(), workspace_id: workspace, account_id: account, trading_day: day, opened_at: `${day}T01:00:00Z`, closed_at: `${day}T01:30:00Z`,
    source_timezone: "Asia/Manila", symbol: "XAUUSD", direction: "Buy", recorded_net: net, initial_risk: risk, ...over,
  };
  const keys = Object.keys(row);
  await admin.query(`INSERT INTO app.trades (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
  return row.id as string;
}
const general = (patch: Partial<GeneralRecordInput> = {}) => ({
  scope: "general" as const,
  fields: {
    type: "expense", category: "TradingView", customCategory: "", description: "Fixture", amount: "100", currency: "USD", status: "Paid",
    date: "2026-12-10", accountId: "", recurring: "", deductibility: "potential", reference: "", ...patch,
  } satisfies GeneralRecordInput,
  rate: { rate: "", source: "" },
});
const forAccount = (accountId: string, type: string, amount: string, date: string) => ({
  scope: "account" as const,
  fields: { accountId, type, amount, date, reference: "", deductibility: "" },
});
const save = async (viewer: Viewer, draft: Parameters<typeof dal.ledger.createLedgerEntry>[2], id = randomUUID()) =>
  (await dal.ledger.createLedgerEntry(viewer, id, draft, TODAY)).record;
const addRate = (viewer: Viewer, base: string, quote: string, rate: string, date: string) =>
  dal.currency.createExchangeRate(viewer, { id: randomUUID(), base, quote, date, rate, source: "Acceptance fixture", reference: "" }, TODAY);

/** Exactly what the pages receive in a reporting currency: the one server read, settlements applied, converted once. */
async function pages(viewer: Viewer, to?: string) {
  const read = await dal.analytics.loadWorkspaceRecords(viewer);
  const currency = to ?? read.reportingCurrency;
  const accounts: Account[] = read.accounts.map(toAccount);
  const book = rateBook(read.rates);
  const { converted, unconverted } = toReportingTrades(read.trades, accounts, book, currency);
  const cash = toReportingCash(applySettlements(read.cash, read.settlements), book, currency);
  return { read, currency, accounts, trades: converted as Trade[], unconvertedTrades: unconverted as Trade[], cash: cash as CashRecord[], strategies: read.strategies };
}
type Pages = Awaited<ReturnType<typeof pages>>;
const settings = (p: Pages, patch: Partial<ReportSettings> = {}): ReportSettings => ({
  type: "portfolio", scope: "all", from: DECEMBER.from, to: DECEMBER.to, strategyId: "all", firm: "all", accountType: "all", category: "all",
  group: "all", status: "all", deductibility: "all", currency: p.currency, maskLogins: true, includeTrades: true, includeCertificates: false, ...patch,
});
const figure = (p: Pages, label: string, patch: Partial<ReportSettings> = {}) =>
  buildReport(p, settings(p, patch))!.figures.find((f) => f.label === label)?.value;
const calendar = (p: Pages, environment: EnvironmentScope, scope = "all", strategyId = "all") =>
  analyze(p, { scope, strategyId, environment, ...DECEMBER }).trades;
const monthly = (p: Pages, metric: "net" | "r", environment: EnvironmentScope = "real", scope = "all") =>
  Object.fromEntries(monthlyValues(metric, 2026, { ...p, scope, environment, type: "all" }, TODAY).map((m) => [m.id, m.value]));
const sum2 = (xs: number[]) => xs.reduce((a, b) => Math.round((a + b) * 100) / 100, 0);

let fx: Awaited<ReturnType<typeof seed>>;
async function seed() {
  const { viewer, workspace } = await newUser();
  const prop = await addAccount(viewer);
  const live = await addAccount(viewer, { type: "Personal Live", provider: "IC Markets", label: "IC Live", size: "", openingBalance: "10000", server: "ICM-Live" });
  const demo = await addAccount(viewer, { label: "Alpha Trial", environment: "demo", stage: "Free Trial", server: "Alpha-Demo" });
  for (const day of RATE_DAYS) await addRate(viewer, "EUR", "USD", "1.10", day);
  await addRate(viewer, "PHP", "USD", "0.0175", "2026-12-10");
  await addRate(viewer, "JPY", "USD", "0.0065", "2026-12-10");
  const strat = (await admin.query("INSERT INTO app.strategies (workspace_id, name, name_key) VALUES ($1, 'Breakout', 'breakout') RETURNING id", [workspace])).rows[0].id;
  const t = {
    // Costs stored beside the recorded net; the net is already after them.
    t1: await seedTrade(workspace, prop, "2026-12-03", "250.00", "100.00", { commission: "-7.00", swap: "-2.00", planned_rr: "3.00", strategy_id: strat }),
    t2: await seedTrade(workspace, prop, "2026-12-09", "-100.00", "100.00", { strategy_id: strat }),
    t3: await seedTrade(workspace, prop, "2026-12-16", "40.00", null),
    t4: await seedTrade(workspace, live, "2026-12-22", "-60.00", "30.00"),
    t5: await seedTrade(workspace, demo, "2026-12-04", "900.00", "300.00"),
  };
  const ids = {
    e1: (await save(viewer, general({ amount: "100.00", currency: "USD", deductibility: "potential" }))).id,
    e2: (await save(viewer, general({ amount: "200.00", currency: "EUR", deductibility: "unreviewed" }))).id,
    e3: (await save(viewer, general({ amount: "3000.00", currency: "PHP", deductibility: "non" }))).id,
    e4: (await save(viewer, general({ amount: "10000", currency: "JPY", deductibility: "potential" }))).id,
    e5: (await save(viewer, general({ amount: "100.00", currency: "EUR", deductibility: "partial", deductibleValue: "25", deductibleUnit: "percent" }))).id,
    e6: (await save(viewer, general({ amount: "50.00", currency: "CHF", deductibility: "unreviewed" }))).id,
    r1: (await save(viewer, general({ type: "refund", amount: "20.00", currency: "EUR", deductibility: "" }))).id,
    u1: (await save(viewer, general({ amount: "40.00", currency: "USD", status: "Unpaid" }))).id,
  };
  await save(viewer, forAccount(prop, "expense|Evaluation fee", "300.00", "2026-12-01"));
  const pending = await save(viewer, forAccount(prop, "pending|Payout", "1000.00", "2026-12-05"));
  await save(viewer, forAccount(prop, "refund|Refund", "50.00", "2026-12-09"));
  await save(viewer, forAccount(live, "transfer|Deposit", "5000.00", "2026-12-01"));
  await save(viewer, forAccount(live, "liveExpense|Broker platform fee", "25.00", "2026-12-02"));
  await save(viewer, forAccount(live, "transfer|Withdrawal", "1200.00", "2026-12-20"));
  const receipt = (amount: string, receivedDate: string, id = randomUUID()) =>
    dal.ledger.recordPayoutReceipt(viewer, pending.id, { id, amount, receivedDate, recordId: "", reference: "", notes: "" }, TODAY).then(() => id);
  await receipt("600.00", "2026-12-08");
  const wrong = await receipt("400.00", "2026-12-15");
  await dal.ledger.reversePayoutReceipt(viewer, wrong, { kind: "error", reason: "Recorded twice", date: "" } as never, TODAY);
  return { viewer, workspace, prop, live, demo, strat, t, ids, pending: pending.id };
}

beforeAll(async () => {
  fx = await seed();
}, 120_000);

describe("2. currency conversion", () => {
  test("default USD; every supported currency is accepted and read back in a new transaction; unsupported refused", async () => {
    const { viewer } = await newUser();
    expect((await dal.analytics.loadWorkspaceRecords(viewer)).reportingCurrency).toBe("USD");
    expect(SUPPORTED_CURRENCIES).toHaveLength(10);
    for (const c of SUPPORTED_CURRENCIES) {
      await dal.currency.setReportingCurrency(viewer, c);
      expect((await dal.analytics.loadWorkspaceRecords(viewer)).reportingCurrency).toBe(c);
    }
    for (const bad of ["XYZ", "usd", "", "BTC"]) await expect(dal.currency.setReportingCurrency(viewer, bad)).rejects.toMatchObject({ code: "invalid" });
  });

  test("rates: duplicate (incl. inverse) and invalid rejected; same-currency is rate 1; JPY decimals and USD 3 decimals refused", async () => {
    const { viewer } = await newUser();
    await addRate(viewer, "GBP", "USD", "1.25", "2026-12-10");
    await expect(addRate(viewer, "GBP", "USD", "1.26", "2026-12-10")).rejects.toMatchObject({ code: "duplicate" });
    await expect(addRate(viewer, "USD", "GBP", "0.8", "2026-12-10")).rejects.toMatchObject({ code: "duplicate" });
    for (const r of ["0", "-1", "abc", "1e2", ""]) await expect(addRate(viewer, "GBP", "USD", r, "2026-12-11"), r).rejects.toMatchObject({ code: "invalid" });
    await expect(addRate(viewer, "GBP", "USD", "1.2", "2027-01-05")).rejects.toMatchObject({ code: "invalid" });
    await expect(save(viewer, general({ amount: "1000.5", currency: "JPY" }))).rejects.toMatchObject({ code: "invalid" });
    await expect(save(viewer, general({ amount: "10.005", currency: "USD" }))).rejects.toMatchObject({ code: "invalid" });
    const usd = await save(viewer, general({ amount: "12.34" }));
    const p = await pages(viewer, "USD");
    expect(p.cash.find((r) => r.id === usd.id)).toMatchObject({ amount: 12.34 });
  });

  test("originals preserved in the database; conversion follows the record's own day", async () => {
    const rows = (await admin.query("SELECT id, amount::text, currency, fx_rate_id IS NOT NULL AS locked FROM app.ledger_entries WHERE workspace_id = $1", [fx.workspace])).rows;
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by[fx.ids.e2]).toMatchObject({ amount: "200.00", currency: "EUR", locked: true });
    expect(by[fx.ids.e3]).toMatchObject({ amount: "3000.00", currency: "PHP", locked: true });
    expect(by[fx.ids.e4]).toMatchObject({ amount: "10000.00", currency: "JPY", locked: true });
    expect(by[fx.ids.e6]).toMatchObject({ amount: "50.00", currency: "CHF", locked: false });
    const p = await pages(fx.viewer, "USD");
    const c = Object.fromEntries(p.cash.map((r) => [r.id, r]));
    // 200 × 1.10 = 220.00; 3000 × 0.0175 = 52.50; 10000 × 0.0065 = 65.00; 100 × 1.10 = 110.00 (25% → 27.50); refund 20 × 1.10 = 22.00
    expect([c[fx.ids.e2].amount, c[fx.ids.e3].amount, c[fx.ids.e4].amount, c[fx.ids.e5].amount, c[fx.ids.r1].amount]).toEqual([220, 52.5, 65, 110, 22]);
    expect(c[fx.ids.e5].deductibleAmount).toBe(27.5);
    expect(c[fx.ids.e6]).toMatchObject({ amount: 50, currency: "CHF", fx: { status: "missing" } });
    expect(c[fx.ids.e2].native).toMatchObject({ amount: 200, currency: "EUR" });
  });
});

describe("3. financial calculations (USD, hand-computed)", () => {
  test("summary", async () => {
    const p = await pages(fx.viewer, "USD");
    const s = financialSummary(cashInScope(p.cash, p.accounts, "all"), "USD");
    // general paid = 100 + 220 + 52.50 + 65 + 110 = 547.50; CHF 50 excluded
    // prop: fee 300, received 600 (400 reversed as error), refund 50, pending 1000 − 600 = 400
    // live: deposit 5000, withdrawal 1200, fee 25
    // expenses = 300 + 25 + 547.50 = 872.50; refunds = 50 + 22 = 72; net = 600 + 72 − 872.50 = −200.50
    expect(s).toMatchObject({ general: 547.5, generalRefunds: 22, expenses: 872.5, payouts: 600, refunds: 72, net: -200.5, pending: 400, unpaid: 40, excluded: 1 });
    expect(s.prop).toMatchObject({ expenses: 300, payouts: 600, refunds: 50, pending: 400 });
    expect(s.live).toMatchObject({ deposits: 5000, withdrawals: 1200, expenses: 25 });
    expect(s.margin).toBeCloseTo((-200.5 / 600) * 100, 10);
    expect(s.roi).toBeCloseTo((-200.5 / 872.5) * 100, 10);
  });

  test("deductibility", async () => {
    const p = await pages(fx.viewer, "USD");
    // account fees 300 + 25 are expenses awaiting review: unreviewed 220 + 325 = 545, actual 547.50 + 325 = 872.50; potential 100 + 65 = 165, partial 110, non 52.50; deductible 165 + 27.50 = 192.50; non-deductible 52.50 + 82.50 = 135
    expect(deductibilityTotals(cashInScope(p.cash, p.accounts, "all"), "USD")).toMatchObject({
      unreviewed: 545, potential: 165, partial: 110, non: 52.5, actual: 872.5, deductible: 192.5, nonDeductible: 135, partialMissing: 0,
    });
  });

  test("account-specific scope and financial report agree with the summary", async () => {
    const p = await pages(fx.viewer, "USD");
    expect(financialSummary(cashInScope(p.cash, p.accounts, fx.prop), "USD")).toMatchObject({ expenses: 300, payouts: 600, refunds: 50, pending: 400 });
    expect(financialSummary(cashInScope(p.cash, p.accounts, fx.live), "USD").live).toMatchObject({ deposits: 5000, withdrawals: 1200, expenses: 25 });
    const fin = buildReport(p, settings(p, { type: "financial" }))!;
    const vals = Object.fromEntries(fin.figures.map((f) => [f.label, f.value]));
    expect(JSON.stringify(vals)).toMatch(/-200\.5/);
    expect(fin.notes.join(" ")).toMatch(/Incomplete conversion/);
    const csv = summaryCsv(fin, settings(p, { type: "financial" }));
    // Money figures are exact in the CSV; percentages are exported to 4 decimals (−200.50 / 872.50 = −22.9799…%).
    for (const f of fin.figures) {
      const want = f.format === "percent" ? Math.round(f.value! * 1e4) / 1e4 : f.value;
      expect(csv.some((row) => row.includes(f.label) && row.includes(want as never)), f.label).toBe(true);
    }
  });

  test("EUR reporting: inverse same-day rate, per-record rounding, PHP/JPY/CHF missing (no cross rates)", async () => {
    const p = await pages(fx.viewer, "EUR");
    const s = financialSummary(cashInScope(p.cash, p.accounts, "all"), "EUR");
    // fee 300/1.1 = 272.73; platform 25/1.1 = 22.73; USD 100/1.1 = 90.91; EUR 200 + 100 → general 390.91
    // expenses = 272.73 + 22.73 + 390.91 = 686.37; receipt 600/1.1 = 545.45; refunds 50/1.1 = 45.45 + 20 = 65.45
    // net = 545.45 + 65.45 − 686.37 = −75.47; excluded PHP, JPY, CHF = 3
    expect(s).toMatchObject({ general: 390.91, expenses: 686.37, payouts: 545.45, refunds: 65.45, net: -75.47, excluded: 3 });
    expect(s.live).toMatchObject({ deposits: 4545.45, withdrawals: 1090.91 });
  });
});

describe("4. trading calculations", () => {
  test("net counts costs once, R signed and summed, missing risk N/A, planned RR separate, demo isolated", async () => {
    const p = await pages(fx.viewer, "USD");
    const by = Object.fromEntries(p.trades.map((t) => [t.id, t]));
    expect(by[fx.t.t1]).toMatchObject({ net: 250, commission: -7, swap: -2, fees: -9 });
    expect([fx.t.t1, fx.t.t2, fx.t.t3, fx.t.t4, fx.t.t5].map((id) => realizedR(by[id]))).toEqual([2.5, -1, null, -2, 3]);
    expect(by[fx.t.t1].plannedRr).toBe(3);
    const real = calendar(p, "real");
    expect(real.map((t) => t.id).sort()).toEqual([fx.t.t1, fx.t.t2, fx.t.t3, fx.t.t4].sort());
    expect(summarizeR(real)).toEqual({ total: -0.5, covered: 3, count: 4 });
    expect(summarizeR(calendar(p, "demo"))).toEqual({ total: 3, covered: 1, count: 1 });
    const ledgerRows = (await admin.query("SELECT count(*)::int AS n FROM app.ledger_entries WHERE workspace_id = $1", [fx.workspace])).rows[0].n;
    expect(ledgerRows).toBe(8 + 6); // eight general + six account records: five trades created none
  });

  test("R unchanged when the reporting currency changes; EUR net = sum of per-trade rounded values", async () => {
    const eur = await pages(fx.viewer, "EUR");
    const real = calendar(eur, "real");
    expect(summarizeR(real)).toEqual({ total: -0.5, covered: 3, count: 4 });
    // 250/1.1 = 227.27; −100/1.1 = −90.91; 40/1.1 = 36.36; −60/1.1 = −54.55 → 118.17 (not 130/1.1 = 118.18)
    expect(monthTotals(real, null, DECEMBER).stats.net).toBe(118.17);
    expect(figure(eur, "Realized net P&L")).toBe(118.17);
  });
});

describe("5. cross-page reconciliation (USD)", () => {
  test("Overview, Accounts/Details, Prop Firms, Calendar (weeks + month), Monthly, Strategies, Reports HTML/CSV agree", async () => {
    const p = await pages(fx.viewer, "USD");
    // real 250 − 100 + 40 − 60 = 130; prop 190; live −60; demo 900; all 1030
    const real = calendar(p, "real");
    expect(monthTotals(real, null, DECEMBER).stats.net).toBe(130);
    const weeks = monthWeeks(2026, 11).map((w) => spanResult(real, null, w).stats.net);
    expect(weeks).toEqual([250, -100, 40, -60, 0]);
    expect(sum2(weeks)).toBe(130);
    expect(monthly(p, "net")["2026-12"]).toBe(130);
    expect(monthly(p, "r")["2026-12"]).toBe(-0.5);
    expect(overviewData({ ...p, period: "all", type: "all", accountId: "all" }).stats.net).toBe(130);
    expect(figure(p, "Realized net P&L")).toBe(130);
    expect(monthTotals(calendar(p, "real", fx.prop), null, DECEMBER).stats.net).toBe(190);
    expect(figure(p, "Realized net P&L", { scope: fx.prop })).toBe(190);
    expect(monthly(p, "net", "real", fx.live)["2026-12"]).toBe(-60);
    expect(monthTotals(calendar(p, "real", "prop"), null, DECEMBER).stats.net).toBe(190);
    expect(figure(p, "Realized net P&L", { scope: "prop" })).toBe(190);
    expect(monthTotals(calendar(p, "demo"), null, DECEMBER).stats.net).toBe(900);
    expect(figure(p, "Realized net P&L", { environment: "demo" })).toBe(900);
    expect(monthTotals(calendar(p, "all"), null, DECEMBER).stats.net).toBe(1030);
    // Strategy Breakout = t1 + t2 = 150, R 1.5
    const strat = calendar(p, "real", "all", fx.strat);
    expect([monthTotals(strat, null, DECEMBER).stats.net, summarizeR(strat).total]).toEqual([150, 1.5]);
    expect(figure(p, "Realized net P&L", { strategyId: fx.strat })).toBe(150);
    const report = buildReport(p, settings(p))!;
    const csv = summaryCsv(report, settings(p));
    expect(csv.find((row) => row.includes("Realized net P&L"))).toContain(130);
    expect(detailCsv(report)).toHaveLength(1 + 4);
  });
});

describe("9. isolation", () => {
  test("another workspace reads nothing of this one", async () => {
    const other = await newUser();
    const read = await dal.analytics.loadWorkspaceRecords(other.viewer);
    expect([read.accounts.length, read.trades.length, read.cash.length, read.rates.length, read.strategies.length]).toEqual([0, 0, 0, 0, 0]);
    await expect(dal.currency.correctExchangeRate(other.viewer, (await dal.currency.listRates(fx.viewer)).rates[0].id,
      { id: randomUUID(), rate: "2", source: "x", reference: "", reason: "x", reprice: true }, TODAY)).rejects.toMatchObject({ code: "missing" });
  });
});
