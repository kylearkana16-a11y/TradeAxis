import type { Account, Trade } from "@/lib/domain/types";
import { roundCents, sumBy } from "./money";
import { summarizeR, type RSummary } from "./r-multiple";

export interface TradeStats {
  net: number;
  count: number;
  wins: number;
  losses: number;
  breakEven: number;
  /** Wins ÷ all closed trades, break-even included; null without trades. */
  winRate: number | null;
  /** Winning ÷ absolute losing P&L; null without losing trades. */
  profitFactor: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  /** Net P&L ÷ all closed trades; null without trades. */
  expectancy: number | null;
  /** Null when any trade has no recorded costs, so a partial total is never shown as complete. */
  fees: number | null;
  /** Realized R with its coverage. */
  r: RSummary;
}

export function tradeStats(trades: readonly Trade[]): TradeStats {
  const wins = trades.filter((t) => t.net > 0);
  const losses = trades.filter((t) => t.net < 0);
  const won = sumBy(wins, (t) => t.net);
  const lost = sumBy(losses, (t) => t.net);
  const net = sumBy(trades, (t) => t.net);
  return {
    net,
    count: trades.length,
    wins: wins.length,
    losses: losses.length,
    breakEven: trades.length - wins.length - losses.length,
    winRate: trades.length ? (wins.length / trades.length) * 100 : null,
    profitFactor: losses.length ? won / -lost : null,
    averageWin: wins.length ? won / wins.length : null,
    averageLoss: losses.length ? lost / losses.length : null,
    expectancy: trades.length ? net / trades.length : null,
    fees: trades.some((t) => t.fees === null) ? null : sumBy(trades, (t) => t.fees ?? 0),
    r: summarizeR(trades),
  };
}

export const winLossText = (s: TradeStats) => `${s.wins} wins · ${s.losses} losses · ${s.breakEven} BE`;

/** Shown when no trade has an initial risk. Realized R is never estimated. */
export const REALIZED_R_MISSING = "N/A — initial risk not supplied";

export interface DailyPoint {
  date: string;
  value: number;
}

/** Running total per active date. */
export function cumulativeByDate<T extends { date: string }>(records: readonly T[], pick: (r: T) => number): DailyPoint[] {
  const dates = [...new Set(records.map((r) => r.date))].sort();
  let running = 0;
  return dates.map((date) => {
    running = roundCents(running + sumBy(records.filter((r) => r.date === date), pick));
    return { date, value: running };
  });
}

export interface SnapshotPoint {
  date: string;
  balance: number;
  equity: number;
}

const ILLUSTRATIVE_FLOATING = [-120, 75, -180, 20, -60];

/** Illustrative balance/equity path that ends on the latest account snapshot. Not broker-observed. */
export function snapshotSeries(account: Account, trades: readonly Trade[]): SnapshotPoint[] {
  const { balance, equity } = account;
  if (balance == null || equity == null) return [];
  const pnl = cumulativeByDate(trades, (t) => t.net);
  if (!pnl.length) return [];
  const opening = balance - pnl[pnl.length - 1].value;
  return pnl.map(({ date, value }, i) => {
    const floating = i === pnl.length - 1 ? equity - balance : ILLUSTRATIVE_FLOATING[i % ILLUSTRATIVE_FLOATING.length];
    return { date, balance: opening + value, equity: opening + value + floating };
  });
}

/** Peak-to-date decline in percent (zero or negative) for each snapshot. */
export function drawdownSeries(points: readonly SnapshotPoint[]): number[] {
  let peak = 0;
  return points.map((p) => {
    peak = Math.max(peak, p.equity);
    return peak > 0 ? (p.equity / peak - 1) * 100 : 0;
  });
}

export function maxDrawdown(points: readonly SnapshotPoint[]): number | null {
  return points.length ? Math.abs(Math.min(0, ...drawdownSeries(points))) : null;
}

export const byDateDesc = <T extends { date: string }>(records: readonly T[]): T[] =>
  [...records].sort((a, b) => b.date.localeCompare(a.date));

export const monthsDesc = (records: readonly { date: string }[]): string[] =>
  [...new Set(records.map((r) => r.date.slice(0, 7)))].sort().reverse();

/** Label of the zero point that leads a cumulative series. */
export const START = "Start";

/** Cumulative points led by their zero starting value; empty when there are no points. */
export const cumulativeFromZero = (points: readonly DailyPoint[]) => ({
  dates: points.length ? [START, ...points.map((p) => p.date)] : [],
  values: points.length ? [0, ...points.map((p) => p.value)] : [],
});
