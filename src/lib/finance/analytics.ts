import type { Account, CashRecord, EnvironmentScope, Period, Strategy, Trade } from "@/lib/domain/types";
import { queryAccounts, queryTrades, UNASSIGNED } from "@/lib/analytics/query";
import { propCash } from "./cash";
import { forAccounts, inPeriod } from "./scope";
import { monthsDesc, tradeStats, type TradeStats } from "./trading";

export { UNASSIGNED };

export interface AnalyticsFilter {
  period: Period;
  /** "all" or an account id. */
  accountId: string;
  /** "all" or a symbol. */
  instrument: string;
  /** "all", "unassigned" or a strategy id. */
  strategyId: string;
  /** Trading environment; real by default. */
  environment?: EnvironmentScope;
}

export interface GroupStats {
  id: string;
  name: string;
  stats: TradeStats;
}

export const instrumentsOf = (trades: readonly Trade[]) => [...new Set(trades.map((t) => t.symbol))];

const groupBy = (trades: readonly Trade[], keys: readonly string[], keyOf: (t: Trade) => string): GroupStats[] =>
  keys.map((key) => ({ id: key, name: key, stats: tradeStats(trades.filter((t) => keyOf(t) === key)) }));

export const byInstrument = (trades: readonly Trade[]) => groupBy(trades, instrumentsOf(trades), (t) => t.symbol);
export const byMonth = (trades: readonly Trade[]) => groupBy(trades, monthsDesc(trades), (t) => t.date.slice(0, 7));

interface AnalyticsInput {
  accounts: readonly Account[];
  trades: readonly Trade[];
  cash: readonly CashRecord[];
  strategies: readonly Strategy[];
}

/**
 * Every Analytics figure, derived from one set of filtered trades.
 * Cash has no instrument or strategy, so it follows the account and period only.
 */
export function analyticsData(data: AnalyticsInput, { period, accountId, instrument, strategyId, environment }: AnalyticsFilter) {
  const query = { scope: accountId, instrument, strategyId, environment };
  const shown = queryAccounts(data.accounts, query);
  const keyOf = (t: Trade) => t.strategyId ?? UNASSIGNED;
  const trades = queryTrades({ accounts: data.accounts, trades: inPeriod(data.trades, period) }, query);
  // Cash is always the real portfolio's, whatever the trading environment.
  const cash = forAccounts(inPeriod(data.cash, period), queryAccounts(data.accounts, { scope: accountId }));
  const groups = [...data.strategies, { id: UNASSIGNED, name: "Unassigned" }].filter(
    (s) => strategyId === "all" || s.id === strategyId,
  );
  return {
    trades,
    cash,
    stats: tradeStats(trades),
    prop: propCash(cash),
    strategies: groups.map(({ id, name }) => ({ id, name, stats: tradeStats(trades.filter((t) => keyOf(t) === id)) })),
    accounts: shown.map((a) => ({ id: a.id, name: a.label, stats: tradeStats(forAccounts(trades, [a])) })),
  };
}
