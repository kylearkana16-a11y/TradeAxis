import { expect, test } from "vitest";
import type { Trade, TradeRisk } from "@/lib/domain/types";
import { applyTradeRisks, formatPlannedRr, parseTradeRisk, realizedR, RR_PRESETS, summarizeR } from "@/lib/finance/r-multiple";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureTrades } from "@/lib/fixtures/trades";
import { formatDuration, formatR, formatUsdShort, toneOf } from "@/lib/format";

// +180, −83.33, +245, without the risk of the sample data
const [first, second, third] = fixtureTrades.map((t): Trade => ({ ...t, initialRisk: null, plannedRr: null }));

test("realized R is net P&L over initial risk, and N/A without a risk above zero", () => {
  expect(realizedR({ net: 250, initialRisk: 100 })).toBe(2.5);
  expect(realizedR({ net: -50, initialRisk: 100 })).toBe(-0.5);
  expect(realizedR({ net: 0, initialRisk: 100 })).toBe(0);
  for (const initialRisk of [undefined, null, 0, -100, NaN]) expect(realizedR({ net: 250, initialRisk })).toBeNull();
});

test("totals add trade-level R, leave missing values out and report coverage", () => {
  const trades = applyTradeRisks([first, second, third], {
    [first.id]: { initialRisk: 90, plannedRr: 5 },
    [third.id]: { initialRisk: 490, plannedRr: null },
  });
  expect(summarizeR(trades)).toEqual({ total: 2.5, covered: 2, count: 3 });
  expect(tradeStats(trades).r).toEqual({ total: 2.5, covered: 2, count: 3 });
  expect(summarizeR([first])).toEqual({ total: null, covered: 0, count: 1 });
  expect(summarizeR([])).toEqual({ total: null, covered: 0, count: 0 });
  expect(tradeStats(trades).net).toBe(tradeStats([first, second, third]).net);
});

test("unusable stored risks count as missing", () => {
  const [trade] = applyTradeRisks([first], { [first.id]: { initialRisk: -5, plannedRr: 0 } });
  expect(trade).toMatchObject({ initialRisk: null, plannedRr: null });
});

test("the risk form accepts positive values, clears empty ones and rejects the rest", () => {
  expect(parseTradeRisk({ initialRisk: "100.50", plannedRr: "1:2" })).toEqual({ risk: { initialRisk: 100.5, plannedRr: 2 } });
  expect(parseTradeRisk({ initialRisk: "", plannedRr: " 1 : 2.5 " })).toEqual({ risk: { initialRisk: null, plannedRr: 2.5 } });
  for (const initialRisk of ["0", "0.00", "-1", "abc", "1.005"]) expect(parseTradeRisk({ initialRisk, plannedRr: "" })).toHaveProperty("error");
  for (const plannedRr of ["2", "1:0", "2:1", "1:-2", "1:x"]) expect(parseTradeRisk({ initialRisk: "", plannedRr })).toHaveProperty("error");
});

test("R and short dollar labels", () => {
  expect([2.5, -1, 0, -0.001, 1.234, null].map(formatR)).toEqual(["+2.5R", "−1R", "0R", "0R", "+1.23R", "N/A"]);
  expect([formatPlannedRr(5), formatPlannedRr(null)]).toEqual(["1:5", "N/A"]);
  expect([341.67, -1234.5, -0.33, 0, 123456].map(formatUsdShort)).toEqual(["+$342", "−$1,235", "−$0.33", "$0", "+$123.5K"]);
});

test("durations read in days, hours and minutes", () => {
  expect([0, 40, 60, 85, 1440, 3075].map(formatDuration)).toEqual(["0m", "40m", "1h", "1h 25m", "1d", "2d 3h"]);
});

test("quick and custom ratios, planned amounts and the actual result stay separate", () => {
  const parse = (patch: Partial<Parameters<typeof parseTradeRisk>[0]>, recorded = 350) => parseTradeRisk({ initialRisk: "100", plannedRr: "", ...patch }, recorded);
  for (const rr of RR_PRESETS) expect(parse({ plannedRr: `1:${rr}` })).toEqual({ risk: { initialRisk: 100, plannedRr: rr } });
  for (const [text, rr] of [["1:2.35", 2.35], ["1:4.50", 4.5], ["1:7.25", 7.25]] as const) expect(parse({ plannedRr: text })).toEqual({ risk: { initialRisk: 100, plannedRr: rr } });
  expect(parse({ plannedRisk: "100", plannedReward: "235" })).toEqual({ risk: { initialRisk: 100, plannedRr: 2.35, plannedRisk: 100, plannedReward: 235 } });
  expect(parse({ plannedRr: "1:5", plannedRisk: "100", plannedReward: "235" })).toHaveProperty("error");
  expect(parse({ net: "350.00" })).toEqual({ risk: { initialRisk: 100, plannedRr: null } });
  expect(parse({ net: "x" })).toHaveProperty("error");

  // $100 risk, 1:5 planned, $350 earned: +3.5R, not +5R.
  const { risk } = parse({ plannedRr: "1:5", net: "350" }, first.net) as { risk: TradeRisk };
  const [trade] = applyTradeRisks([first], { [first.id]: risk });
  expect(trade).toMatchObject({ net: 350, recordedNet: 180, plannedRr: 5 });
  expect(realizedR(trade)).toBe(3.5);
  expect(tradeStats([trade])).toMatchObject({ net: 350, r: { total: 3.5 }, plannedRr: { average: 5 } });
});

/** Trades of [net, initial risk]. */
const trades = (...pairs: [number, number | null][]) => pairs.map(([net, initialRisk], i): Trade => ({ ...first, id: String(i), net, initialRisk }));
const inR = (...rs: number[]) => trades(...rs.map((r): [number, number] => [r * 100, 100]));

test("total realized R is the signed sum of the trades", () => {
  for (const [list, total] of [
    [[-1, 2], 1],
    [[-1, -1, 5], 3],
    [[2, 3, -1], 4],
    [[-1, 0, 1], 0],
    [[-1, -1, 1], -1],
    [[2.35, -1, 1.5], 2.85],
  ] as const) {
    expect(summarizeR(inR(...list)).total, list.join()).toBeCloseTo(total, 10);
  }
});

test("dollars and R may point different ways when the risks differ", () => {
  const equal = tradeStats(trades([-100, 100], [200, 100]));
  expect([equal.net, equal.r.total]).toEqual([100, 1]);
  const unequal = tradeStats(trades([-100, 100], [150, 300]));
  expect([unequal.net, unequal.r.total]).toEqual([50, -0.5]);
});

test("a trade without an initial risk is left out of R and counted, never 0R", () => {
  expect(summarizeR(trades([-100, 100], [183, null], [200, 100]))).toEqual({ total: 1, covered: 2, count: 3 });
  expect(summarizeR(trades([183, null], [50, 0]))).toEqual({ total: null, covered: 0, count: 2 });
});

test("the sample days with unlike dollars and R follow from their own records", () => {
  const day = (date: string) => tradeStats(fixtureTrades.filter((t) => t.date === date));
  // +3R on $83.33, then −1R on $83.33 twice and on $55.
  expect(day("2026-12-07").net).toBe(28.34);
  expect(formatR(day("2026-12-07").r.total)).toBe("0R");
  expect(toneOf(day("2026-12-07").r.total)).toBe("");
  // The winner of $183 has no initial risk.
  expect(day("2026-12-15")).toMatchObject({ net: 99.67, r: { total: -1, covered: 2, count: 3 } });
});
