import type { Trade } from "@/lib/domain/types";
import { roundCents, sumBy } from "./money";
import { summarizeR, type RSummary } from "./r-multiple";

export interface TradeStats {
  net: number;
  count: number;
  wins: number;
  losses: number;
  breakEven: number;
  /** Net result of the winning trades. */
  grossProfit: number;
  /** Net result of the losing trades, zero or negative. */
  grossLoss: number;
  best: number | null;
  worst: number | null;
  /** Wins ÷ all closed trades, break-even included; null without trades. */
  winRate: number | null;
  /** Winning ÷ absolute losing P&L; null without losing trades. */
  profitFactor: number | null;
  /** Net P&L ÷ winning P&L × 100, after costs. Negative after a net loss and never clamped; null without a winning trade. */
  profitRetention: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  /** Net P&L ÷ all closed trades; null without trades. */
  expectancy: number | null;
  /** Null when any trade has no recorded costs, so a partial total is never shown as complete. */
  fees: number | null;
  commission: number | null;
  swap: number | null;
  lots: number | null;
  pips: number | null;
  /** Average holding time, in minutes, of the trades that have both times. */
  duration: Coverage;
  /** Average planned reward per 1 of risk. A plan, never mixed with realized R. */
  plannedRr: Coverage;
  /** Average initial risk in USD. */
  initialRisk: Coverage;
  /** Realized R with its coverage. */
  r: RSummary;
}

export interface Coverage {
  average: number | null;
  covered: number;
  count: number;
}

type TradeValue = (t: Trade) => number | null | undefined;

function averageOf(trades: readonly Trade[], pick: TradeValue): Coverage {
  const values = trades.map(pick).filter((v) => typeof v === "number");
  return { average: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null, covered: values.length, count: trades.length };
}

/** A total only when every trade has the value, so a partial sum is never shown as complete. */
const fullSum = (trades: readonly Trade[], pick: TradeValue) =>
  trades.length && trades.every((t) => typeof pick(t) === "number") ? sumBy(trades, (t) => pick(t)!) : null;

/** Holding time in minutes; null when a time is missing. */
export const durationMinutes = ({ openedAt, closedAt }: Pick<Trade, "openedAt" | "closedAt">): number | null =>
  openedAt && closedAt && closedAt >= openedAt ? (Date.parse(closedAt) - Date.parse(openedAt)) / 60_000 : null;

/** The one formula of profit retention, in percent. */
const retentionOf = (net: number, won: number): number | null => (won > 0 ? (net / won) * 100 : null);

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
    grossProfit: won,
    grossLoss: lost,
    best: trades.length ? Math.max(...trades.map((t) => t.net)) : null,
    worst: trades.length ? Math.min(...trades.map((t) => t.net)) : null,
    winRate: trades.length ? (wins.length / trades.length) * 100 : null,
    profitFactor: losses.length ? won / -lost : null,
    profitRetention: retentionOf(net, won),
    averageWin: wins.length ? won / wins.length : null,
    averageLoss: losses.length ? lost / losses.length : null,
    expectancy: trades.length ? net / trades.length : null,
    fees: trades.some((t) => t.fees === null) ? null : sumBy(trades, (t) => t.fees ?? 0),
    commission: fullSum(trades, (t) => t.commission),
    swap: fullSum(trades, (t) => t.swap),
    lots: fullSum(trades, (t) => t.lots),
    pips: fullSum(trades, (t) => t.pips),
    duration: averageOf(trades, durationMinutes),
    plannedRr: averageOf(trades, (t) => t.plannedRr),
    initialRisk: averageOf(trades, (t) => t.initialRisk),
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

/** Profit retention to date after each trading day, from the first winning trade on. */
export function retentionCurve(trades: readonly Trade[]): DailyPoint[] {
  const net = cumulativeByDate(trades, (t) => t.net);
  const won = cumulativeByDate(trades, (t) => Math.max(0, t.net));
  return net.flatMap(({ date, value }, i) => {
    const retention = retentionOf(value, won[i].value);
    return retention === null ? [] : [{ date, value: retention }];
  });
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
