import { manilaTime, WEEKDAYS } from "@/lib/dates";
import type { Strategy, Trade } from "@/lib/domain/types";
import type { GroupStats } from "@/lib/finance/analytics";
import { durationMinutes, tradeStats } from "@/lib/finance/trading";
import { UNASSIGNED } from "./query";
import { isOverlap, SESSION_KEYS, SESSION_NAMES, sessionOf } from "./sessions";

type Key = readonly [id: string, name: string];

/** One group per key, in key order. Every trade has exactly one key, so the groups always add up to the whole. */
function group(trades: readonly Trade[], keys: readonly Key[], keyOf: (t: Trade) => string): GroupStats[] {
  const lists = new Map<string, Trade[]>(keys.map(([id]) => [id, []]));
  for (const t of trades) lists.get(keyOf(t))?.push(t);
  return keys.map(([id, name]) => ({ id, name, stats: tradeStats(lists.get(id)!) }));
}

/** Keys that are listed only when a trade falls under them. */
const unlessEmpty = (groups: GroupStats[], ids: readonly string[]) => groups.filter((g) => g.stats.count || !ids.includes(g.id));

const UNKNOWN = "unknown";
const UNKNOWN_KEY: Key = [UNKNOWN, SESSION_NAMES.unknown];

export const groupByInstrument = (trades: readonly Trade[]) =>
  group(trades, [...new Set(trades.map((t) => t.symbol))].sort().map((s) => [s, s] as const), (t) => t.symbol);

/** A trade whose strategy no longer exists counts as unassigned. */
export function groupByStrategy(trades: readonly Trade[], strategies: readonly Pick<Strategy, "id" | "name">[]) {
  const keys: Key[] = [...strategies.map((s) => [s.id, s.name] as const), [UNASSIGNED, "Unassigned"]];
  const known = new Set(keys.map(([id]) => id));
  return unlessEmpty(
    group(trades, keys, (t) => (t.strategyId && known.has(t.strategyId) ? t.strategyId : UNASSIGNED)),
    keys.map(([id]) => id),
  );
}

export const groupByDirection = (trades: readonly Trade[]) => group(trades, [["Buy", "Long"], ["Sell", "Short"]], (t) => t.direction);

const pad = (n: number) => String(n).padStart(2, "0");
const HOURS: Key[] = Array.from({ length: 24 }, (_, h) => [pad(h), `${pad(h)}:00`]);

/** Opening hour on the Asia/Manila clock. */
export const groupByHour = (trades: readonly Trade[]) =>
  unlessEmpty(group(trades, [...HOURS, UNKNOWN_KEY], (t) => (t.openedAt ? manilaTime(t.openedAt).slice(11, 13) : UNKNOWN)), [UNKNOWN]);

const weekday = (date: string) => WEEKDAYS[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];

/** Closing day, the same day the calendar counts a trade on. Weekends appear only when a trade closed then. */
export const groupByWeekday = (trades: readonly Trade[]) =>
  unlessEmpty(group(trades, WEEKDAYS.map((d) => [d, d] as const), (t) => weekday(t.date)), ["Sat", "Sun"]);

export const groupBySession = (trades: readonly Trade[]) =>
  unlessEmpty(group(trades, SESSION_KEYS.map((k) => [k, SESSION_NAMES[k]] as const), sessionOf), ["off", UNKNOWN]);

/** Trades opened while two or more sessions were open. They are already counted once, in the session that opened last. */
export const overlapStats = (trades: readonly Trade[]) => tradeStats(trades.filter(isOverlap));

const DURATIONS: readonly (readonly [string, string, number])[] = [
  ["m15", "Under 15m", 15],
  ["m60", "15m – 1h", 60],
  ["h2", "1h – 2h", 120],
  ["h4", "2h – 4h", 240],
  ["d1", "4h – 1 day", 1440],
  ["long", "1 day or more", Infinity],
];

export const groupByDuration = (trades: readonly Trade[]) =>
  unlessEmpty(
    group(trades, [...DURATIONS.map(([id, name]) => [id, name] as const), UNKNOWN_KEY], (t) => {
      const minutes = durationMinutes(t);
      return minutes === null ? UNKNOWN : DURATIONS.find(([, , below]) => minutes < below)![0];
    }),
    [UNKNOWN],
  );

/** Months with trades, oldest first. */
export const groupByMonth = (trades: readonly Trade[]) =>
  group(trades, [...new Set(trades.map((t) => t.date.slice(0, 7)))].sort().map((m) => [m, m] as const), (t) => t.date.slice(0, 7));
