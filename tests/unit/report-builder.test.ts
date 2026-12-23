import { expect, test } from "vitest";
import type { CashRecord } from "@/lib/domain/types";
import { portfolioReturns } from "@/lib/analytics/returns";
import { toCsv } from "@/lib/files";
import { financialSummary } from "@/lib/finance/summary";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureStrategies as strategies } from "@/lib/fixtures/strategies";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";
import { buildReport, detailCsv, monthsBetween, periodOf, rangeOf, REPORT_TYPES, summaryCsv, type BuiltReport, type ReportType } from "@/lib/report-builder";
import type { ReportSettings } from "@/lib/reports";

const settings: ReportSettings = {
  type: "financial",
  scope: "all",
  from: "2026-11-01",
  to: "2026-12-19",
  strategyId: "all",
  firm: "all",
  accountType: "all",
  category: "all",
  group: "all",
  status: "all",
  deductibility: "all",
  currency: "USD",
  maskLogins: true,
  includeTrades: false,
  includeCertificates: false,
};
const general = (patch: Partial<CashRecord>): CashRecord => ({
  id: "G", date: "2026-12-06", account: "", kind: "FX Replay", group: "overhead", amount: 35, status: "Paid", source: "Manual preview", ...patch,
});
const extra = [
  general({ id: "G1", recurring: "month", deductibility: "potential" }),
  general({ id: "G2", kind: "Internet expenses", amount: 1500, currency: "PHP" }),
  general({ id: "G3", kind: "Market data", amount: 20, group: "payable", status: "Unpaid" }),
];
const source = { accounts, trades, strategies, cash: [...cash, ...extra] };
const build = (patch: Partial<ReportSettings> = {}) => buildReport(source, { ...settings, ...patch })!;
const value = (report: BuiltReport, label: string) => report.figures.find((f) => f.label === label)!.value;
const table = (report: BuiltReport, title: string) => report.tables.find((t) => t.title === title)!;

test("the financial summary equals the shared summary and keeps transfers, pending and unpaid apart", () => {
  const report = build();
  const shared = financialSummary(source.cash);
  expect(value(report, "Total paid expenses")).toBe(1309);
  expect(value(report, "Net financial result")).toBe(1040);
  expect([shared.expenses, shared.net]).toEqual([1309, 1040]);
  expect(value(report, "Financial ROI")).toBeCloseTo((1040 / 1309) * 100);
  expect(table(report, "Shown separately, not in the result").rows).toEqual([
    ["Broker deposits", 500], ["Broker withdrawals", 0], ["Pending payouts", 750], ["Unpaid general expenses", 20],
  ]);
  // P2G-R: the PHP expense has no rate for its date, so it is disclosed, by currency, and left out of the partial totals.
  expect(report.notes.join(" ")).toContain("Incomplete conversion: these totals are partial. 1 record has no exchange rate for its date and is left out (−₱1,500.00).");
});

test("income, expense and monthly rows add up to their totals", () => {
  for (const type of Object.keys(REPORT_TYPES) as ReportType[]) {
    for (const t of build({ type }).tables) {
      t.total?.forEach((total, i) => {
        const [, format] = t.columns[i];
        if (typeof total !== "number" || !["money", "signed", "count"].includes(format)) return;
        expect(t.rows.reduce((sum, row) => sum + (row[i] as number), 0), `${type} / ${t.title} / ${t.columns[i][0]}`).toBeCloseTo(total, 2);
      });
    }
  }
});

test("expense report splits categories, months, kinds and reviews", () => {
  const report = build({ type: "expense" });
  expect(value(report, "Total paid expenses")).toBe(1309);
  expect(value(report, "Average per month")).toBe(654.5);
  expect(table(report, "Expenses by category").rows[0]).toEqual(["Evaluation fee", 3, 997, (997 / 1309) * 100]);
  expect(table(report, "Monthly expenses").rows).toEqual([
    ["2026-11", 399, 0, 0, 399, null],
    ["2026-12", 846, 0, 64, 910, 511],
  ]);
  expect(table(report, "Deductibility review").rows).toEqual([
    ["Needs review", 6, 1274], ["Deductible", 1, 35], ["Partially deductible", 0, 0], ["Non-deductible", 0, 0],
  ]);
  expect(table(report, "Recurring expenses").rows).toEqual([["FX Replay", "", "Every month", "2026-12-06", 35]]);
});

