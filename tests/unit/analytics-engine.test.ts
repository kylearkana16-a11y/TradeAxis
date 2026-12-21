import { expect, test } from "vitest";
import { periodRanges } from "@/lib/analytics/periods";
import { analyze, queryTrades, recoveryFactor } from "@/lib/analytics/query";
import { accountReturns, balanceHistory, dailyReturns, growthDrawdown, highestBalance, pnlDrawdown } from "@/lib/analytics/returns";
import { isOverlap, SESSION_KEYS, sessionOf, sessionsAt } from "@/lib/analytics/sessions";
import { byClose, dayStreaks, tradeStreaks } from "@/lib/analytics/streaks";
import type { Account, CashRecord, Trade } from "@/lib/domain/types";
import { tradeStats } from "@/lib/finance/trading";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const account = (id: string) => accounts.find((a) => a.id === id)!;
const live: Account = { ...account("personal"), balance: 1650, observedAt: "2026-12-10 17:30 PHT" };
const trade = (id: string, date: string, net: number, extra: Partial<Trade> = {}): Trade => ({
  id, date, account: "personal", symbol: "XAUUSD", strategyId: null, direction: "Buy", net, fees: 0, ...extra,
});
const transfer = (date: string, kind: string, amount: number): CashRecord => ({
  id: date + kind, date, account: "personal", kind, amount, group: "transfer", status: "Settled", source: "Synthetic",
});
const sample = { trades, cash };

test("a live gain is chain-linked and transfers never count as performance", () => {
  // Opens at 1000, +100 = 1100. Deposits 500 (base 1600), +100, withdraws 100 = 1600. Then +50 = 1650.
  const data = {
    trades: [trade("1", "2026-12-01", 100), trade("2", "2026-12-03", 100), trade("3", "2026-12-04", 50)],
    cash: [transfer("2026-12-03", "Deposit", 500), transfer("2026-12-03", "Withdrawal", 100)],
  };
  expect(balanceHistory(live, data)).toEqual({
    opening: 1000,
    points: [{ date: "2026-12-01", value: 1100 }, { date: "2026-12-03", value: 1600 }, { date: "2026-12-04", value: 1650 }],
  });
  expect(dailyReturns(live, data)!.map((r) => r.base)).toEqual([1000, 1600, 1600]);
  const returns = accountReturns(live, data)!;
  expect(returns.gain).toBeCloseTo((1.1 * 1.0625 * 1.03125 - 1) * 100, 10);
  expect(returns.absoluteGain).toBeCloseTo((250 / 1500) * 100, 10);
  // Geometric: compounding the daily figure gives the gain back, which an arithmetic mean would not.
  expect((1 + returns.daily! / 100) ** 3).toBeCloseTo(1 + returns.gain! / 100, 10);
  expect(returns.monthly).toBeCloseTo(returns.gain!, 10);
  expect(returns.sharpe).toBeNull();
  // A period starts from the balance carried into it.
  expect(accountReturns(live, data, { from: "2026-12-04" })!.absoluteGain).toBeCloseTo((50 / 1600) * 100, 10);
});

test("trades after the snapshot do not change the opening balance", () => {
  const before = { trades: [trade("1", "2026-12-01", 650)], cash: [] };
  const after = { ...before, trades: [...before.trades, trade("2", "2026-12-15", 40)] };
  expect(balanceHistory(live, after)!.opening).toBe(balanceHistory(live, before)!.opening);
  expect(balanceHistory(live, after)!.points.at(-1)).toEqual({ date: "2026-12-15", value: 1690 });
});

test("a prop gain uses the allocation, and payouts never change it", () => {
  const all = accountReturns(account("acg"), sample)!;
  const net = tradeStats(trades.filter((t) => t.account === "acg")).net;
  expect(all.gain).toBeCloseTo((net / 50000) * 100, 8);
  expect(all.absoluteGain).toBeCloseTo(all.gain!, 8);
  expect(accountReturns(account("acg"), { trades, cash: [] })!.gain).toBe(all.gain);
});

test("unsupported returns stay unavailable", () => {
  expect(accountReturns({ ...live, balance: null, openingBalance: null }, { trades: [trade("1", "2026-12-01", 5)], cash: [] })).toBeNull();
  expect(dailyReturns({ ...live, balance: 100 }, { trades: [trade("1", "2026-12-01", 500)], cash: [] })).toBeNull();
  expect(highestBalance(account("old"), sample)).toBeNull();
  const data = { accounts, ...sample };
  expect(analyze({ ...data, accounts: [] }, {})).toMatchObject({ returns: null, unavailable: "noTrades" });
  expect(analyze(data, { scope: "acg", instrument: "XAUUSD" })).toMatchObject({ returns: null, unavailable: "tradeFilter" });
  expect(analyze(data, { scope: "acg" }).unavailable).toBeNull();
  expect(analyze(data, { scope: "acg", currency: "EUR" }).trades).toEqual([]);
  expect(tradeStats([])).toMatchObject({ best: null, commission: null, duration: { average: null, covered: 0 } });
});

test("drawdown, recovery factor and the highest balance", () => {
  const list = [trade("1", "2026-12-01", 200), trade("2", "2026-12-02", -300), trade("3", "2026-12-03", 150)];
  expect(pnlDrawdown(list)).toBe(300);
  expect(recoveryFactor(list)).toBeCloseTo(50 / 300, 10);
  expect(recoveryFactor([list[0]])).toBeNull();
  const drawdown = growthDrawdown(dailyReturns(live, { trades: list, cash: [] })!)!;
  expect(drawdown.max).toBeCloseTo((300 / 1800) * 100, 10);
  expect(drawdown.current).toBeCloseTo((1 - 1650 / 1800) * 100, 10);
  expect(highestBalance(live, { trades: list, cash: [] })).toEqual({ date: "2026-12-01", value: 1800 });
});

