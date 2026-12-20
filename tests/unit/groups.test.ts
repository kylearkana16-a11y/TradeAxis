import { expect, test } from "vitest";
import {
  groupByDirection, groupByDuration, groupByHour, groupByInstrument, groupByMonth, groupBySession, groupByStrategy, groupByWeekday, overlapStats,
} from "@/lib/analytics/groups";
import type { Trade } from "@/lib/domain/types";
import { sumBy } from "@/lib/finance/money";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const strategies = [{ id: "snr", name: "SNR" }, { id: "crt", name: "CRT" }];
const trade = (id: string, extra: Partial<Trade>): Trade => ({
  id, date: "2026-12-05", account: "acg", symbol: "XAUUSD", strategyId: null, direction: "Buy", net: 10, fees: 0, ...extra,
});

test("every breakdown adds up to the same total", () => {
  const total = tradeStats(trades);
  const breakdowns = [
    groupByInstrument(trades), groupByStrategy(trades, strategies), groupByDirection(trades), groupByHour(trades), groupByWeekday(trades),
    groupBySession(trades), groupByDuration(trades), groupByMonth(trades),
  ];
  for (const groups of breakdowns) {
    expect(sumBy(groups, (g) => g.stats.net)).toBe(total.net);
    expect(groups.reduce((n, g) => n + g.stats.count, 0)).toBe(total.count);
  }
});

test("a deleted strategy's trades count as unassigned", () => {
  const groups = groupByStrategy([trade("1", { strategyId: "gone" }), trade("2", { strategyId: "crt" })], strategies);
  expect(groups.map((g) => [g.name, g.stats.count])).toEqual([["CRT", 1], ["Unassigned", 1]]);
});

test("hours use the Manila opening clock, and weekdays the closing day", () => {
  const late = trade("1", { openedAt: "2026-12-04T16:30:00.000Z", closedAt: "2026-12-04T17:10:00.000Z" });
  expect(groupByHour([late]).find((g) => g.stats.count)!.name).toBe("00:00");
  expect(groupByHour([late])).toHaveLength(24);
  expect(groupByWeekday([late]).map((g) => g.name)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  expect(groupByDuration([late]).find((g) => g.stats.count)!.name).toBe("15m – 1h");
});

test("trades without times are named, never placed in an hour, session or duration", () => {
  for (const groups of [groupByHour([trade("1", {})]), groupBySession([trade("1", {})]), groupByDuration([trade("1", {})])]) {
    expect(groups.filter((g) => g.stats.count).map((g) => g.name)).toEqual(["Time not recorded"]);
  }
});

test("an overlap trade counts once in the session totals", () => {
  // 14:00 UTC in December: London 14:00 and New York 09:00 are both open.
  const both = trade("1", { openedAt: "2026-12-04T14:00:00.000Z" });
  expect(overlapStats([both]).count).toBe(1);
  expect(groupBySession([both]).filter((g) => g.stats.count).map((g) => g.id)).toEqual(["newyork"]);
});
