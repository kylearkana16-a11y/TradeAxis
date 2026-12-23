import { describe, expect, test } from "vitest";
import type { Account, Trade } from "@/lib/domain/types";
import { realizedR, summarizeR } from "@/lib/finance/r-multiple";
import { accountsInScope, forAccounts } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { centsText, manilaInstant, manualTradeDraft, parseManualTrade, signedCents, tradeSource, type ManualTradeInput } from "@/lib/trades/manual-trade";

const account = (id: string, extra: Partial<Account> = {}) => ({ id, label: id, environment: "real", ...extra }) as Account;
const accounts = [account("real-1"), account("demo-1", { environment: "demo" }), account("old", { archivedAt: "2026-12-01" })];
const NOW = new Date("2026-12-23T12:00:00Z");
const input = (over: Partial<ManualTradeInput> = {}): ManualTradeInput => ({
  accountId: "real-1",
  symbol: "xauusd",
  direction: "Buy",
  lots: "",
  entryPrice: "",
  exitPrice: "",
  stopLoss: "",
  takeProfit: "",
  openedAt: "",
  closedAt: "2026-12-22T09:30",
  pnlBasis: "net",
  pnl: "245.00",
  commission: "",
  swap: "",
  otherFees: "",
  initialRisk: "50",
  plannedRr: "",
  ...over,
});
const columns = (over: Partial<ManualTradeInput> = {}) => {
  const parsed = parseManualTrade(input(over), accounts, NOW);
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.columns;
};
const error = (over: Partial<ManualTradeInput>) => {
  const parsed = parseManualTrade(input(over), accounts, NOW);
  return "error" in parsed ? parsed.error : null;
};
const trade = (net: number, initialRisk: number | null, extra: Partial<Trade> = {}): Trade =>
  ({ id: `t${net}`, date: "2026-12-22", account: "real-1", symbol: "XAUUSD", strategyId: null, direction: "Buy", net, fees: null, initialRisk, ...extra }) as Trade;

