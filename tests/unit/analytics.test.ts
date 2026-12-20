import { expect, test } from "vitest";
import type { Trade } from "@/lib/domain/types";
import { accountData } from "@/lib/finance/account";
import { analyticsData, byInstrument, byMonth, UNASSIGNED, type AnalyticsFilter } from "@/lib/finance/analytics";
import { attributeTrades, defaultAssignments, relevantAccounts, taggedTrades } from "@/lib/finance/attribution";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureStrategies as strategies } from "@/lib/fixtures/strategies";
import { fixtureTrades } from "@/lib/fixtures/trades";
import { strategyNameError } from "@/lib/strategies";

const everything: AnalyticsFilter = { period: "all", accountId: "all", instrument: "all", strategyId: "all" };
const analyze = (filter: Partial<AnalyticsFilter> = {}, trades: Trade[] = fixtureTrades) =>
  analyticsData({ accounts, trades, cash, strategies }, { ...everything, ...filter });
const total = (groups: { stats: { count: number } }[]) => groups.reduce((n, g) => n + g.stats.count, 0);

test("every breakdown accounts for each filtered trade exactly once", () => {
  for (const filter of [{}, { period: "month" as const }, { accountId: "acg" }, { instrument: "EURUSD" }, { strategyId: "crt" }]) {
    const data = analyze(filter);
    expect(data.stats.count).toBeGreaterThan(0);
    for (const groups of [data.strategies, data.accounts, byInstrument(data.trades), byMonth(data.trades)]) {
      expect(total(groups)).toBe(data.stats.count);
    }
  }
});

test("filters combine", () => {
  const { trades, strategies: groups } = analyze({ period: "month", accountId: "edge", instrument: "EURUSD", strategyId: "crt" });
  expect(trades.map((t) => t.id)).toEqual(["T-E101", "T-E104"]);
  expect(groups.map((g) => g.id)).toEqual(["crt"]);
});

test("re-attributing a trade moves it between strategies without changing the total", () => {
  const before = analyze();
  const after = analyze({}, attributeTrades(fixtureTrades, { "T-1001": null, "T-1002": "snr" }, strategies));
  const count = (data: typeof before, id: string) => data.strategies.find((s) => s.id === id)!.stats.count;
  expect(after.stats).toEqual(before.stats);
  expect(count(after, UNASSIGNED)).toBe(count(before, UNASSIGNED) + 1);
  expect(count(after, "crt")).toBe(count(before, "crt") - 1);
  expect(count(after, "snr")).toBe(count(before, "snr"));
});

test("cash follows the account and period, never the instrument or strategy", () => {
  expect(analyze({ instrument: "USOIL", strategyId: "snr" }).prop).toEqual(analyze().prop);
  expect(analyze({ accountId: "personal" }).prop.payouts).toBe(0);
});

test("assigning an account attributes none of its trades", () => {
  const assignments = { ...defaultAssignments(accounts, fixtureTrades), personal: ["snr"] };
  const relevant = relevantAccounts("snr", { accounts, trades: fixtureTrades, assignments });
  expect(relevant.map((a) => a.id)).toContain("personal");
  expect(taggedTrades(fixtureTrades, "snr").filter((t) => t.account === "personal")).toEqual([]);
});

test("expectancy is net P&L per closed trade and matches the account page", () => {
  const { stats } = analyze({ accountId: "acg", period: "month" });
  const account = accounts.find((a) => a.id === "acg")!;
  expect(stats.expectancy).toBeCloseTo(868.68 / 12);
  expect(accountData(account, { trades: fixtureTrades, cash, period: "month" }).stats.expectancy).toBe(stats.expectancy);
  expect(tradeStats([])).toMatchObject({ expectancy: null, winRate: null, profitFactor: null });
});

test("strategy names are required, unique and never Unassigned", () => {
  expect(strategyNameError("", strategies, "")).toMatch(/Enter a strategy name/);
  expect(strategyNameError("x".repeat(71), strategies, "")).toMatch(/Enter a strategy name/);
  expect(strategyNameError("snr", strategies, "")).toMatch(/unique/);
  expect(strategyNameError("UNASSIGNED", strategies, "")).toMatch(/unique/);
  expect(strategyNameError("SNR", strategies, "snr")).toBeNull();
  expect(strategyNameError("Trend", strategies, "")).toBeNull();
});
