import { expect, test } from "vitest";
import { monthlyValues } from "@/lib/analytics/monthly";
import { accountLinks } from "@/lib/accounts/account-links";
import type { CashRecord } from "@/lib/domain/types";
import { overviewData } from "@/lib/finance/overview";
import {
  addCashRecord, attributeTrade, deleteAccount, deleteCashRecord, getWorkspace, importTrades, saveTradeRisk, setArchived, updateCashRecord, updateJournal,
} from "@/state/workspace-store";

const overview = () => overviewData({ ...getWorkspace(), period: "month", type: "all", accountId: "all" });
const december = (metric: Parameters<typeof monthlyValues>[0]) => monthlyValues(metric, 2026, { ...getWorkspace(), scope: "all", type: "all" })[11].value;
const expense: CashRecord = { id: "M-1", date: "2026-12-10", account: "", kind: "FX Replay", group: "overhead", amount: 100, status: "Paid", source: "Manual preview" };

test("every kind of record change reaches the shared figures at once", () => {
  const before = overview();
  expect(getWorkspace()).toBe(getWorkspace());

  saveTradeRisk("T-1001", { initialRisk: 72, plannedRr: 5 });
  const risked = overview();
  expect(risked.stats.r.total! - before.stats.r.total!).toBeCloseTo(180 / 72 - 180 / 83.33, 10);
  expect(december("r")).toBe(risked.stats.r.total);
  saveTradeRisk("T-1001", { initialRisk: 72, plannedRr: 6, net: 350 });
  expect(overview().stats.net).toBeCloseTo(before.stats.net + 170, 2);
  expect(overview().stats.plannedRr.average).toBeGreaterThan(risked.stats.plannedRr.average!);
  expect(overview().chart("growth").value).toBeGreaterThan(before.chart("growth").value!);

  const tagged = (id: string) => overviewData({ ...getWorkspace(), period: "month", type: "all", accountId: "all", strategyId: id }).stats.count;
  const [snr, crt] = [tagged("snr"), tagged("crt")];
  attributeTrade("T-1001", "crt");
  expect([tagged("snr"), tagged("crt")]).toEqual([snr - 1, crt + 1]);

  importTrades([{ ticket: "9001", date: "2026-12-18", account: "acg", symbol: "XAUUSD", direction: "Buy", net: 10, fees: 0, strategyId: null } as never]);
  expect(overview().stats.count).toBe(before.stats.count + 1);
  expect(december("count")).toBe(before.stats.count + 1);

  addCashRecord(expense);
  expect(overview().summary.expenses).toBe(before.summary.expenses + 100);
  updateCashRecord({ ...expense, amount: 40 });
  expect(december("expenses")).toBe(before.summary.expenses + 40);
  deleteCashRecord(expense.id);
  expect(overview().summary.expenses).toBe(before.summary.expenses);
});

test("a journal note leaves trades, accounts and cash untouched, so nothing is recalculated", () => {
  const { trades, accounts, cash } = getWorkspace();
  updateJournal("T-1002", (entry) => ({ ...entry, notes: "Waited for the retest" }));
  const after = getWorkspace();
  expect(after.journal["T-1002"].notes).toBe("Waited for the retest");
  expect(after.trades).toBe(trades);
  expect(after.accounts).toBe(accounts);
  expect(after.cash).toBe(cash);
});

test("archiving keeps every total, and permanent deletion removes the account's own", () => {
  const before = overview();
  setArchived("edge", true);
  expect(getWorkspace().accounts.find((a) => a.id === "edge")!.archivedAt).toBeTruthy();
  expect(overview().stats).toEqual(before.stats);
  expect(overview().chart("balance").value).toBe(before.chart("balance").value);
  setArchived("edge", false);
  expect(getWorkspace().accounts.find((a) => a.id === "edge")!.archivedAt).toBeUndefined();

  const { trades, cash, certificates, journal, goals } = getWorkspace();
  const own = trades.filter((t) => t.account === "edge" && t.date >= "2026-12-01");
  deleteAccount("edge", accountLinks("edge", { trades, cash, certificates, journal, goals }));
  const after = overview();
  expect(after.stats.count).toBe(before.stats.count - own.length);
  expect(after.chart("balance").value).toBe(before.chart("balance").value! - 25260);
  expect(december("count")).toBe(after.stats.count);
});
