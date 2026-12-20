import { expect, test } from "vitest";
import { forecast, forecastError, type ForecastInput } from "@/lib/analytics/forecast";
import { buildGoal, goalProgress, strategyScope, type GoalInput } from "@/lib/analytics/goals";
import type { Goal, Trade } from "@/lib/domain/types";
import { defaultAssignments } from "@/lib/finance/attribution";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const data = { accounts, trades, cash, assignments: defaultAssignments(accounts, trades), journal: {} };
const goal = (patch: Partial<Goal>): Goal => ({ id: "g", kind: "profit", scope: "acg", target: 1000, from: "2026-12-01", to: "2026-12-31", ...patch });
const progress = (patch: Partial<Goal>, extra = {}) => goalProgress(goal(patch), { ...data, ...extra });
const trade = (id: string, date: string, net: number): Trade => ({ id, date, account: "acg", symbol: "X", strategyId: null, direction: "Buy", net, fees: 0 });

test("goal progress comes from the same records as the other pages", () => {
  expect(progress({})).toMatchObject({ value: 868.68, status: "progress" });
  expect(progress({ target: 800 })).toMatchObject({ status: "reached", share: 100 });
  expect(progress({ kind: "gain", target: 1 }).value).toBeCloseTo((868.68 / 50220) * 100, 6);
  expect(progress({ kind: "payout", target: 3000 })).toMatchObject({ value: 2250, status: "progress" });
  expect(progress({ kind: "minDays", target: 12 })).toMatchObject({ value: 12, status: "reached" });
  expect(progress({ scope: strategyScope("snr"), target: 1 }).value).toBeGreaterThan(0);
  // The period is over and the target was not met.
  expect(progress({ target: 500, from: "2026-11-01", to: "2026-11-30" })).toMatchObject({ value: 220, status: "missed" });
});

test("limits are exceeded only above the limit", () => {
  expect(progress({ kind: "maxDailyLoss", target: 83.33 })).toMatchObject({ value: 83.33, status: "within" });
  expect(progress({ kind: "maxDailyLoss", target: 83.32 })).toMatchObject({ status: "breached" });
  expect(progress({ kind: "maxTradesPerDay", target: 1 })).toMatchObject({ value: 1, status: "within" });
});

test("an overall loss follows the basis the owner chose", () => {
  const list = { trades: [trade("1", "2026-12-01", 300), trade("2", "2026-12-02", -350), trade("3", "2026-12-03", 100)] };
  expect(progress({ kind: "maxLoss", lossBasis: "start", target: 100 }, list)).toMatchObject({ value: 50, status: "within" });
  expect(progress({ kind: "maxLoss", lossBasis: "peak", target: 100 }, list)).toMatchObject({ value: 350, status: "breached" });
});

test("a goal without supporting records has no value", () => {
  const bare = { trades: [trade("1", "2026-12-01", 300)] };
  expect(progress({ kind: "maxRisk" }, bare)).toMatchObject({ value: null, status: "unavailable" });
  expect(progress({ kind: "targetR" }, bare)).toMatchObject({ value: null, status: "unavailable" });
  // With risks on record both are calculated, and a trade without one is named.
  expect(progress({ kind: "maxRisk", target: 83.33 })).toMatchObject({ value: 83.33, status: "within" });
  expect(progress({ kind: "targetR" }).value).toBeCloseTo(tradeStats(trades.filter((t) => t.account === "acg" && t.date >= "2026-12-01")).r.total!, 10);
  expect(progress({ kind: "journal", target: 100 }, { trades: [] })).toMatchObject({ value: null, status: "unavailable" });
  expect(progress({ kind: "journal", target: 100 })).toMatchObject({ value: 0, status: "progress" });
});

test("goals are validated, and firm rules need one prop account", () => {
  const input: GoalInput = { kind: "profit", scope: "all", target: "500", from: "2026-12-01", to: "2026-12-31", lossBasis: "", firmRule: false };
  const build = (patch: Partial<GoalInput>) => buildGoal({ ...input, ...patch }, accounts, ["snr"], "g");
  expect(build({})).toEqual({ goal: { id: "g", kind: "profit", scope: "all", target: 500, from: "2026-12-01", to: "2026-12-31" } });
  for (const patch of [
    { target: "0" }, { target: "abc" }, { kind: "minDays", target: "1.5" }, { kind: "journal", target: "101" }, { kind: "gain" }, { kind: "payout", scope: "personal" },
    { firmRule: true }, { firmRule: true, scope: "personal" }, { from: "2027-01-01" }, { kind: "maxLoss", scope: "acg" }, { scope: "gone" },
  ]) {
    expect(build(patch), JSON.stringify(patch)).toHaveProperty("error");
  }
  expect(build({ kind: "maxLoss", scope: "acg", lossBasis: "peak", firmRule: true })).toHaveProperty("goal.firmRule", true);
});

const plan: ForecastInput = {
  balance: 1000, winRate: 50, breakEvenRate: 0, averageWinR: 2, averageLossR: 1, trades: 10, mode: "fixed", risk: 10, withdrawal: 0, withdrawEvery: 5, goal: 0,
};

test("a forecast is the average of its assumptions", () => {
  expect(forecast(plan)).toMatchObject({ expectancyR: 0.5, profit: 50, goalTrade: null, stoppedAt: null });
  expect(forecast(plan).breakEvenWinRate).toBeCloseTo(100 / 3, 8);
  expect(forecast({ ...plan, mode: "simple", risk: 1 }).profit).toBe(50);
  expect(forecast({ ...plan, mode: "compound", risk: 1 }).profit).toBeCloseTo(1000 * (1.005 ** 10 - 1), 2);
  expect(forecast({ ...plan, breakEvenRate: 20, winRate: 40 }).expectancyR).toBeCloseTo(0.4, 10);
  expect(forecast({ ...plan, goal: 1020 }).goalTrade).toBe(4);
});

test("withdrawals reduce the balance and still count in the result", () => {
  const result = forecast({ ...plan, withdrawal: 25 });
  expect(result).toMatchObject({ withdrawn: 50, profit: 50 });
  expect(result.balances.at(-1)).toBe(1000);
});

test("a losing plan stops when the balance cannot cover the risk", () => {
  const result = forecast({ ...plan, winRate: 0, risk: 300 });
  expect(result.stoppedAt).toBe(4);
  expect(result.balances).toEqual([1000, 700, 400, 100]);
});

test("impossible assumptions are refused", () => {
  for (const patch of [{ winRate: 101 }, { winRate: 80, breakEvenRate: 30 }, { trades: 2.5 }, { balance: NaN }, { mode: "compound" as const, risk: 150 }, { trades: 5000 }]) {
    expect(forecastError({ ...plan, ...patch }), JSON.stringify(patch)).not.toBeNull();
  }
  expect(forecastError(plan)).toBeNull();
});
