import { expect, test } from "vitest";
import { monthTotals, monthWeeks, spanResult } from "@/lib/analytics/calendar";
import { monthlyGap, monthlyValues, MONTHLY_METRICS, monthRange, type MonthlyMetric } from "@/lib/analytics/monthly";
import { analyze } from "@/lib/analytics/query";
import { accountReturns, balanceHistory, portfolioBalance, portfolioDailyReturns, portfolioReturns } from "@/lib/analytics/returns";
import { buildManualAccount } from "@/lib/accounts/manual-account";
import type { Account, CashRecord, Trade } from "@/lib/domain/types";
import { propCash } from "@/lib/finance/cash";
import { sumBy } from "@/lib/finance/money";
import { overviewData, type FinanceType } from "@/lib/finance/overview";
import { realizedR } from "@/lib/finance/r-multiple";
import { financialSummary } from "@/lib/finance/summary";
import { retentionCurve, tradeStats } from "@/lib/finance/trading";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const data = { accounts, trades, cash };
const account = (id: string) => accounts.find((a) => a.id === id)!;
const DECEMBER = monthRange("2026-12");
const trade = (account: string, date: string, net: number, extra: Partial<Trade> = {}): Trade => ({
  id: `${account}-${date}`, date, account, symbol: "XAUUSD", strategyId: null, direction: "Buy", net, fees: 0, ...extra,
});
const prop = (id: string, size: number, patch: Partial<Account> = {}): Account => ({ ...account("acg"), id, size, balance: null, observedAt: null, openedOn: null, ...patch });
const overview = (type: FinanceType, accountId = "all", strategyId = "all", period: "month" | "all" = "month") => overviewData({ ...data, period, type, accountId, strategyId });

test("the synthetic inputs agree with each other", () => {
  for (const a of accounts.filter((x) => x.balance !== null)) expect(balanceHistory(a, data)!.opening, a.id).toBe(a.openingBalance);
  for (const a of accounts) {
    const first = trades.filter((t) => t.account === a.id).map((t) => t.date).sort()[0];
    expect(a.openedOn! <= first, a.id).toBe(true);
  }
  const units: Record<string, number> = { XAUUSD: 100, EURUSD: 100_000, NAS100: 1, USDJPY: 100_000, USOIL: 1000 };
  for (const t of trades) {
    const result = (price: number) => ((t.direction === "Buy" ? 1 : -1) * (price - t.entryPrice!) * units[t.symbol] * t.lots!) / (t.symbol === "USDJPY" ? price : 1) - t.fees!;
    // Prices are rounded to the tick, which is worth up to $0.15 here.
    expect(Math.abs(result(t.exitPrice!) - t.net), t.id).toBeLessThan(0.2);
    if (!t.initialRisk) continue;
    expect(Math.abs(result(t.stopLoss!) + t.initialRisk), t.id).toBeLessThan(0.2);
    expect(Math.abs(result(t.takeProfit!) - t.initialRisk * t.plannedRr!), t.id).toBeLessThan(0.2);
  }
  expect(tradeStats(trades).r.covered).toBeLessThan(trades.length);
});

test("a portfolio return weights accounts by capital and never adds or averages percentages", () => {
  // 10% on 1,000 and 0% on 9,000 is 1% of the combined capital, not 10% or 5%.
  const two = [prop("a", 1000, { openedOn: "2026-12-01" }), prop("b", 9000, { openedOn: "2026-12-01" })];
  const records = { trades: [trade("a", "2026-12-02", 100)], cash: [] };
  expect(portfolioReturns(two, records)!.gain).toBeCloseTo(1, 10);
  // An account that joins later is a capital inflow, not a gain.
  const later = { trades: [...records.trades, trade("b", "2026-12-03", 91)], cash: [] };
  const joined = portfolioDailyReturns([two[0], prop("b", 9000)], later)!;
  expect(joined.map((r) => r.base)).toEqual([1000, 10100]);
  expect(portfolioReturns([two[0], prop("b", 9000)], later)!.gain).toBeCloseTo((1.1 * (1 + 91 / 10100) - 1) * 100, 10);
  // A breached account leaves after its last trade.
  const breached = [prop("a", 1000, { status: "Breached" }), prop("b", 9000, { openedOn: "2026-12-01" })];
  expect(portfolioDailyReturns(breached, later)!.map((r) => r.base)).toEqual([10000, 9000]);
});

