import { analyze } from "@/lib/analytics/query";
import { chartSeries, type ChartMetric } from "@/lib/analytics/series";
import type { Account, CashRecord, Period, Trade } from "@/lib/domain/types";
import { BASE_CURRENCY, currencyOf, inGroup, settledPropCash, signedAmount } from "./cash";
import { sumBy } from "./money";
import { accountsInScope, cashInScope, periodRange } from "./scope";
import { financialSummary } from "./summary";

export type FinanceType = "all" | "prop" | "live";

interface OverviewInput {
  accounts: readonly Account[];
  trades: readonly Trade[];
  cash: readonly CashRecord[];
  period: Period;
  type: FinanceType;
  /** "all" or an account id of the selected finance type. */
  accountId: string;
  /** "all", "unassigned" or a strategy id. Trades count by their own tag; cash has no strategy and keeps the account scope. */
  strategyId?: string;
}

/** Settled cash behind the Cash Flow chart. Its final value is the net figure of the cards above it. */
const CASH_FLOW = {
  all: {
    pick: (records: readonly CashRecord[]) => inGroup(records, "expense", "payout", "refund", "liveExpense", "overhead", "overheadRefund"),
    description: "Cumulative payouts and refunds minus paid expenses. Broker transfers are not included",
    signed: true,
  },
  prop: { pick: settledPropCash, description: "Cumulative settled prop cash", signed: true },
  live: {
    pick: (records: readonly CashRecord[]) => inGroup(records, "transfer"),
    description: "Cumulative net broker funding. Capital transfers, not profit",
    signed: false,
  },
};

/** Cash records behind the Cash Flow figure of a finance type. */
export const cashFlowOf = (type: FinanceType, records: readonly CashRecord[]): CashRecord[] => CASH_FLOW[type].pick(records);

/** Net cash flow of a finance type in USD; null without a settled record. */
export function cashFlowNet(type: FinanceType, records: readonly CashRecord[]): number | null {
  const moved = cashFlowOf(type, records).filter((r) => currencyOf(r) === BASE_CURRENCY);
  return moved.length ? sumBy(moved, signedAmount) : null;
}

/** Every Overview figure, derived from one finance type, account, strategy and period. */
export function overviewData({ accounts, trades, cash, period, type, accountId, strategyId = "all" }: OverviewInput) {
  const choices = accountsInScope(accounts, type);
  const selected = choices.some((a) => a.id === accountId) ? accountId : "all";
  const scope = selected === "all" ? type : selected;
  const range = periodRange(period);
  const analysis = analyze({ accounts, trades, cash }, { scope, strategyId, ...range });
  const records = cashInScope(cash, accounts, scope).filter((r) => (!range.from || r.date >= range.from) && (!range.to || r.date <= range.to));
  const { pick, ...flow } = CASH_FLOW[type];
  return {
    choices,
    selected,
    scope,
    stats: analysis.stats,
    trades: analysis.trades,
    cash: records,
    summary: financialSummary(records),
    accounts: analysis.accounts,
    chart: (metric: ChartMetric) =>
      chartSeries(metric, { analysis, data: { trades, cash }, range, cash: { records: pick(records), ...flow } }),
  };
}

export type OverviewData = ReturnType<typeof overviewData>;
