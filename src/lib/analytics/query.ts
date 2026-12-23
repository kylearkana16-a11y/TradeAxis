import { isActive, type Account, type AccountScope, type EnvironmentScope, type CashRecord, type Trade } from "@/lib/domain/types";
import { reportingCurrency } from "@/lib/finance/cash";
import { accountsInScope, mixesEnvironments } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { inRange, pnlDrawdown, portfolioReturns, type DateRange } from "./returns";
import { sessionOf, type SessionKey } from "./sessions";
import { outcomeOf, type Outcome } from "./streaks";

export const UNASSIGNED = "unassigned";

/** Filters shared by every page. An absent filter, or "all", matches everything. */
export interface AnalyticsQuery extends DateRange {
  /** "all", "prop", "live" or an account id. */
  scope?: AccountScope;
  /** Environment of a group scope; real by default. */
  environment?: EnvironmentScope;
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

export const queryAccounts = (accounts: readonly Account[], { scope = "all", environment, firm, lifecycle, currency }: AnalyticsQuery): Account[] =>
  matches(currency, reportingCurrency())
    ? accountsInScope(accounts, scope, environment).filter((a) => matches(firm, a.name) && matches(lifecycle, isActive(a) ? "active" : "archived"))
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
 * The one entry point for trading analytics: filtered trades, their statistics and, without trade filters, the returns of the
 * accounts in scope as one portfolio. `unavailable` names why returns are missing.
 */
export function analyze(data: { accounts: readonly Account[]; trades: readonly Trade[]; cash: readonly CashRecord[] }, query: AnalyticsQuery) {
  const accounts = queryAccounts(data.accounts, query);
  const trades = queryTrades(data, query);
  const single = accounts.length === 1 ? accounts[0] : null;
  const split = splitsTrades(query);
  // Demo and real capital are never combined: mixed accounts keep their P&L but have no portfolio returns.
  const mixed = mixesEnvironments(accounts);
  const returns = split || mixed ? null : portfolioReturns(accounts, data, query);
  return {
    accounts,
    trades,
    stats: tradeStats(trades),
    account: single,
    returns,
    mixed,
    unavailable: returns
      ? null
      : split
        ? ("tradeFilter" as const)
        : mixed
          ? ("mixedEnvironments" as const)
          : accounts.length
            ? ("noBase" as const)
            : ("noTrades" as const),
    pnlDrawdown: trades.length ? pnlDrawdown(trades) : null,
    recoveryFactor: recoveryFactor(trades),
  };
}

export type Analysis = ReturnType<typeof analyze>;
