import { addDays, DEMO_TODAY, isoDate, monthLayout, shiftMonth } from "@/lib/dates";

export interface PeriodRange {
  id: "today" | "week" | "month" | "quarter" | "year" | "all" | "custom";
  label: string;
  from?: string;
  to?: string;
  /** Earlier period of the same elapsed length, so an unfinished period is never compared with a finished one. */
  previous: { label: string; from: string; to: string } | null;
}

const weekday = (date: string) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Same day of the month, some months earlier, held inside a shorter month. */
export function monthsBefore(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const target = shiftMonth(y, m - 1, -months);
  return isoDate(target.year, target.month, Math.min(d, monthLayout(target.year, target.month).days));
}

/** Reporting periods up to `today`. A custom range is added when both of its dates are set in order. */
export function periodRanges(custom?: { from: string; to: string }, today = DEMO_TODAY): PeriodRange[] {
  const [y, m] = today.split("-").map(Number);
  const week = addDays(today, -weekday(today));
  const month = isoDate(y, m - 1, 1);
  const quarter = isoDate(y, Math.floor((m - 1) / 3) * 3, 1);
  const year = isoDate(y, 0, 1);
  const yesterday = addDays(today, -1);
  const before = (label: string, from: string, months: number) => ({ label, from: monthsBefore(from, months), to: monthsBefore(today, months) });
  const ranges: PeriodRange[] = [
    { id: "today", label: "Today", from: today, to: today, previous: { label: "Yesterday", from: yesterday, to: yesterday } },
    { id: "week", label: "This week", from: week, to: today, previous: { label: "Last week to the same day", from: addDays(week, -7), to: addDays(today, -7) } },
    { id: "month", label: "This month", from: month, to: today, previous: before("Last month to the same date", month, 1) },
    { id: "quarter", label: "This quarter", from: quarter, to: today, previous: before("Last quarter to the same point", quarter, 3) },
    { id: "year", label: "This year", from: year, to: today, previous: before("Last year to the same date", year, 12) },
    { id: "all", label: "All time", previous: null },
  ];
  if (custom?.from && custom.to && custom.from <= custom.to) {
    const to = addDays(custom.from, -1);
    const from = addDays(to, -daysBetween(custom.from, custom.to));
    ranges.push({ id: "custom", label: "Custom range", ...custom, previous: { label: "The same number of days before", from, to } });
  }
  return ranges;
}