test("filters combine and cover every trade once", () => {
  const data = { accounts, trades };
  expect(queryTrades(data, {})).toHaveLength(trades.length);
  expect(queryTrades(data, { firm: "Equity Edge" }).every((t) => t.account === "edge")).toBe(true);
  expect(queryTrades(data, { direction: "Buy" }).length + queryTrades(data, { direction: "Sell" }).length).toBe(trades.length);
  expect(queryTrades(data, { outcome: "breakeven" }).every((t) => t.net === 0)).toBe(true);
  expect(SESSION_KEYS.flatMap((session) => queryTrades(data, { session })).length).toBe(trades.length);
  expect(queryTrades({ ...data, accounts: [{ ...account("acg"), archivedAt: "2026-12-19" }] }, { lifecycle: "active" })).toEqual([]);
});

test("sessions follow daylight saving and count an overlap once", () => {
  // London opens at 08:00 local: 08:00 UTC in winter, 07:00 UTC in summer.
  expect(sessionsAt("2026-12-01T07:30:00Z")).toEqual(["tokyo"]);
  expect(sessionsAt("2026-07-01T07:30:00Z")).toEqual(["tokyo", "london"]);
  // New York opens at 13:00 UTC in winter and 12:00 UTC in summer.
  expect(sessionOf({ openedAt: "2026-12-01T12:30:00Z" })).toBe("london");
  expect(sessionOf({ openedAt: "2026-07-01T12:30:00Z" })).toBe("newyork");
  expect(isOverlap({ openedAt: "2026-07-01T12:30:00Z" })).toBe(true);
  // Sydney is on daylight saving in December: 08:00 local is 21:00 UTC. The local weekday decides, so Sunday evening UTC counts.
  expect(sessionOf({ openedAt: "2026-12-06T21:30:00Z" })).toBe("sydney");
  expect(sessionOf({ openedAt: "2026-12-05T21:30:00Z" })).toBe("off");
  expect(sessionOf({ openedAt: "2026-12-01T00:30:00Z" })).toBe("tokyo");
  expect(sessionOf({})).toBe("unknown");
});

test("trade streaks: break-even ends a streak, order is deterministic", () => {
  const nets = [10, 20, 0, 5, -1, -2, -3, 0];
  const list = nets.map((net, i) => trade(`T-${i + 1}`, "2026-12-01", net, { closedAt: `2026-12-01T0${i}:00:00Z` }));
  const streaks = tradeStreaks([...list].reverse());
  expect(streaks.history.map((s) => [s.outcome, s.length, s.net])).toEqual([["win", 2, 30], ["win", 1, 5], ["loss", 3, -6]]);
  expect(streaks.current).toBeNull();
  expect(streaks.wins).toMatchObject({ longest: { length: 2 }, average: 1.5 });
  expect(tradeStreaks(list.slice(0, 7)).current).toMatchObject({ outcome: "loss", length: 3 });
  const tied = ["T-10", "T-9"].map((id) => trade(id, "2026-12-01", 1));
  expect(byClose(tied).map((t) => t.id)).toEqual(["T-9", "T-10"]);
  expect(tradeStreaks([])).toMatchObject({ current: null, wins: { longest: null, average: null } });
});

test("day streaks use daily results, not single trades", () => {
  const list = [trade("1", "2026-12-01", 50), trade("2", "2026-12-01", -20), trade("3", "2026-12-04", 5), trade("4", "2026-12-07", -9)];
  expect(dayStreaks(list).history.map((s) => [s.outcome, s.length, s.net])).toEqual([["win", 2, 35], ["loss", 1, -9]]);
  expect(tradeStreaks(list).history).toHaveLength(4);
});

test("periods compare the same elapsed length", () => {
  const of = (id: string, today = "2026-12-19") => periodRanges({ from: "2026-12-10", to: "2026-12-14" }, today).find((p) => p.id === id)!;
  expect(of("week")).toMatchObject({ from: "2026-12-14", previous: { from: "2026-12-07", to: "2026-12-12" } });
  expect(of("month")).toMatchObject({ from: "2026-12-01", previous: { from: "2026-11-01", to: "2026-11-19" } });
  expect(of("quarter")).toMatchObject({ from: "2026-10-01", previous: { from: "2026-07-01", to: "2026-09-19" } });
  expect(of("year").previous).toMatchObject({ from: "2025-01-01", to: "2025-12-19" });
  expect(of("month", "2026-03-31").previous).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
  expect(of("custom").previous).toMatchObject({ from: "2026-12-05", to: "2026-12-09" });
  expect(of("all").previous).toBeNull();
  expect(periodRanges({ from: "2026-12-14", to: "2026-12-10" }).some((p) => p.id === "custom")).toBe(false);
});

test("sample times close on the recorded Manila date", () => {
  const manila = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" });
  for (const t of trades) {
    expect(manila.format(new Date(t.closedAt!)), t.id).toBe(t.date);
    expect(t.closedAt! > t.openedAt!).toBe(true);
    expect(t.commission! + t.swap!).toBe(t.fees);
  }
});
