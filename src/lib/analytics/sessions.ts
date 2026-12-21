import type { Trade } from "@/lib/domain/types";

export type SessionId = "sydney" | "tokyo" | "london" | "newyork";
/** "off" is outside every session; "unknown" has no recorded opening time. */
export type SessionKey = SessionId | "off" | "unknown";

interface Session {
  id: SessionId;
  name: string;
  timeZone: string;
  /** Local opening and closing hour, on local weekdays. Daylight saving follows the time zone. */
  open: number;
  close: number;
}

export const SESSIONS: readonly Session[] = [
  { id: "sydney", name: "Sydney", timeZone: "Australia/Sydney", open: 8, close: 17 },
  { id: "tokyo", name: "Tokyo / Asian", timeZone: "Asia/Tokyo", open: 9, close: 18 },
  { id: "london", name: "London", timeZone: "Europe/London", open: 8, close: 17 },
  { id: "newyork", name: "New York", timeZone: "America/New_York", open: 8, close: 17 },
];

export const SESSION_NAMES: Record<SessionKey, string> = {
  ...(Object.fromEntries(SESSIONS.map((s) => [s.id, s.name])) as Record<SessionId, string>),
  off: "Outside sessions",
  unknown: "Time not recorded",
};
export const SESSION_KEYS = Object.keys(SESSION_NAMES) as SessionKey[];

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Weekday (Sunday = 0), hour and minute of a UTC instant in a time zone. */
export function zoned(instant: string, timeZone: string) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" });
    formatters.set(timeZone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((p) => [p.type, p.value]));
  return { weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday), hour: Number(parts.hour), minute: Number(parts.minute) };
}

/** Sessions open at an instant, with the minutes since each one opened. */
function openSessions(instant: string) {
  return SESSIONS.flatMap(({ id, timeZone, open, close }) => {
    const { weekday, hour, minute } = zoned(instant, timeZone);
    const trading = weekday > 0 && weekday < 6 && hour >= open && hour < close;
    return trading ? [{ id, elapsed: (hour - open) * 60 + minute }] : [];
  });
}

/** Every session open when the trade opened. Two or more mean an overlap. */
export const sessionsAt = (instant: string): SessionId[] => openSessions(instant).map((s) => s.id);

/**
 * The one session a trade counts in, by its opening time. In an overlap it is the session that opened most recently, so session
 * totals always add up to the portfolio total.
 */
export function sessionOf(trade: Pick<Trade, "openedAt">): SessionKey {
  if (!trade.openedAt) return "unknown";
  const open = openSessions(trade.openedAt);
  return open.length ? open.reduce((latest, s) => (s.elapsed < latest.elapsed ? s : latest)).id : "off";
}

export const isOverlap = ({ openedAt }: Pick<Trade, "openedAt">) => openedAt !== undefined && sessionsAt(openedAt).length > 1;