test("one account gives the same figures alone and as a portfolio of one", () => {
  for (const a of accounts) expect(portfolioReturns([a], data, DECEMBER)).toEqual(accountReturns(a, data, DECEMBER));
});

test("accounts without a base are left out of percentages and reported", () => {
  const bare: Account = { ...account("personal"), id: "bare", balance: null, observedAt: null, openingBalance: null };
  const mixed = { trades: [trade("a", "2026-12-02", 100), trade("bare", "2026-12-02", 900)], cash: [] };
  const list = [prop("a", 1000), bare];
  expect(portfolioReturns(list, mixed)).toMatchObject({ coverage: { covered: 1, count: 2 } });
  expect(portfolioReturns(list, mixed)!.gain).toBeCloseTo(10, 10);
  expect(portfolioReturns([bare], mixed)).toBeNull();
  expect(analyze({ accounts: [bare], ...mixed }, {})).toMatchObject({ returns: null, unavailable: "noBase" });
  // The owner's opening balance is enough to start from.
  expect(portfolioReturns([{ ...bare, openingBalance: 9000 }], mixed)!.gain).toBeCloseTo(10, 10);
});

test("combined balances add the dated balances of open accounts only", () => {
  const all = portfolioBalance(accounts, data)!;
  expect(all.covered).toBe(4);
  expect(all.points.at(-1)!.value).toBe(sumBy(accounts, (a) => a.balance ?? 0));
  expect(all.on("2026-11-19")).toBeNull();
  // Before Equity Edge opened on 3 December its balance is not part of the total.
  const without = portfolioBalance(accounts.filter((a) => a.id !== "edge"), data)!;
  expect(all.on("2026-12-02")).toBe(without.on("2026-12-02"));
  expect(all.on("2026-12-03")! - without.on("2026-12-03")!).toBe(24965 + 140);
});

test("every finance scope uses its own accounts for every figure", () => {
  const ids = { all: ["acg", "edge", "eval", "old", "personal"], prop: ["acg", "edge", "eval", "old"], live: ["personal"] };
  for (const type of ["all", "prop", "live"] as const) {
    const d = overview(type, "all", "all", "all");
    expect([...new Set(d.trades.map((t) => t.account))].sort(), type).toEqual(ids[type]);
    for (const metric of ["growth", "balance", "profit", "pnl", "cash"] as const) {
      expect(d.chart(metric).unavailable, `${type} ${metric}`).toBeUndefined();
      expect(d.chart(metric).value, `${type} ${metric}`).not.toBeNull();
    }
  }
  const net = (type: FinanceType) => overview(type).stats.net;
  expect(net("all")).toBeCloseTo(net("prop") + net("live"), 2);
  expect(overview("all").chart("growth").description).toMatch(/Realized growth.*Not equity growth/);
  expect(overview("all").chart("balance").description).toMatch(/4 of 5 accounts.*not owned capital/);
});

test("a strategy scope counts tagged trades and never splits capital or cash", () => {
  const d = overview("all", "all", "snr");
  expect(d.trades.length).toBeGreaterThan(0);
  expect(d.trades.every((t) => t.strategyId === "snr")).toBe(true);
  expect(d.chart("profit").value).toBe(d.stats.net);
  for (const metric of ["growth", "balance", "cash"] as const) expect(d.chart(metric).unavailable, metric).toEqual(expect.any(String));
  const input = { ...data, scope: "all", type: "all" as const, strategyId: "snr" };
  expect(monthlyValues("net", 2026, input)[11].value).toBe(d.stats.net);
  for (const metric of ["gain", "balance", "cash", "expenses", "margin"] as MonthlyMetric[]) {
    expect(monthlyValues(metric, 2026, input).every((m) => m.value === null), metric).toBe(true);
    expect(monthlyGap(metric, input)).toMatch(/strateg/);
  }
});

