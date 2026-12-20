import type { Account, CashRecord, Period, Trade } from "@/lib/domain/types";
import { liveFunding, propCash } from "./cash";
import { roundCents } from "./money";
import { inPeriod } from "./scope";
import { cumulativeByDate, drawdownSeries, maxDrawdown, snapshotSeries, START, tradeStats } from "./trading";

/** Everything the account page shows for one account and period. */
export function accountData(account: Account, data: { trades: readonly Trade[]; cash: readonly CashRecord[]; period: Period }) {
  const allTrades = data.trades.filter((t) => t.account === account.id);
  const trades = inPeriod(allTrades, data.period);
  const cash = inPeriod(data.cash, data.period).filter((r) => r.account === account.id);
  const stats = tradeStats(trades);
  const snapshots = snapshotSeries(account, trades);
  const results = trades.map((t) => t.net);
  return {
    account,
    allTrades,
    trades,
    cash,
    stats,
    snapshots,
    prop: propCash(cash),
    live: liveFunding(cash),
    floating: account.balance == null || account.equity == null ? null : roundCents(account.equity - account.balance),
    /** Realized P&L ÷ nominal allocation × 100. Not a time-weighted return. */
    stageReturn: account.size && stats.count ? (stats.net / account.size) * 100 : null,
    drawdown: maxDrawdown(snapshots),
    best: results.length ? Math.max(...results) : null,
    worst: results.length ? Math.min(...results) : null,
    expectancy: stats.expectancy,
  };
}

export type AccountData = ReturnType<typeof accountData>;

export const CHART_MODES = [
  ["pnl", "Profit"],
  ["growth", "Stage return"],
  ["balance", "Balance & equity"],
  ["drawdown", "Drawdown"],
] as const;
export type ChartMode = (typeof CHART_MODES)[number][0];

interface PerformanceSeries {
  /** ISO dates, led by `START` in the cumulative modes. */
  dates: string[];
  values: number[];
  /** Second line, used only by the balance chart. */
  equity?: number[];
  percent: boolean;
  legend: string;
  caption: string;
}

export function performanceSeries({ account, trades, snapshots }: AccountData, mode: ChartMode): PerformanceSeries {
  if (mode === "balance" || mode === "drawdown") {
    const dates = snapshots.map((s) => s.date);
    return mode === "balance"
      ? {
          dates,
          values: snapshots.map((s) => s.balance),
          equity: snapshots.map((s) => s.equity),
          percent: false,
          legend: "Balance",
          caption: "Illustrative snapshots · not broker-observed",
        }
      : {
          dates,
          values: drawdownSeries(snapshots),
          percent: true,
          legend: "Equity snapshot drawdown",
          caption: "Illustrative peak-to-trough decline · not firm breach limit",
        };
  }
  const points = cumulativeByDate(trades, (t) => t.net);
  const dates = [START, ...points.map((p) => p.date)];
  const pnl = [0, ...points.map((p) => p.value)];
  if (mode === "pnl") return { dates, values: pnl, percent: false, legend: "Net realized P&L", caption: "Cumulative realized P&L" };
  const { size } = account;
  return {
    dates,
    values: size ? pnl.map((v) => (v / size) * 100) : [],
    percent: true,
    legend: "Stage return",
    caption: "Realized P&L / nominal allocation · not TWR",
  };
}

/** Axis range rounded outward to a step sized from the data. Only balances may start above zero. */
export function performanceDomain(values: readonly number[], percent: boolean, includeZero: boolean): [number, number] {
  const all = includeZero ? [0, ...values] : values;
  if (!all.length) return [0, 1];
  const low = Math.min(...all);
  const high = Math.max(...all);
  const step = Math.max(percent ? 0.1 : 50, 10 ** Math.floor(Math.log10(high - low || 1)) / 2);
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step;
  return [min, max === min ? max + step : max];
}
