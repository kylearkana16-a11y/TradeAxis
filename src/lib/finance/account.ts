import { analyze } from "@/lib/analytics/query";
import { chartSeries, type ChartMetric } from "@/lib/analytics/series";
import { highestBalance } from "@/lib/analytics/returns";
import { dayStreaks, tradeStreaks } from "@/lib/analytics/streaks";
import { isProp, type Account, type CashRecord, type Period, type Trade } from "@/lib/domain/types";
import { liveFunding, propCash } from "./cash";
import { roundCents } from "./money";
import { inPeriod, periodRange } from "./scope";

/** Charts of the account page. Equity and margin explain what they need until a broker records them. */
export const ACCOUNT_CHARTS: readonly ChartMetric[] = ["growth", "balance", "equity", "profit", "drawdown", "margin"];

/** Everything the account page shows for one account and period. */
export function accountData(account: Account, data: { trades: readonly Trade[]; cash: readonly CashRecord[]; period: Period }) {
  const allTrades = data.trades.filter((t) => t.account === account.id);
  const allCash = data.cash.filter((r) => r.account === account.id);
  const records = { trades: allTrades, cash: allCash };
  const range = periodRange(data.period);
  // The account's own scope (P2I-R2): a group scope would apply the real-only environment default and drop a demo account's trades.
  const analysis = analyze({ accounts: [account], ...records }, { scope: account.id, ...range });
  const { trades, stats } = analysis;
  const cash = inPeriod(allCash, data.period);
  return {
    account,
    allTrades,
    trades,
    cash,
    stats,
    analysis,
    prop: propCash(cash),
    live: liveFunding(cash),
    floating:
      account.floating !== undefined
        ? account.floating
        : account.balance == null || account.equity == null
          ? null
          : roundCents(account.equity - account.balance),
    highest: highestBalance(account, records),
    /** Date of the first closed trade on record. */
    firstTrade: allTrades.reduce<string | null>((first, t) => (first === null || t.date < first ? t.date : first), null),
    streaks: { trades: tradeStreaks(trades), days: dayStreaks(trades) },
    chart: (metric: ChartMetric) =>
      chartSeries(metric, {
        analysis,
        data: records,
        range,
        cash: { records: cash, description: isProp(account) ? "Cumulative settled prop cash" : "Cumulative net broker funding", signed: isProp(account) },
      }),
  };
}

export type AccountData = ReturnType<typeof accountData>;