test("financial profit margin is net financial result over received payouts, in every scope that has them", () => {
  const margin = (type: FinanceType, scope: string, records: CashRecord[] = cash) => monthlyValues("margin", 2026, { ...data, cash: records, scope, type })[11].value;
  const inDecember = (records: readonly CashRecord[]) => records.filter((r) => r.date >= DECEMBER.from);
  const all = financialSummary(inDecember(cash));
  expect(all.margin).toBeCloseTo((all.net / all.payouts) * 100, 10);
  expect(margin("all", "all")).toBe(all.margin);
  const own = propCash(inDecember(cash));
  expect(margin("prop", "prop")).toBeCloseTo((own.net / own.payouts) * 100, 10);
  const acg = propCash(inDecember(cash).filter((r) => r.account === "acg"));
  expect(margin("prop", "acg")).toBeCloseTo((acg.net / acg.payouts) * 100, 10);
  // No recognized income: a prop account without a payout, and live trading, whose withdrawals are capital.
  const extra = (group: CashRecord["group"], kind: string, amount: number, patch: Partial<CashRecord> = {}): CashRecord => ({ id: kind, date: "2026-12-09", account: "", kind, group, amount, status: "Paid", source: "Manual preview", ...patch });
  expect(margin("prop", "edge")).toBeNull();
  expect(monthlyGap("margin", { ...data, scope: "edge", type: "prop" })).toMatch(/No payout received/);
  const withdrawal = [...cash, extra("transfer", "Withdrawal", 900, { account: "personal" })];
  for (const scope of ["live", "personal"]) {
    expect(margin("live", scope, withdrawal), scope).toBeNull();
    expect(monthlyGap("margin", { ...data, scope, type: "live" }), scope).toMatch(/no recognized business income/);
  }
  // Costs of another account or of the business as a whole stay out of one prop account's margin; its own refund counts.
  const others = [extra("expense", "Challenge fee", 700, { account: "eval" }), extra("overhead", "Rent", 700)];
  expect(margin("prop", "acg", [...cash, ...others])).toBe(margin("prop", "acg"));
  expect(margin("prop", "acg", [...cash, extra("refund", "Fee refund", 50, { account: "acg" })])!).toBeCloseTo(((acg.net + 50) / acg.payouts) * 100, 10);
  // Transfers, pending payouts and other currencies change nothing. A refund lowers the cost and is not income.
  const noise = [extra("transfer", "Deposit", 500), extra("pending", "Pending payout", 500, { status: "Pending" }), extra("overhead", "Rent", 500, { currency: "PHP" })];
  expect(financialSummary([...inDecember(cash), ...noise]).margin).toBe(all.margin);
  const refunded = financialSummary([extra("payout", "Payout", 1000), extra("overhead", "Rent", 400), extra("overheadRefund", "Refund", 100)]);
  expect(refunded.margin).toBeCloseTo(70, 10);
  expect(financialSummary([extra("overheadRefund", "Refund", 100)]).margin).toBeNull();
  // Costs above the income give a negative margin, not a floor.
  expect(financialSummary([extra("payout", "Payout", 100), extra("overhead", "Rent", 400)]).margin).toBeCloseTo(-300, 10);
});

test("profit retention is net P&L over winning-trade profit, may be negative and needs a win", () => {
  const of = (...nets: number[]) => tradeStats(nets.map((net, i) => trade("a", `2026-12-0${i + 1}`, net))).profitRetention;
  expect(of(300, 100, -100)).toBeCloseTo(75, 10);
  expect(of(100)).toBe(100);
  expect(of(100, -100)).toBe(0);
  expect(of(100, -350, 0)).toBeCloseTo(-250, 10);
  for (const nets of [[], [-50], [0], [0, -50]]) expect(of(...nets), nets.join()).toBeNull();

  // To date: days before the first win have no value, and the last point is the headline.
  const days = [["01", -50], ["02", 100], ["02", -20], ["03", -230]].map(([d, net], i) => trade("a", `2026-12-${d}`, net as number, { id: String(i) }));
  expect(retentionCurve(days)).toEqual([{ date: "2026-12-02", value: 30 }, { date: "2026-12-03", value: -200 }]);

  const lossOnly = overviewData({ accounts, trades: [trade("acg", "2026-12-02", -50)], cash: [], period: "month", type: "all", accountId: "all" });
  expect(lossOnly.chart("profitRetention")).toMatchObject({ value: null, values: [], unavailable: expect.stringMatching(/No winning trade/) });
  expect(overviewData({ accounts, trades: [], cash: [], period: "month", type: "all", accountId: "all" }).chart("profitRetention").unavailable).toMatch(/No closed trades/);
  const input = { accounts, trades: [trade("acg", "2026-12-02", -50)], cash: [], scope: "all", type: "all" as const };
  expect(monthlyValues("retention", 2026, input)[11].value).toBeNull();
  expect(monthlyGap("retention", input)).toMatch(/No winning trade/);
});