test("filters narrow the records, and account filters leave out whole-business records", () => {
  expect(value(build({ type: "expense", category: "FX Replay" }), "Total paid expenses")).toBe(35);
  expect(value(build({ type: "expense", deductibility: "potential" }), "Total paid expenses")).toBe(35);
  // P2G-R: a financial report is always in the reporting currency; choosing another code never reports it unconverted.
  expect(value(build({ type: "expense", currency: "PHP" }), "Total paid expenses")).toBe(1309);
  expect(value(build({ group: "payout" }), "Total paid expenses")).toBe(0);
  expect(value(build({ group: "payout" }), "Financial ROI")).toBeNull();
  expect(value(build({ status: "Pending" }), "Net financial result")).toBe(0);
  expect(value(build({ scope: "acg" }), "Total paid expenses")).toBe(149);
  expect(value(build({ accountType: "Personal Live" }), "Total paid expenses")).toBe(29);
  const firm = accounts.find((a) => a.id === "acg")!.name;
  const own = new Set(accounts.filter((a) => a.name === firm).map((a) => a.label));
  expect(build({ firm }).detail.rows.every((row) => own.has(row[4] as string))).toBe(true);
  // A filter that the report does not offer is never applied behind the owner's back.
  expect(value(build({ type: "financial", category: "FX Replay" }), "Total paid expenses")).toBe(1309);
  expect(build({ type: "strategy", strategyId: "snr" }).detail.rows).toHaveLength(trades.filter((t) => t.strategyId === "snr").length);
  expect(build({ to: "2026-01-01" })).toBeNull();
});

test("prop, live and general reports keep their own records", () => {
  const prop = build({ type: "propFinance" });
  expect(value(prop, "Net prop cash")).toBe(1104);
  expect(value(prop, "Prop ROI")).toBeCloseTo((1104 / 1245) * 100);
  const live = build({ type: "liveFinance" });
  expect(value(live, "Net funding")).toBe(500);
  const traded = trades.filter((t) => t.account === "personal").reduce((sum, t) => sum + t.net, 0);
  expect(table(live, "Funding and trading by account").rows.find((r) => r[1] === 500)![5]).toBeCloseTo(traded);
  const own = build({ type: "general" });
  expect([value(own, "Paid general expenses"), value(own, "Unpaid")]).toEqual([64, 20]);
});

test("reports carry financial profit margin and profit retention as separate figures", () => {
  for (const type of ["financial", "propFinance"] as const) {
    const report = build({ type });
    const monthly = table(report, "Monthly result");
    const at = monthly.columns.findIndex(([name]) => name === "Financial profit margin");
    const [net, payouts] = [monthly.total![4] as number, monthly.total![2] as number];
    expect(monthly.total![at], type).toBeCloseTo((net / payouts) * 100, 10);
    // November has costs and no payout.
    expect(monthly.rows[0].slice(0, 3), type).toEqual(["2026-11", 399, 0]);
    expect(monthly.rows[0][at], type).toBeNull();
    expect(report.notes.join(" "), type).toContain("not a trading return");
  }
  const byAccount = table(build({ type: "account" }), "Performance by account");
  const at = byAccount.columns.findIndex(([name]) => name === "Profit retention");
  accounts.forEach((a, i) => {
    const { net, grossProfit } = tradeStats(trades.filter((t) => t.account === a.id));
    if (grossProfit) expect(byAccount.rows[i][at], a.id).toBeCloseTo((net / grossProfit) * 100, 10);
    else expect(byAccount.rows[i][at], a.id).toBeNull();
  });
  for (const type of ["strategy", "analytics"] as const) expect(table(build({ type }), "Performance by strategy").columns.map(([name]) => name)).toContain("Profit retention");
});

