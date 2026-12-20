import { expect, test } from "vitest";
import { applyTradeRisks, formatPlannedRr, parseTradeRisk, realizedR, summarizeR } from "@/lib/finance/r-multiple";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureTrades } from "@/lib/fixtures/trades";
import { formatDuration, formatR, formatUsdShort } from "@/lib/format";

const [first, second, third] = fixtureTrades; // +180, −83.33, +245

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
