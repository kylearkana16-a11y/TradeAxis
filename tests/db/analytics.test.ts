import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields, toAccount, type AccountValues } from "@/lib/accounts/account-input";
import { monthTotals, monthWeeks, spanResult } from "@/lib/analytics/calendar";
import { monthlyValues, monthRange } from "@/lib/analytics/monthly";
import { analyze } from "@/lib/analytics/query";
import type { Account, EnvironmentScope } from "@/lib/domain/types";
import type { GeneralRecordInput } from "@/lib/finance/general";
import { overviewData } from "@/lib/finance/overview";
import { summarizeR } from "@/lib/finance/r-multiple";
import { cashInScope } from "@/lib/finance/scope";
import { applySettlements } from "@/lib/finance/settlement";
import { financialSummary } from "@/lib/finance/summary";
import { buildReport, detailCsv, summaryCsv } from "@/lib/report-builder";
import type { ReportSettings } from "@/lib/reports";

/**
 * P2G: the analytics read every figure from saved records. These tests save synthetic records in a disposable database through the
 * app's restricted role, read them back through the one server read the pages use, and check that Overview, Calendar, Monthly
 * Analytics and Reports, all computed by the shared engine, give the same exact results.
 */
type Viewer = { sub: string };
const admin = new Client(inject("adminUrl"));
let dal: {
  accounts: typeof import("@/server/dal/accounts");
  ledger: typeof import("@/server/dal/ledger");
  trading: typeof import("@/server/dal/trading");
  analytics: typeof import("@/server/dal/analytics");
  currency: typeof import("@/server/dal/currency");
  files: typeof import("@/server/dal/files");
  openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
};
const TODAY = "2026-12-31";
const DECEMBER = monthRange("2026-12");

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  // The restricted role of the running app, never the administrator.
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  dal = {
    accounts: await import("@/server/dal/accounts"),
    ledger: await import("@/server/dal/ledger"),
    trading: await import("@/server/dal/trading"),
    analytics: await import("@/server/dal/analytics"),
    currency: await import("@/server/dal/currency"),
    files: await import("@/server/dal/files"),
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
/** A synthetic trade inserted by the test administrator: the app itself never creates a trade (P2F-R). */
async function seedTrade(workspace: string, account: string, day: string, net: string, risk: string | null, over: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    id: randomUUID(), workspace_id: workspace, account_id: account, trading_day: day, opened_at: `${day}T01:00:00Z`, closed_at: `${day}T01:30:00Z`,
    source_timezone: "Asia/Manila", symbol: "XAUUSD", direction: "Buy", lots: "0.50", entry_price: "2650.1", exit_price: "2655.1",
    recorded_net: net, initial_risk: risk, ...over,
  };
  const keys = Object.keys(row);
  await admin.query(`INSERT INTO app.trades (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
  return row.id as string;
}
const general = (patch: Partial<GeneralRecordInput> = {}) => ({
  scope: "general" as const,
  fields: {
    type: "expense", category: "TradingView", customCategory: "", description: "Pro plan", amount: "14.95", currency: "USD", status: "Paid",
    date: "2026-12-05", accountId: "", recurring: "", deductibility: "potential", reference: "", ...patch,
  } satisfies GeneralRecordInput,
});
const forAccount = (accountId: string, type: string, amount: string, date: string) => ({
  scope: "account" as const,
  fields: { accountId, type, amount, date, reference: "", deductibility: "" },
});
const save = async (viewer: Viewer, draft: Parameters<typeof dal.ledger.createLedgerEntry>[2]) =>
  (await dal.ledger.createLedgerEntry(viewer, randomUUID(), draft, TODAY)).record;
const counts = async (workspace: string) =>
  (
    await admin.query(
      `SELECT (SELECT count(*) FROM app.trades WHERE workspace_id = $1)::int AS trades,
              (SELECT count(*) FROM app.ledger_entries WHERE workspace_id = $1)::int AS ledger,
              (SELECT count(*) FROM app.payout_settlements WHERE workspace_id = $1)::int AS settlements,
              (SELECT count(*) FROM app.audit_events WHERE workspace_id = $1)::int AS audit,
              (SELECT count(*) FROM app.journal_entries WHERE workspace_id = $1)::int AS journal`,
      [workspace],
    )
  ).rows[0];

/** What the pages receive: the one server read, mapped exactly as the workspace store maps it. */
async function pages(viewer: Viewer) {
  const records = await dal.analytics.loadWorkspaceRecords(viewer);
  const accounts: Account[] = records.accounts.map(toAccount);
  return { records, accounts, trades: records.trades, cash: applySettlements(records.cash, records.settlements), strategies: records.strategies };
}
type Pages = Awaited<ReturnType<typeof pages>>;
const settings = (patch: Partial<ReportSettings> = {}): ReportSettings => ({
  type: "portfolio", scope: "all", from: DECEMBER.from, to: DECEMBER.to, strategyId: "all", firm: "all", accountType: "all", category: "all",
  group: "all", status: "all", deductibility: "all", currency: "USD", maskLogins: true, includeTrades: true, includeCertificates: false, ...patch,
});
const reportNet = (p: Pages, patch: Partial<ReportSettings> = {}) =>
  buildReport(p, settings(patch))!.figures.find((f) => f.label === "Realized net P&L")!.value;
const calendarTrades = (p: Pages, environment: EnvironmentScope, scope = "all") =>
  analyze(p, { scope, strategyId: "all", environment, ...DECEMBER }).trades;
const monthly = (p: Pages, metric: "net" | "r", environment: EnvironmentScope = "real", scope = "all") =>
  Object.fromEntries(monthlyValues(metric, 2026, { ...p, scope, environment, type: "all" }, TODAY).map((m) => [m.id, m.value]));

/**
 * One workspace: a real prop account, a real live account and a demo Free Trial account, with trades of different risks, a missing
 * risk, a break-even, a partial loss, execution costs, a November trade, and financial records with a partial payout and a reversal.
 */
async function seedWorkspace() {
  const user = await newUser();
  const { viewer, workspace } = user;
  const prop = await addAccount(viewer);
  const live = await addAccount(viewer, { type: "Personal Live", provider: "IC Markets", label: "IC Live", size: "", openingBalance: "10000", server: "ICM-Live" });
  const demo = await addAccount(viewer, { label: "Alpha Trial", environment: "demo", stage: "Free Trial", server: "Alpha-Demo" });
  const trades = {
    // Risk 50, +150 = +3R. The recorded net is already after its costs, which are stored beside it and never taken off again.
    plus3: await seedTrade(workspace, prop, "2026-12-01", "150.00", "50.00", { commission: "-3.50", swap: "-1.20" }),
    minus1: await seedTrade(workspace, prop, "2026-12-02", "-50.00", "50.00"),
    // Partial loss: -25 on 50 = -0.5R. Monday of the second calendar week.
    half: await seedTrade(workspace, prop, "2026-12-07", "-25.00", "50.00"),
    breakEven: await seedTrade(workspace, live, "2026-12-07", "0.00", "40.00"),
    // A different risk per trade: +300 on 100 = +3R.
    plus3b: await seedTrade(workspace, live, "2026-12-15", "300.00", "100.00"),
    // No original risk: N/A, never inferred and never -1R.
    noRisk: await seedTrade(workspace, live, "2026-12-31", "80.10", null),
    november: await seedTrade(workspace, prop, "2026-11-30", "999.00", "50.00"),
    demo: await seedTrade(workspace, demo, "2026-12-03", "1000.00", "50.00"),
  };
  await save(viewer, forAccount(prop, "expense|Evaluation fee", "99.00", "2026-12-01"));
  await save(viewer, forAccount(live, "transfer|Deposit", "5000.00", "2026-12-01"));
  await save(viewer, general());
  await save(viewer, general({ amount: "20.00", currency: "EUR", category: "Custom category", customCategory: "Data feed", description: "EU data" }));
  const pending = await save(viewer, forAccount(prop, "pending|Payout", "500.00", "2026-12-10"));
  const receipt = (amount: string, receivedDate: string, id = randomUUID()) =>
    dal.ledger.recordPayoutReceipt(viewer, pending.id, { id, amount, receivedDate, recordId: "", reference: "", notes: "" }, TODAY).then(() => id);
  await receipt("300.00", "2026-12-20");
  const wrong = await receipt("200.00", "2026-12-21");
  await dal.ledger.reversePayoutReceipt(viewer, wrong, { kind: "error", reason: "Entered twice", date: "" }, TODAY);
  return { ...user, prop, live, demo, trades, pending: pending.id };
}

describe("database analytics (P2G)", () => {
  let seeded: Awaited<ReturnType<typeof seedWorkspace>>;
  let p: Pages;
  beforeAll(async () => {
    seeded = await seedWorkspace();
    p = await pages(seeded.viewer);
  });

  test("the one read returns exactly what the separate reads return, from one moment, and writes nothing", async () => {
    const before = await counts(seeded.workspace);
    const separate = {
      ...(await dal.accounts.listAccountData(seeded.viewer)),
      ...(await dal.ledger.listLedger(seeded.viewer)),
      ...(await dal.trading.listTrading(seeded.viewer)),
      // P2G-R: the reporting currency and the rate catalog come from the same read.
      ...(await dal.currency.listRates(seeded.viewer)),
      // P2H: certificate metadata comes from the same read.
      certificates: await dal.files.listCertificates(seeded.viewer),
    };
    expect(await dal.analytics.loadWorkspaceRecords(seeded.viewer)).toEqual(separate);
    expect(await counts(seeded.workspace)).toEqual(before);
    expect(Object.keys(dal.analytics)).toEqual(["loadWorkspaceRecords"]);
  });

  test("A, F, L: December net P&L is identical on Overview, Calendar weeks and month, Monthly Analytics and the report", () => {
    const real = calendarTrades(p, "real");
    // 150 - 50 - 25 + 0 + 300 + 80.10: costs are counted once, inside the recorded net.
    expect(monthTotals(real, null, DECEMBER).stats.net).toBe(455.1);
    const weeks = monthWeeks(2026, 11).map((w) => spanResult(real, null, w).stats.net);
    expect(weeks).toEqual([100, -25, 300, 0, 80.1]);
    expect(weeks.reduce((a, b) => Math.round((a + b) * 100) / 100, 0)).toBe(455.1);
    expect(monthly(p, "net")).toMatchObject({ "2026-11": 999, "2026-12": 455.1 });
    expect(reportNet(p)).toBe(455.1);
    // Overview over all time: December plus the November trade, the same records.
    expect(overviewData({ ...p, period: "all", type: "all", accountId: "all" }).stats.net).toBe(1454.1);
    const csv = summaryCsv(buildReport(p, settings())!, settings());
    expect(csv.find((row) => row[6] === "Realized net P&L")?.[7]).toBe(455.1);
    expect(detailCsv(buildReport(p, settings())!)).toHaveLength(1 + 6);
    expect(p.trades.find((t) => t.id === seeded.trades.plus3)).toMatchObject({ net: 150, fees: -4.7, commission: -3.5, swap: -1.2 });
  });

  test("B, C, D, E: realized R is signed per trade, summed, and missing risk is N/A with coverage", () => {
    const real = calendarTrades(p, "real");
    // +3 - 1 - 0.5 + 0 + 3; the trade without risk is left out and counted.
    expect(summarizeR(real)).toEqual({ total: 4.5, covered: 5, count: 6 });
    expect(monthly(p, "r")["2026-12"]).toBe(4.5);
    const byId = Object.fromEntries(p.trades.map((t) => [t.id, t]));
    expect(summarizeR([byId[seeded.trades.minus1], byId[seeded.trades.plus3]]).total).toBe(2);
    expect(summarizeR([byId[seeded.trades.noRisk]])).toEqual({ total: null, covered: 0, count: 1 });
    // Not aggregate P&L over aggregate risk: 455.10 / 290 would be 1.57R.
    expect(summarizeR(real).total).not.toBeCloseTo(455.1 / 290, 2);
  });

  test("G, N: Real, Demo and All stay apart on every view; an account scope shows only that account", () => {
    expect(monthTotals(calendarTrades(p, "demo"), null, DECEMBER).stats.net).toBe(1000);
    expect(monthTotals(calendarTrades(p, "all"), null, DECEMBER).stats.net).toBe(1455.1);
    expect(monthly(p, "net", "demo")["2026-12"]).toBe(1000);
    expect(reportNet(p, { environment: "demo" })).toBe(1000);
    expect(reportNet(p, { environment: "all" })).toBe(1455.1);
    expect(reportNet(p, { environment: "real" })).toBe(455.1);
    const all = overviewData({ ...p, period: "all", type: "all", accountId: "all", environment: "all" });
    expect(all.mixed).toBe(true);
    expect(all.simulated).toBe(true);
    // An account page: its own trades only, the same on Calendar, Monthly Analytics and the report.
    expect(monthTotals(calendarTrades(p, "real", seeded.live), null, DECEMBER).stats.net).toBe(380.1);
    expect(monthly(p, "net", "real", seeded.live)["2026-12"]).toBe(380.1);
    expect(reportNet(p, { scope: seeded.live })).toBe(380.1);
    expect(reportNet(p, { scope: "prop" })).toBe(75);
  });

  test("H, I, J, K, P: finances count received cash once, keep pending apart, drop a reversed receipt, take no trade P&L and keep currencies apart", async () => {
    const summary = financialSummary(cashInScope(p.cash, p.accounts, "all"));
    expect(summary).toMatchObject({ payouts: 300, pending: 200, expenses: 113.95, excluded: 1 });
    expect(summary.net).toBe(186.05);
    expect(financialSummary(cashInScope(p.cash, p.accounts, "all"), "EUR")).toMatchObject({ expenses: 20 });
    // Five ledger rows and two receipts were saved; eight trades added no financial record.
    expect(await counts(seeded.workspace)).toMatchObject({ trades: 8, ledger: 5, settlements: 2 });
    const report = buildReport(p, settings({ type: "financial" }))!;
    expect(report.currency).toBe("USD");
    // Financial reports are real only: a demo scope falls back to all accounts.
    expect(buildReport(p, settings({ type: "financial", scope: seeded.demo }))!.figures).toEqual(report.figures);
  });

  test("O: a recorded snapshot is the only source of balance and equity; none recorded stays unknown", async () => {
    expect(p.accounts.map((a) => [a.balance, a.equity, a.observedAt])).toEqual([[null, null, null], [null, null, null], [null, null, null]]);
    const snap = (observed: string, balance: string, equity: string | null) =>
      admin.query("INSERT INTO app.account_snapshots (workspace_id, account_id, observed_at, balance, equity, source) VALUES ($1, $2, $3, $4, $5, 'sync')", [
        seeded.workspace, seeded.live, observed, balance, equity,
      ]);
    await snap("2026-12-30T10:00:00Z", "10300.00", "10310.55");
    await snap("2026-12-31T10:00:00Z", "10380.10", null);
    const live = (await pages(seeded.viewer)).accounts.find((a) => a.id === seeded.live)!;
    expect(live).toMatchObject({ balance: 10380.1, equity: null, observedAt: "2026-12-31T10:00:00.000Z" });
    expect((await pages(seeded.viewer)).accounts.find((a) => a.id === seeded.prop)).toMatchObject({ balance: null, equity: null });
    await admin.query("DELETE FROM app.account_snapshots WHERE workspace_id = $1", [seeded.workspace]);
  });

  test("R: a saved journal risk or strategy changes the figures on the next read, and nothing else", async () => {
    const { viewer } = seeded;
    const strategy = await dal.trading.saveStrategy(viewer, randomUUID(), {
      name: "Breakout", description: "", instruments: "XAUUSD", timeframe: "M15", rr: "", target: "Custom", maxTrades: "", risk: "", breakEven: "", entry: "", exit: "", session: "",
    }, []);
    const journal = { notes: "", lesson: "", improvements: "", plannedRr: "", plannedRisk: "", plannedReward: "" };
    await dal.trading.saveJournalEntry(viewer, seeded.trades.noRisk, { ...journal, strategyId: null, initialRisk: "40.05" });
    await dal.trading.saveJournalEntry(viewer, seeded.trades.plus3, { ...journal, strategyId: strategy.strategy.id, initialRisk: "50.00" });
    const after = await pages(viewer);
    // 80.10 on 40.05 = +2R; every trade now has a risk.
    expect(summarizeR(calendarTrades(after, "real"))).toEqual({ total: 6.5, covered: 6, count: 6 });
    expect(monthly(after, "r")["2026-12"]).toBe(6.5);
    expect(reportNet(after, { type: "strategy", strategyId: strategy.strategy.id })).toBe(150);
    // P&L, trade count and finances are unchanged; no trade was created.
    expect(reportNet(after)).toBe(455.1);
    expect(after.trades).toHaveLength(p.trades.length);
    expect(financialSummary(cashInScope(after.cash, after.accounts, "all")).net).toBe(186.05);
  });

  test("S, U: another workspace reads nothing of this one; an empty workspace stays empty and a failure is thrown, not emptied", async () => {
    const other = await newUser();
    const empty = await dal.analytics.loadWorkspaceRecords(other.viewer);
    expect(empty).toEqual({ firms: [], accounts: [], cash: [], settlements: {}, trades: [], strategies: [], assignments: {}, journal: {}, reportingCurrency: "USD", rates: [], certificates: [] });
    const none = await pages(other.viewer);
    expect(reportNet(none)).toBeNull();
    expect(monthly(none, "net")["2026-12"]).toBeNull();
    await expect(dal.analytics.loadWorkspaceRecords({ sub: randomUUID() })).rejects.toMatchObject({ code: "missing" });
  });
});