test("account and analytics reports reconcile with the trades and mask logins", () => {
  const net = trades.reduce((sum, t) => sum + t.net, 0);
  for (const type of ["account", "strategy", "analytics"] as const) expect(value(build({ type }), "Realized net P&L")).toBeCloseTo(net);
  expect(toCsv(summaryCsv(build({ type: "account" }), settings))).not.toContain("87041026");
  expect(toCsv(summaryCsv(build({ type: "account", maskLogins: false }), settings))).toContain("87041026");
  // All accounts together are one portfolio.
  const gain = portfolioReturns(accounts, source, { from: settings.from, to: settings.to })!.gain;
  expect(table(build({ type: "analytics" }), "Risk").rows[0][0]).toBe(gain);
  expect(table(build({ type: "analytics", scope: "acg" }), "Risk").rows[0][0]).not.toBeNull();
});

test("CSV totals come from the same numbers as the page", () => {
  const report = build();
  const summary = summaryCsv(report, settings);
  expect(summary).toContainEqual(["Financial Summary", "2026-11-01", "2026-12-19", "USD", "Income and expenses", "Net financial result", "Amount", 1040]);
  const [header, ...rows] = detailCsv(report);
  // 13 counted records plus the unconverted PHP expense, which keeps its original amount and has no converted amount.
  expect(rows).toHaveLength(14);
  const amount = header.indexOf("Amount");
  const conversion = header.indexOf("Conversion");
  const unconverted = rows.filter((r) => r[conversion] === "Not converted: no rate for this date");
  expect(unconverted.map((r) => [r[amount], r[header.indexOf("Original amount")], r[header.indexOf("Original currency")]])).toEqual([["N/A", "-1500.00", "PHP"]]);
  const counted = rows.filter((r) => !unconverted.includes(r) && !["Broker transfer", "Pending payout", "Unpaid general expense"].includes(r[1] as string));
  expect(counted.reduce((sum, r) => sum + (r[amount] as number), 0)).toBe(1040);
});

test("months have no gaps and quick periods stop today", () => {
  expect(monthsBetween([{ date: "2026-02-03" }, { date: "2025-11-30" }])).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  expect(monthsBetween([])).toEqual([]);
  expect(rangeOf(2026, 11)).toEqual({ from: "2026-12-01", to: "2026-12-19" });
  expect(rangeOf(2026, null)).toEqual({ from: "2026-01-01", to: "2026-12-19" });
  expect(rangeOf(2024, 1)).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  expect(periodOf({ from: "2026-12-01", to: "2026-12-19" })).toEqual({ year: 2026, month: 11 });
  expect(periodOf({ from: "2025-01-01", to: "2025-12-31" })).toEqual({ year: 2025, month: null });
  expect(periodOf({ from: "2026-12-03", to: "2026-12-19" })).toEqual({ year: null, month: null });
  expect(periodOf({ from: "", to: "" })).toEqual({ year: null, month: null });
});

test("the deductible review sums only confirmed parts and keeps actual expenses whole", () => {
  const partial = [general({ id: "P1", amount: 100, deductibility: "partial", deductibleAmount: 40 }), general({ id: "P2", amount: 50, deductibility: "partial" })];
  const report = buildReport({ ...source, cash: [...source.cash, ...partial] }, { ...settings, type: "deductible" })!;
  expect(report.figures.map((f) => [f.label, f.value])).toEqual([
    ["Confirmed deductible", 75], ["Confirmed non-deductible", 60], ["Needs review", 1274], ["Partial, amount missing", 50],
  ]);
  expect(table(report, "Confirmed deductibility").rows).toEqual([
    ["Actual expenses (full amounts)", 9, 1459], ["Confirmed deductible", 2, 75], ["Confirmed non-deductible", 1, 60], ["Needs review", 6, 1274],
    ["Partially deductible, amount missing", 1, 50],
  ]);
  const before = financialSummary([...cash, ...extra]);
  expect(financialSummary([...cash, ...extra, ...partial]).net).toBe(before.net - 150);
  const csv = JSON.stringify(detailCsv(report));
  expect(csv).toContain("Partially deductible · 40.00 (40%) deductible");
  expect(csv).toContain("Partially deductible · amount missing, needs review");
});
