import { expect, test } from "vitest";
import { cellTone, displayNote } from "@/components/calendar/trading-calendar";
import { monthTotals, monthWeeks, spanResult } from "@/lib/analytics/calendar";
import { dailyReturns } from "@/lib/analytics/returns";
import type { Trade } from "@/lib/domain/types";
import { sumBy } from "@/lib/finance/money";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";
import { formatGain } from "@/lib/format";

const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };
const trade = (id: string, date: string, net: number, initialRisk: number | null = null): Trade => ({
  id, date, account: "acg", symbol: "XAUUSD", strategyId: null, direction: "Buy", net, fees: 0, initialRisk,
});

test("weeks are cut at the edges of the month and marked as partial", () => {
  expect(monthWeeks(2026, 11)).toEqual([
    { from: "2026-12-01", to: "2026-12-06", partial: true },
    { from: "2026-12-07", to: "2026-12-13", partial: false },
    { from: "2026-12-14", to: "2026-12-20", partial: false },
    { from: "2026-12-21", to: "2026-12-27", partial: false },
    { from: "2026-12-28", to: "2026-12-31", partial: true },
  ]);
  // February 2027 starts on a Monday and fills four rows exactly.
  expect(monthWeeks(2027, 1).map((w) => w.partial)).toEqual([false, false, false, false]);
  expect(monthWeeks(2028, 1).at(-1)!.to).toBe("2028-02-29");
});

test("days, weeks and the month reconcile in dollars, trades and gain", () => {
  const account = accounts.find((a) => a.id === "acg")!;
  const own = trades.filter((t) => t.account === "acg");
  const returns = dailyReturns(account, { trades, cash })!;
  const month = monthTotals(own, returns, DECEMBER);
  const weeks = monthWeeks(2026, 11).map((w) => spanResult(own, returns, w));
  const days = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`).map((d) => spanResult(own, returns, { from: d, to: d }));
  for (const parts of [weeks, days]) {
    expect(sumBy(parts, (p) => p.stats.net)).toBe(month.stats.net);
    expect(parts.reduce((n, p) => n + p.stats.count, 0)).toBe(month.stats.count);
    expect(parts.reduce((index, p) => index * (1 + (p.gain ?? 0) / 100), 1)).toBeCloseTo(1 + month.gain! / 100, 10);
  }
  expect(month.stats.grossProfit + month.stats.grossLoss).toBeCloseTo(month.stats.net, 8);
});

test("monthly totals count days by their net result and leave other months out", () => {
  const list = [
    trade("1", "2026-11-30", 900, 10),
    trade("2", "2026-12-01", 100, 50),
    trade("3", "2026-12-01", -40),
    trade("4", "2026-12-02", 30, 30),
    trade("5", "2026-12-02", -30, 30),
    trade("6", "2026-12-31", -20, 10),
    trade("7", "2027-01-01", 900, 10),
  ];
  const month = monthTotals(list, null, DECEMBER);
  expect(month.days).toEqual({ trading: 3, winning: 1, losing: 1, breakEven: 1 });
  expect(month.stats).toMatchObject({ net: 40, count: 5, grossProfit: 130, grossLoss: -90, r: { total: 0, covered: 4, count: 5 } });
  expect([month.winR.total, month.lossR.total]).toEqual([3, -3]);
  expect(month.gain).toBeNull();
});

test("a month without trades has no result, not a zero gain", () => {
  const month = monthTotals([], [], DECEMBER);
  expect(month).toMatchObject({ gain: null, days: { trading: 0 }, stats: { count: 0, r: { total: null } } });
  expect([null, 0.351, -1.2, 0.001].map(formatGain)).toEqual(["N/A", "+0.35%", "−1.20%", "0.00%"]);
});

test("daily, weekly and monthly R are the same signed sum, cut at the month's edges", () => {
  const list = [trade("0", "2026-11-30", 500, 100), trade("1", "2026-12-01", -100, 100), trade("2", "2026-12-02", 150, 300), trade("3", "2026-12-08", 235, 100), trade("4", "2026-12-08", 60)];
  const total = (from: string, to: string) => spanResult(list, null, { from, to }).stats.r.total;
  expect(total("2026-12-01", "2026-12-01")).toBe(-1);
  const weeks = monthWeeks(2026, 11).map((w) => total(w.from, w.to));
  expect(weeks).toEqual([-0.5, 2.35, null, null, null]);
  expect(monthTotals(list, null, DECEMBER).stats.r).toEqual({ total: 1.85, covered: 3, count: 4 });
});

test("a cell is coloured by its own figures and stays neutral when they disagree", () => {
  expect([cellTone(), cellTone(5), cellTone(-5), cellTone(0), cellTone(null)]).toEqual(["none", "gain", "loss", "flat", "flat"]);
  expect([cellTone(5, 1), cellTone(5, -1), cellTone(5, 0.0001), cellTone(5, null)]).toEqual(["gain", "flat", "flat", "gain"]);
});

test("incomplete R is disclosed once, in the R displays only", () => {
  const month = monthTotals([trade("1", "2026-12-01", 100, 50), trade("2", "2026-12-01", 80)], null, DECEMBER);
  expect(displayNote(month, "r", null)).toMatch(/^Realized R coverage: 1 of 2 trades\. The result is partial/);
  expect(displayNote(month, "both", null)).toMatch(/1 of 2/);
  expect([displayNote(month, "usd", null), displayNote(month, "gain", null)]).toEqual([null, null]);
  expect(displayNote(monthTotals([trade("1", "2026-12-01", 100)], null, DECEMBER), "r", null)).toMatch(/0 of 1 trades\. It is N\/A/);
});
