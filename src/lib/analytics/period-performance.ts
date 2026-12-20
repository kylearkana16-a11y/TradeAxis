import type { Account, CashRecord, Trade } from "@/lib/domain/types";
import { roundCents } from "@/lib/finance/money";
import { periodRanges, type PeriodRange } from "./periods";
import { analyze, type Analysis, type AnalyticsQuery } from "./query";

export interface PeriodRow {
  range: PeriodRange;
  current: Analysis;
  previous: Analysis | null;
  /** Net result minus the matched earlier period; null when either side has no trades. */
  change: number | null;
}

/** The same analysis for every reporting period, beside an earlier period of the same elapsed length. */
export function periodPerformance(
  data: { accounts: readonly Account[]; trades: readonly Trade[]; cash: readonly CashRecord[] },
  query: Omit<AnalyticsQuery, "from" | "to">,
  custom?: { from: string; to: string },
): PeriodRow[] {
  return periodRanges(custom).map((range) => {
    const current = analyze(data, { ...query, from: range.from, to: range.to });
    const previous = range.previous && analyze(data, { ...query, from: range.previous.from, to: range.previous.to });
    const change = previous?.stats.count && current.stats.count ? roundCents(current.stats.net - previous.stats.net) : null;
    return { range, current, previous, change };
  });
}