describe("manual trade entry", () => {
  test("stores exact decimals and leaves unknown values unknown", () => {
    const c = columns({ lots: "0.12345678", entryPrice: "2650.12345678" });
    expect(c).toMatchObject({ symbol: "XAUUSD", lots: "0.12345678", entryPrice: "2650.12345678", exitPrice: null, stopLoss: null, takeProfit: null });
    expect(c).toMatchObject({ commission: null, swap: null, fees: null, recordedNet: "245.00", initialRisk: "50", plannedRr: null, openedAt: null });
  });

  test("the closing day is the Manila date; times are UTC instants", () => {
    const c = columns({ openedAt: "2026-12-22T23:10", closedAt: "2026-12-23T00:20" });
    expect(c.closedAt.toISOString()).toBe("2026-12-22T16:20:00.000Z");
    expect(c.tradingDay).toBe("2026-12-23");
    expect(manilaInstant("2026-02-30T10:00")).toBeUndefined();
  });

  test("a net P&L never has its costs subtracted again", () => {
    expect(columns({ pnl: "245.00", commission: "7.00", swap: "-1.50", otherFees: "0.50" })).toMatchObject({ recordedNet: "245.00", commission: "7.00", swap: "-1.50", fees: "0.50" });
  });

  test("a gross P&L subtracts commission, swap and other fees once; a negative swap is a credit", () => {
    expect(columns({ pnlBasis: "gross", pnl: "253.00", commission: "7.00", swap: "1.50", otherFees: "0.00" }).recordedNet).toBe("244.50");
    expect(columns({ pnlBasis: "gross", pnl: "253.00", commission: "7.00", swap: "-1.50", otherFees: "0" }).recordedNet).toBe("247.50");
    expect(columns({ pnlBasis: "gross", pnl: "0.10", commission: "0.20", swap: "0", otherFees: "0" }).recordedNet).toBe("-0.10");
  });

  test("a gross P&L with a missing cost is refused instead of guessed", () => {
    expect(error({ pnlBasis: "gross", pnl: "253", commission: "7" })).toMatch(/needs commission, swap and other fees/);
  });

  test("refuses invalid input", () => {
    expect(error({ accountId: "elsewhere" })).toMatch(/active trading accounts/);
    expect(error({ accountId: "old" })).toMatch(/active trading accounts/);
    expect(error({ direction: "Long" })).toMatch(/Buy or Sell/);
    expect(error({ closedAt: "" })).toMatch(/closing date/);
    expect(error({ openedAt: "2026-12-22T10:00", closedAt: "2026-12-22T09:00" })).toMatch(/close before it opened/);
    expect(error({ closedAt: "2026-12-30T10:00" })).toMatch(/future/);
    expect(error({ pnl: "12.345" })).toMatch(/two decimals/);
    expect(error({ lots: "0" })).toMatch(/lots above zero/);
    expect(error({ initialRisk: "0" })).toMatch(/Initial risk/);
    expect(error({ commission: "-1" })).toMatch(/positive/);
    expect(error({ plannedRr: "2" })).toMatch(/1:2/);
  });

  test("an archived account is kept only for the trade that already belongs to it", () => {
    expect("columns" in parseManualTrade(input({ accountId: "old" }), accounts, NOW, "old")).toBe(true);
  });

  test("exact cents helpers", () => {
    expect(signedCents("-0.05")).toBe(-5);
    expect(signedCents("1.5")).toBe(150);
    expect(signedCents("1e3")).toBeUndefined();
    expect(centsText(-5)).toBe("-0.05");
    expect(centsText(24450)).toBe("244.50");
  });

  test("source: manual has no broker key, CSV has a batch, sync has a key only", () => {
    expect(tradeSource({ importBatchId: null, externalKey: null })).toBe("Manual");
    expect(tradeSource({ importBatchId: "b", externalKey: "K" })).toBe("CSV");
    expect(tradeSource({ importBatchId: null, externalKey: "K" })).toBe("Sync");
  });

  test("a correction starts from the saved values, net of costs", () => {
    const draft = manualTradeDraft(trade(244.5, 50, { closedAt: "2026-12-22T01:30:00.000Z", commission: 7, plannedRr: 2 }));
    expect(draft).toMatchObject({ pnlBasis: "net", pnl: "244.50", commission: "7.00", swap: "", closedAt: "2026-12-22T09:30", initialRisk: "50.00", plannedRr: "1:2" });
  });
});

describe("realized R from saved trades", () => {
  test("+245 on 50 risk is +4.90R; -50 on 50 risk is -1.00R", () => {
    expect(realizedR(trade(245, 50))).toBeCloseTo(4.9, 10);
    expect(realizedR(trade(-50, 50))).toBe(-1);
  });

  test("a missing initial risk is unavailable, never 0R, and is counted in coverage", () => {
    expect(realizedR(trade(120, null))).toBeNull();
    const summary = summarizeR([trade(245, 50), trade(-50, 50), trade(120, null)]);
    expect(summary).toMatchObject({ covered: 2, count: 3 });
    // The sum of the signed trade values, +4.90R and -1.00R.
    expect(summary.total).toBeCloseTo(3.9, 10);
  });

  test("planned RR never produces a realized R", () => {
    expect(realizedR(trade(100, null, { plannedRr: 3 }))).toBeNull();
  });

  test("breakeven, win and loss outcomes", () => {
    const stats = tradeStats([trade(245, 50), trade(-50, 50), trade(0, 50)]);
    expect([stats.wins, stats.losses, stats.breakEven, stats.count]).toEqual([1, 1, 1, 3]);
  });
});

describe("environment scope of trades", () => {
  const trades = [trade(100, null, { id: "r", account: "real-1" }), trade(40, null, { id: "d", account: "demo-1" })];
  test("real by default, demo when chosen, both when asked", () => {
    expect(forAccounts(trades, accountsInScope(accounts, "all")).map((t) => t.id)).toEqual(["r"]);
    expect(forAccounts(trades, accountsInScope(accounts, "all", "demo")).map((t) => t.id)).toEqual(["d"]);
    expect(forAccounts(trades, accountsInScope(accounts, "all", "all")).map((t) => t.id)).toEqual(["r", "d"]);
    expect(forAccounts(trades, accountsInScope(accounts, "demo-1")).map((t) => t.id)).toEqual(["d"]);
  });
});
