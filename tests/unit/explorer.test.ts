import { expect, test } from "vitest";
import { DEFAULT_VIEW, exploreTrades, grossOf, pageOf, sortRows } from "@/lib/analytics/explorer";
import { periodPerformance } from "@/lib/analytics/period-performance";
import { manilaTime } from "@/lib/dates";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const data = { accounts, strategies: [], journal: {} };

test("explorer filters combine, and no filter keeps every trade", () => {
  expect(exploreTrades(trades, DEFAULT_VIEW, data)).toHaveLength(trades.length);
  const found = exploreTrades(trades, { ...DEFAULT_VIEW, instrument: "XAUUSD", direction: "Buy", outcome: "win" }, data);
  expect(found.length).toBeGreaterThan(0);
  expect(found.every((t) => t.symbol === "XAUUSD" && t.direction === "Buy" && t.net > 0)).toBe(true);
});

test("the explorer keeps the demo trades its page chose to show", () => {
  const demo = { ...accounts[0], environment: "demo" as const };
  const shown = trades.filter((t) => t.account === demo.id);
  expect(shown.length).toBeGreaterThan(0);
  expect(exploreTrades(shown, DEFAULT_VIEW, { ...data, accounts: [demo, ...accounts.slice(1)] })).toHaveLength(shown.length);
});

test("missing values sort last in both directions", () => {
  const rows = [{ id: "a", v: 2 }, { id: "b", v: null }, { id: "c", v: -1 }, { id: "d", v: 10 }];
  expect(sortRows(rows, (r) => r.v, true).map((r) => r.id)).toEqual(["d", "a", "c", "b"]);
  expect(sortRows(rows, (r) => r.v, false).map((r) => r.id)).toEqual(["c", "a", "d", "b"]);
});

test("pages cover every row once and never run past the end", () => {
  const rows = Array.from({ length: 53 }, (_, i) => i);
  expect([0, 1, 2].flatMap((p) => pageOf(rows, p, 25).rows)).toEqual(rows);
  expect(pageOf(rows, 9, 25)).toMatchObject({ page: 2, pages: 3, from: 51, to: 53 });
  expect(pageOf([], 0, 25)).toMatchObject({ page: 0, pages: 1, from: 0, to: 0 });
});

test("gross adds the costs back, and times read in Manila", () => {
  expect(grossOf({ net: 180, fees: 3.2 })).toBe(183.2);
  expect(grossOf({ net: 180, fees: null })).toBeNull();
  expect(manilaTime("2026-12-01T16:30:00.000Z")).toBe("2026-12-02 00:30");
});

test("periods match the shared statistics and compare equal spans", () => {
  const custom = { from: "2026-12-01", to: "2026-12-04" };
  const rows = periodPerformance({ accounts, trades, cash }, { scope: "acg" }, custom);
  const row = (id: string) => rows.find((r) => r.range.id === id)!;
  expect(row("all").current.stats).toEqual(tradeStats(trades.filter((t) => t.account === "acg")));
  expect(row("all").previous).toBeNull();
  expect(row("month").current.stats.net).toBe(868.68);
  // 1–19 November holds no trades, so there is no change to report.
  expect(row("month")).toMatchObject({ change: null, previous: { stats: { count: 0 } } });
  expect(row("custom").range.previous).toMatchObject({ from: "2026-11-27", to: "2026-11-30" });
  // Several accounts are one portfolio; a strategy has no capital of its own.
  expect(periodPerformance({ accounts, trades, cash }, { scope: "all" }).find((r) => r.range.id === "month")!.current.returns!.gain).toBeGreaterThan(0);
  expect(periodPerformance({ accounts, trades, cash }, { scope: "all", strategyId: "snr" }).every((r) => r.current.returns === null)).toBe(true);
});
