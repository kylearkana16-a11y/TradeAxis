import { isoDate, monthLayout } from "@/lib/dates";
import type { Trade } from "@/lib/domain/types";
import { sumBy } from "@/lib/finance/money";
import { summarizeR, type RSummary } from "@/lib/finance/r-multiple";
import { tradeStats, type TradeStats } from "@/lib/finance/trading";
import { gainOf, inRange, type DailyReturn } from "./returns";
import { outcomeOf } from "./streaks";

export interface CalendarWeek {
  from: string;
  to: string;
  /** Fewer than seven days: the rest of the week belongs to another month and is not counted here. */
  partial: boolean;
}

/** Monday-to-Sunday rows of a month, cut at the month's first and last day so that weekly totals add up to the month. */
export function monthWeeks(year: number, month: number): CalendarWeek[] {
  const { leadingBlanks, days } = monthLayout(year, month);
  return Array.from({ length: Math.ceil((leadingBlanks + days) / 7) }, (_, row) => {
    const first = Math.max(1, row * 7 - leadingBlanks + 1);
    const last = Math.min(days, (row + 1) * 7 - leadingBlanks);
    return { from: isoDate(year, month, first), to: isoDate(year, month, last), partial: last - first < 6 };
  });
}

/** Result of a day, a week or a month. `gain` is null when the scope has no supported return or the span has no trades. */
export interface SpanResult {
  stats: TradeStats;
  gain: number | null;
}

export function spanResult(trades: readonly Trade[], returns: readonly DailyReturn[] | null, range: { from: string; to: string }): SpanResult {
  return { stats: tradeStats(inRange(trades, range)), gain: returns && gainOf(inRange(returns, range)) };
}

export interface MonthTotals extends SpanResult {
  winR: RSummary;
  lossR: RSummary;
  /** Days with at least one closed trade, judged by their net result. */
  days: { trading: number; winning: number; losing: number; breakEven: number };
}

export function monthTotals(trades: readonly Trade[], returns: readonly DailyReturn[] | null, range: { from: string; to: string }): MonthTotals {
  const inMonth = inRange(trades, range);
  const outcomes = [...new Set(inMonth.map((t) => t.date))].map((date) =>
    outcomeOf({ net: sumBy(inMonth.filter((t) => t.date === date), (t) => t.net) }),
  );
  const count = (outcome: string) => outcomes.filter((o) => o === outcome).length;
  return {
    ...spanResult(trades, returns, range),
    winR: summarizeR(inMonth.filter((t) => t.net > 0)),
    lossR: summarizeR(inMonth.filter((t) => t.net < 0)),
    days: { trading: outcomes.length, winning: count("win"), losing: count("loss"), breakEven: count("breakeven") },
  };
}
