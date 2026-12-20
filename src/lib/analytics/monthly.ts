import { DEMO_TODAY, isoDate, monthLayout } from "@/lib/dates";
import type { Account, AccountScope, CashRecord, Trade } from "@/lib/domain/types";
import { currencyOf, BASE_CURRENCY, signedAmount } from "@/lib/finance/cash";
import { sumBy } from "@/lib/finance/money";
import { cashFlowOf, type FinanceType } from "@/lib/finance/overview";
import { cashInScope } from "@/lib/finance/scope";
import { financialSummary } from "@/lib/finance/summary";
import { UNAVAILABLE } from "./availability";
import { analyze } from "./query";

export const MONTHLY_METRICS = {
  gain: "Gain %",
  net: "Net P&L",
  r: "Realized R",
  count: "Closed trades",
  winRate: "Win rate",
  expenses: "Expenses",
  cash: "Cash flow",
} as const;
export type MonthlyMetric = keyof typeof MONTHLY_METRICS;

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
  /** Decides what "cash flow" means, as on the Overview cards. */
  type: FinanceType;
}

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

/** One metric for the twelve months of a year, from the same functions as the cards, the calendar and the reports. */
export function monthlyValues(metric: MonthlyMetric, year: number, input: MonthlyInput, today = DEMO_TODAY): MonthValue[] {
  const { accounts, scope, type } = input;
  const scopedCash = cashInScope(input.cash, accounts, scope);
  return Array.from({ length: 12 }, (_, index) => {
    const range = { from: isoDate(year, index, 1), to: isoDate(year, index, monthLayout(year, index).days) };
    const name = new Date(year, index, 1).toLocaleString("en-US", { month: "short" });
    const month = { id: range.from.slice(0, 7), name, future: range.from > today };
    if (month.future) return { ...month, value: null };
    if (metric === "expenses" || metric === "cash") {
      const records = scopedCash.filter((r) => r.date >= range.from && r.date <= range.to);
      const moved = cashFlowOf(type, records).filter((r) => currencyOf(r) === BASE_CURRENCY);
      if (metric === "cash") return { ...month, value: moved.length ? sumBy(moved, signedAmount) : null };
      const { expenses } = financialSummary(records);
      return { ...month, value: expenses || null };
    }
    const { stats, returns } = analyze(input, { scope, ...range });
    if (!stats.count) return { ...month, value: null };
    const values = { gain: returns?.gain ?? null, net: stats.net, r: stats.r.total, count: stats.count, winRate: stats.winRate };
    return { ...month, value: values[metric] };
  });
}

/** Why a whole year has no value, when records exist but do not support the metric. */
export function monthlyGap(metric: MonthlyMetric, { accounts, trades, cash, scope }: MonthlyInput): string {
  if (metric === "gain") {
    const { unavailable, stats } = analyze({ accounts, trades, cash }, { scope });
    if (unavailable) return UNAVAILABLE[unavailable];
    if (!stats.count) return UNAVAILABLE.noTrades;
  }
  if (metric === "r") return UNAVAILABLE.risk;
  return metric === "expenses" || metric === "cash" ? "No settled records in this year." : "No closed trades in this year.";
}

