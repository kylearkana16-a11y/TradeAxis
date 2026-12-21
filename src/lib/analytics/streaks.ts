import type { Trade } from "@/lib/domain/types";
import { sumBy } from "@/lib/finance/money";
import { summarizeR, type RSummary } from "@/lib/finance/r-multiple";

export type Outcome = "win" | "loss" | "breakeven";
export const outcomeOf = ({ net }: { net: number }): Outcome => (net > 0 ? "win" : net < 0 ? "loss" : "breakeven");

const closeKey = (t: Trade) => t.closedAt ?? `${t.date}T99`;
/** Closing order. Trades without a closing time follow the timed ones of their day; the id settles every tie. */
export const byClose = (trades: readonly Trade[]): Trade[] =>
  [...trades].sort(
    (a, b) => a.date.localeCompare(b.date) || closeKey(a).localeCompare(closeKey(b)) || a.id.localeCompare(b.id, "en", { numeric: true }),
  );

export interface Streak {
  outcome: "win" | "loss";
  length: number;
  net: number;
  r: RSummary;
  from: string;
  to: string;
}

interface Item {
  date: string;
  net: number;
  trades: readonly Trade[];
}

/** Consecutive wins or losses. A break-even result ends the streak before it and never starts one. */
function streaksOf(items: readonly Item[]): { history: Streak[]; current: Streak | null } {
  const runs: { outcome: Outcome; items: Item[] }[] = [];
  for (const item of items) {
    const outcome = outcomeOf(item);
    const last = runs.at(-1);
    if (last?.outcome === outcome) last.items.push(item);
    else runs.push({ outcome, items: [item] });
  }
  const streaks = runs.map(({ outcome, items: run }): Streak | null =>
    outcome === "breakeven"
      ? null
      : {
          outcome,
          length: run.length,
          net: sumBy(run, (i) => i.net),
          r: summarizeR(run.flatMap((i) => i.trades)),
          from: run[0].date,
          to: run[run.length - 1].date,
        },
  );
  return { history: streaks.filter((s) => s !== null), current: streaks.at(-1) ?? null };
}

function summarize(items: readonly Item[]) {
  const { history, current } = streaksOf(items);
  const of = (outcome: Streak["outcome"]) => {
    const all = history.filter((s) => s.outcome === outcome);
    return {
      longest: all.reduce<Streak | null>((best, s) => (!best || s.length > best.length ? s : best), null),
      average: all.length ? all.reduce((total, s) => total + s.length, 0) / all.length : null,
    };
  };
  return { current, history, wins: of("win"), losses: of("loss") };
}

export type StreakSummary = ReturnType<typeof summarize>;

/** Streaks of single trades in closing order. */
export const tradeStreaks = (trades: readonly Trade[]) =>
  summarize(byClose(trades).map((t) => ({ date: t.date, net: t.net, trades: [t] })));

/** Streaks of trading days by daily net result. Days without trades do not count and do not end a streak. */
export function dayStreaks(trades: readonly Trade[]) {
  const days = new Map<string, Trade[]>();
  for (const t of byClose(trades)) days.set(t.date, [...(days.get(t.date) ?? []), t]);
  return summarize([...days].map(([date, list]) => ({ date, net: sumBy(list, (t) => t.net), trades: list })));
}
