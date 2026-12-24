import { DEMO_TODAY, isoDate, monthLayout, monthName } from "@/lib/dates";
import { isLive, type Account, type AccountScope, type EnvironmentScope, type CashRecord, type Trade } from "@/lib/domain/types";
import { currencyOf, reportingCurrency } from "@/lib/finance/cash";
import { cashFlowNet, cashFlowOf, type FinanceType } from "@/lib/finance/overview";
import { accountsInScope, cashInScope, mixesEnvironments } from "@/lib/finance/scope";
import { financialSummary } from "@/lib/finance/summary";
import { UNAVAILABLE } from "./availability";
import { tradeStats } from "@/lib/finance/trading";
import { queryTrades } from "./query";
import { gainOf, inRange, portfolioBalance, portfolioDailyReturns } from "./returns";

export const MONTHLY_METRICS = {
  gain: "Gain %",
  net: "Net P&L",
  r: "Realized R",
  count: "Closed trades",
  winRate: "Win rate",
  profitFactor: "Profit factor",
  retention: "Profit retention",
  balance: "Month-end balance",
  expenses: "Expenses",
  cash: "Cash flow",
  margin: "Financial profit margin",
} as const;
export type MonthlyMetric = keyof typeof MONTHLY_METRICS;
/** Trading metrics only (P2I-R2): a demo scope has no real cash, expenses or financial margin. */
export const TRADING_MONTHLY: readonly MonthlyMetric[] = ["net", "gain", "r", "winRate", "count", "profitFactor", "retention", "balance"];

export interface MonthValue {
  /** "2026-12" */
  id: string;
  /** "Dec" */
  name: string;
  /** Null when the month has no value: future, without records, or not supported. Never zero in its place. */
  value: number | null;
  future: boolean;
}

interface MonthlyInput {
  accounts: readonly Account[];
  trades: readonly Trade[];
  cash: readonly CashRecord[];
  scope: AccountScope;
  /** Environment of a group scope, real by default. Cash metrics always count real accounts only. */
  environment?: EnvironmentScope;
  /** Decides what "cash flow" means, as on the Overview cards. */
  type: FinanceType;
  /** "all", "unassigned" or a strategy id. */
  strategyId?: string;
}

const CASH_METRICS: readonly MonthlyMetric[] = ["expenses", "cash", "margin"];
const splitsStrategy = ({ strategyId = "all" }: MonthlyInput) => strategyId !== "all";

export const monthRange = (month: string) => {
  const [year, index] = month.split("-").map(Number);
  return { from: isoDate(year, index - 1, 1), to: isoDate(year, index - 1, monthLayout(year, index - 1).days) };
};

/** "2026-12" from a path; null when it is not a month. */
export function parseMonth(value: string): { year: number; month: number } | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  return match ? { year: Number(match[1]), month: Number(match[2]) - 1 } : null;
}

/** Years that hold a record, newest first, and always the current one. */
export const recordYears = (records: readonly { date: string }[], today = DEMO_TODAY): number[] =>
  [...new Set([today, ...records.map((r) => r.date)].map((d) => Number(d.slice(0, 4))))].sort((a, b) => b - a);

/** One metric for the twelve months of a year, from the same functions as the cards, the charts, the calendar and the reports. */
export function monthlyValues(metric: MonthlyMetric, year: number, input: MonthlyInput, today = DEMO_TODAY): MonthValue[] {
  const valueOf = monthlyReader(metric, input, today);
  return Array.from({ length: 12 }, (_, index) => {
    const range = { from: isoDate(year, index, 1), to: isoDate(year, index, monthLayout(year, index).days) };
    const future = range.from > today;
    return { id: range.from.slice(0, 7), name: monthName(index), future, value: future ? null : valueOf(range) };
  });
}

type MonthReader = (range: { from: string; to: string }) => number | null;

/** Collects the records in scope once, then reads the metric month by month. */
function monthlyReader(metric: MonthlyMetric, input: MonthlyInput, today: string): MonthReader {
  const { accounts, scope, type, strategyId, environment } = input;
  const split = splitsStrategy(input);
  if (CASH_METRICS.includes(metric)) {
    if (split) return () => null;
    const scoped = cashInScope(input.cash, accounts, scope);
    return (range) => {
      const records = inRange(scoped, range);
      if (metric === "expenses") return financialSummary(records).expenses || null;
      if (metric === "margin") return financialSummary(cashFlowOf(type, records).filter((r) => currencyOf(r) === reportingCurrency())).margin;
      return cashFlowNet(type, records);
    };
  }
  const shown = accountsInScope(accounts, scope, environment);
  // Demo and real capital are never combined.
  const mixed = mixesEnvironments(shown);
  if (metric === "balance") {
    const balance = split || mixed ? null : portfolioBalance(shown, input);
    // The current month shows the balance so far.
    return ({ to }) => balance?.on(to < today ? to : today) ?? null;
  }
  if (metric === "gain") {
    const returns = split || mixed ? null : portfolioDailyReturns(shown, input);
    return (range) => returns && gainOf(inRange(returns, range));
  }
  const trades = queryTrades(input, { scope, strategyId, environment });
  return (range) => {
    const stats = tradeStats(inRange(trades, range));
    if (!stats.count) return null;
    return { net: stats.net, r: stats.r.total, count: stats.count, winRate: stats.winRate, profitFactor: stats.profitFactor, retention: stats.profitRetention }[metric as "net"];
  };
}

/** Why a whole year has no value, when records exist but do not support the metric. */
export function monthlyGap(metric: MonthlyMetric, input: MonthlyInput): string {
  const { accounts, scope, type, environment } = input;
  if (splitsStrategy(input)) {
    if (CASH_METRICS.includes(metric)) return UNAVAILABLE.cashSplit;
    if (metric === "gain" || metric === "balance") return UNAVAILABLE.tradeFilter;
  }
  const shown = accountsInScope(accounts, scope, environment);
  if ((metric === "gain" || metric === "balance") && mixesEnvironments(shown)) return UNAVAILABLE.mixedEnvironments;
  if (metric === "margin") return type === "live" || (shown.length && shown.every(isLive)) ? UNAVAILABLE.marginLive : "No payout received in this year.";
  if (CASH_METRICS.includes(metric)) return "No settled records in this year.";
  if (metric === "gain" && shown.length && !portfolioDailyReturns(shown, input)) return UNAVAILABLE.noBase;
  if (metric === "balance") return portfolioBalance(shown, input) ? "No balance on record in this year." : UNAVAILABLE.noBalance;
  if (metric === "r") return UNAVAILABLE.risk;
  if (metric === "profitFactor") return "No closed trades in this year, or no losing trade to compare with.";
  if (metric === "retention") return "No winning trade in this year, so there is no gross profit to measure retention on.";
  return "No closed trades in this year.";
}