test("profit retention covers every scope and strategy and matches its own trades", () => {
  const scopes: [FinanceType, string, string][] = [["all", "all", "all"], ["prop", "all", "all"], ["live", "all", "all"], ["prop", "acg", "all"], ["live", "personal", "all"], ["all", "all", "snr"], ["live", "all", "snr"]];
  for (const [type, accountId, strategyId] of scopes) {
    const d = overview(type, accountId, strategyId);
    const label = `${type} ${accountId} ${strategyId}`;
    const won = d.trades.filter((t) => t.net > 0).reduce((sum, t) => sum + t.net, 0);
    const chart = d.chart("profitRetention");
    if (!won) expect(chart.value, label).toBeNull();
    else {
      expect(chart.value, label).toBeCloseTo((d.trades.reduce((sum, t) => sum + t.net, 0) / won) * 100, 8);
      expect(chart.values.at(-1), label).toBeCloseTo(chart.value!, 10);
    }
    expect(monthlyValues("retention", 2026, { ...data, scope: d.scope, type, strategyId })[11].value, label).toBe(chart.value);
  }
});

test("monthly analytics reconcile with the Overview, the charts and the calendar in every scope", () => {
  const scopes: [FinanceType, string][] = [["all", "all"], ["prop", "all"], ["live", "all"], ["prop", "acg"], ["live", "personal"]];
  for (const [type, accountId] of scopes) {
    const d = overview(type, accountId);
    const input = { ...data, scope: d.scope, type };
    const december = (metric: MonthlyMetric) => monthlyValues(metric, 2026, input)[11].value;
    const label = `${type} ${accountId}`;
    expect(december("net"), label).toBe(d.stats.net);
    expect(december("r"), label).toBe(d.stats.r.total);
    expect(december("profitFactor"), label).toBe(d.stats.profitFactor);
    expect(december("gain"), label).toBeCloseTo(d.chart("growth").value!, 10);
    expect(december("balance"), label).toBe(d.chart("balance").value);
    expect(december("cash") ?? null, label).toBe(d.chart("cash").value);
    expect(december("retention"), label).toBe(d.chart("profitRetention").value);
    expect(december("margin"), label).toBe(type === "live" ? null : d.summary.margin);
    const returns = portfolioDailyReturns(d.accounts, data);
    expect(monthTotals(d.trades, returns, DECEMBER).gain, label).toBeCloseTo(december("gain")!, 10);
  }
  for (const metric of Object.keys(MONTHLY_METRICS) as MonthlyMetric[]) {
    expect(monthlyValues(metric, 2027, { ...data, scope: "all", type: "all" }).every((m) => m.value === null), metric).toBe(true);
  }
});

test("combined weekly gain and R compound and add up to the month", () => {
  const returns = portfolioDailyReturns(accounts, data)!;
  const month = monthTotals(trades, returns, DECEMBER);
  const weeks = monthWeeks(2026, 11).map((w) => spanResult(trades, returns, w));
  expect(weeks.reduce((index, w) => index * (1 + (w.gain ?? 0) / 100), 1)).toBeCloseTo(1 + month.gain! / 100, 10);
  expect(weeks.reduce((sum, w) => sum + (w.stats.r.total ?? 0), 0)).toBeCloseTo(month.stats.r.total!, 10);
  expect(month.winR.total! + month.lossR.total!).toBeCloseTo(month.stats.r.total!, 10);
  expect(month.stats.r.covered).toBeLessThan(month.stats.r.count);
  const inMonth = trades.filter((t) => t.date >= DECEMBER.from && t.plannedRr);
  expect(month.stats.plannedRr).toMatchObject({ average: inMonth.reduce((s, t) => s + t.plannedRr!, 0) / inMonth.length, covered: inMonth.length });
  expect(inMonth.some((t) => Math.abs(realizedR(t)! - t.plannedRr!) > 0.5)).toBe(true);
});

test("a manual live account can state its opening balance", () => {
  const build = (openingBalance?: string) =>
    buildManualAccount(
      { type: "live", provider: "Broker", name: "Live", login: "1", server: "S", date: "2026-12-10", stage: "Prop Funded", size: "", deposit: "500", openingBalance, feeType: "Account setup fee", fee: "" },
      [], (prefix) => prefix,
    ) as { account: Account; records: CashRecord[] };
  expect(build("").account.openingBalance).toBeUndefined();
  expect(build("-5")).toHaveProperty("error");
  const { account: added, records } = build("0");
  expect(portfolioReturns([added], { trades: [trade("manual", "2026-12-11", 50)], cash: records })!.gain).toBeCloseTo(10, 10);
});
