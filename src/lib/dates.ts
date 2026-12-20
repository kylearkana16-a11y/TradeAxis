/** The synthetic dataset is frozen at this reporting date (Asia/Manila). */
export const DEMO_TODAY = "2026-12-19";
export const DEMO_MONTH = "2026-12";
export const DEMO_MONTH_START = "2026-12-01";
export const DEMO_MONTH_END = "2026-12-31";
export const DEMO_WEEK_START = "2026-12-14";
export const DEMO_ALL_TIME_START = "2026-11-01";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** `month` is zero-based, matching Date. */
export function isoDate(year: number, month: number, day: number): string {
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y, m - 1, d, 12);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

export function addDays(value: string, delta: number): string {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + delta);
  return isoDate(date.getFullYear(), date.getMonth(), date.getDate());
}

export function shiftMonth(year: number, month: number, delta: number) {
  const date = new Date(year, month + delta, 1);
  return { year: date.getFullYear(), month: date.getMonth() };
}

export function monthTitle(year: number, month: number): string {
  return new Date(year, month, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
}

export function longDate(value: string): string {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

const localNoon = (value: string) => new Date(`${value}T12:00:00`);

/** e.g. "Dec 8" */
export const shortDate = (value: string) => localNoon(value).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** e.g. "Tue, Dec 8" */
export const shortDateWithWeekday = (value: string) =>
  localNoon(value).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

/** A UTC instant on the Asia/Manila clock (UTC+8, no daylight saving), e.g. "2026-12-01 15:35". */
export const manilaTime = (instant: string) =>
  new Date(Date.parse(instant) + 8 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");

/** Monday-first layout: number of leading blanks and days in the month. */
export function monthLayout(year: number, month: number) {
  return {
    leadingBlanks: (new Date(year, month, 1).getDay() + 6) % 7,
    days: new Date(year, month + 1, 0).getDate(),
  };
}
