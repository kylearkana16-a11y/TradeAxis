/**
 * The reporting date (Asia/Manila) and the periods around it. The synthetic dataset is frozen at these values; a personal workspace
 * replaces them with the current day through `setToday`. Read them inside functions, never into a constant of another module.
 */
export let DEMO_TODAY = "2026-12-19";
export let DEMO_MONTH = "2026-12";
export let DEMO_MONTH_START = "2026-12-01";
export let DEMO_MONTH_END = "2026-12-31";
export let DEMO_WEEK_START = "2026-12-14";
export let DEMO_ALL_TIME_START = "2026-11-01";

/** Personal mode only. The server sends the day with the page, so both sides draw the same one. */
export function setToday(today: string) {
  const [year, month] = today.split("-").map(Number);
  DEMO_TODAY = today;
  DEMO_MONTH = today.slice(0, 7);
  DEMO_MONTH_START = `${DEMO_MONTH}-01`;
  DEMO_MONTH_END = isoDate(year, month - 1, new Date(year, month, 0).getDate());
  DEMO_WEEK_START = addDays(today, -((new Date(`${today}T12:00:00`).getDay() + 6) % 7));
  DEMO_ALL_TIME_START = "2000-01-01";
}

/** The current day in Manila, wherever the server runs. */
export const manilaToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(now);

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** Creating a formatter is far slower than using one, so each is created once. */
const MONTH_YEAR = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const MONTH_NAME = new Intl.DateTimeFormat("en-US", { month: "short" });
const FULL_DATE = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const SHORT_WEEKDAY_DATE = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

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
  return MONTH_YEAR.format(new Date(year, month, 1));
}

/** e.g. "Dec" */
export const monthName = (month: number) => MONTH_NAME.format(new Date(2026, month, 1));

export function longDate(value: string): string {
  return FULL_DATE.format(localNoon(value));
}

const localNoon = (value: string) => new Date(`${value}T12:00:00`);

/** e.g. "Dec 8" */
export const shortDate = (value: string) => SHORT_DATE.format(localNoon(value));

/** e.g. "Tue, Dec 8" */
export const shortDateWithWeekday = (value: string) =>
  SHORT_WEEKDAY_DATE.format(localNoon(value));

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
