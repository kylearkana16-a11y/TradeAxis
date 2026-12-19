import { expect, test } from "vitest";
import { attributeTrades, taggedTrades } from "@/lib/finance/attribution";
import { liveFunding, propCash } from "@/lib/finance/cash";
import { fixtureCash } from "@/lib/fixtures/cash";
import { fixtureStrategies } from "@/lib/fixtures/strategies";
import { fixtureTrades } from "@/lib/fixtures/trades";

test("net prop cash is received payouts plus refunds minus paid expenses", () => {
  const cash = propCash(fixtureCash);
  expect(cash).toMatchObject({ expenses: 1245, payouts: 2250, refunds: 99, net: 1104, pending: 750 });
  expect(cash.roi).toBeCloseTo((1104 / 1245) * 100);
});

test("ROI is unavailable when nothing was paid", () => {
  expect(propCash(fixtureCash.filter((r) => r.group === "payout")).roi).toBeNull();
});

test("live deposits stay out of prop cash", () => {
  const deposits = fixtureCash.filter((r) => r.group === "transfer");
  expect(liveFunding(deposits).deposits).toBe(500);
  expect(propCash(deposits).net).toBe(0);
});

test("each trade belongs to one strategy or stays unassigned", () => {
  const trades = attributeTrades(fixtureTrades, { [fixtureTrades[0].id]: "missing" }, fixtureStrategies);
  expect(trades[0].strategyId).toBeNull();
  const counted = [null, ...fixtureStrategies.map((s) => s.id)].reduce((n, id) => n + taggedTrades(trades, id).length, 0);
  expect(counted).toBe(trades.length);
});
