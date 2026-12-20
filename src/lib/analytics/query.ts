import { isActive, type Account, type AccountScope, type CashRecord, type Trade } from "@/lib/domain/types";
import { accountsInScope } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { accountReturns, inRange, pnlDrawdown, type DateRange } from "./returns";
import { sessionOf, type SessionKey } from "./sessions";
import { outcomeOf, type Outcome } from "./streaks";

export const UNASSIGNED = "unassigned";
/** Every trading account reports in this currency. Nothing is converted. */
export const BASE_CURRENCY = "USD";

/** Filters shared by every page. An absent filter, or "all", matches everything. */
export interface AnalyticsQuery extends DateRange {
  /** "all", "prop", "live" or an account id. */
  scope?: AccountScope;
  firm?: string;
  lifecycle?: "all" | "active" | "archived";
  currency?: string;
  /** A strategy id or "unassigned". */
  strategyId?: string;
  instrument?: string;
  direction?: Trade["direction"] | "all";
  session?: SessionKey | "all";
  outcome?: Outcome | "all";
}

const matches = (filter: string | undefined, value: string) => !filter || filter === "all" || filter === value;

export const queryAccounts = (accounts: readonly Account[], { scope = "all", firm, lifecycle, currency }: AnalyticsQuery): Account[] =>
  matches(currency, BASE_CURRENCY)
    ? accountsInScope(accounts, scope).filter((a) => matches(firm, a.name) && matches(lifecycle, isActive(a) ? "active" : "archived"))
    : [];

export function queryTrades(data: { accounts: readonly Account[]; trades: readonly Trade[] }, query: AnalyticsQuery): Trade[] {
  const ids = new Set(queryAccounts(data.accounts, query).map((a) => a.id));
  return inRange(data.trades, query).filter(
    (t) =>
      ids.has(t.account) &&
      matches(query.strategyId, t.strategyId ?? UNASSIGNED) &&
      matches(query.instrument, t.symbol) &&
      matches(query.direction, t.direction) &&
      matches(query.outcome, outcomeOf(t)) &&
      (!query.session || query.session === "all" || sessionOf(t) === query.session),
  );
}

const TRADE_FILTERS = ["strategyId", "instrument", "direction", "session", "outcome"] as const;
const splitsTrades = (query: AnalyticsQuery) => TRADE_FILTERS.some((key) => query[key] && query[key] !== "all");

/** Net realized P&L ÷ largest fall from its peak; null without a fall. */
export function recoveryFactor(trades: readonly Trade[]): number | null {
  const fall = pnlDrawdown(trades);
  return fall > 0 ? tradeStats(trades).net / fall : null;
}

/**
 * The one entry point for trading analytics: filtered trades, their statistics and, for a single account without trade filters, its
 * returns. `unavailable` names why returns are missing.
 */
export function analyze(data: { accounts: readonly Account[]; trades: readonly Trade[]; cash: readonly CashRecord[] }, query: AnalyticsQuery) {
  const accounts = queryAccounts(data.accounts, query);
  const trades = queryTrades(data, query);
  const single = accounts.length === 1 ? accounts[0] : null;
  const split = splitsTrades(query);
  const returns = single && !split ? accountReturns(single, data, query) : null;
  return {
    accounts,
    trades,
    stats: tradeStats(trades),
    account: single,
    returns,
    unavailable: returns ? null : split ? ("tradeFilter" as const) : single ? ("noBase" as const) : ("multiAccount" as const),
    pnlDrawdown: trades.length ? pnlDrawdown(trades) : null,
    recoveryFactor: recoveryFactor(trades),
  };
}

export type Analysis = ReturnType<typeof analyze>;
