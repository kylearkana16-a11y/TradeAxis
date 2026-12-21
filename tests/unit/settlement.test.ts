import { expect, test } from "vitest";
import type { CashRecord, Settlements } from "@/lib/domain/types";
import { accountData } from "@/lib/finance/account";
import { propCash } from "@/lib/finance/cash";
import { overviewData } from "@/lib/finance/overview";
import { ledgerRecords } from "@/lib/finance/records";
import { applySettlements, buildSettlement, pendingMatch, recordedReceipts } from "@/lib/finance/settlement";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const pending = cash.find((r) => r.group === "pending")!;
const settled: Settlements = { [pending.id]: { receivedDate: "2026-12-19" } };
const receipt: CashRecord = { ...pending, id: "M-1", group: "payout", status: "Received", date: "2026-12-19", source: "Manual preview" };

test("a settled payout moves from pending to received cash once, and leaves the source entry unchanged", () => {
  const before = structuredClone(cash);
  const after = applySettlements(cash, settled);
  expect(cash).toEqual(before);
  expect(after).toHaveLength(cash.length);
  expect(after.find((r) => r.id === pending.id)).toEqual({
    ...pending, group: "payout", status: "Received", date: "2026-12-19", pendingSince: "2026-12-18",
  });
  expect(propCash(after)).toMatchObject({ payouts: 3000, net: 1854, pending: 0, expenses: propCash(cash).expenses });
  expect(ledgerRecords(after, "pending")).toEqual([]);
  expect(ledgerRecords(after, "prop").filter((r) => r.id === pending.id)).toHaveLength(1);
});

test("Overview and the account agree, and trading P&L does not change", () => {
  const view = (records: CashRecord[]) => ({
    overview: overviewData({ accounts, trades, cash: records, period: "all", type: "prop", accountId: "all" }),
    account: accountData(accounts.find((a) => a.id === "acg")!, { trades, cash: records, period: "all" }),
  });
  const before = view(cash);
  const after = view(applySettlements(cash, settled));
  expect(after.overview.summary.prop.net - before.overview.summary.prop.net).toBe(750);
  expect(after.account.prop!.net - before.account.prop!.net).toBe(750);
  expect(after.overview.stats).toEqual(before.overview.stats);
});

test("a payout cannot be settled twice or with an invalid date", () => {
  const build = (receivedDate: string, records: readonly CashRecord[] = cash) =>
    buildSettlement(pending.id, { receivedDate, recordId: "" }, records);
  expect(build("2026-12-18")).toEqual({ settlement: { receivedDate: "2026-12-18" } });
  for (const date of ["", "2026-12-17", "2026-12-20", "2026-02-30"]) expect(build(date), date).toHaveProperty("error");
  expect(build("2026-12-19", applySettlements(cash, settled))).toHaveProperty("error");
  expect(buildSettlement("C-1", { receivedDate: "2026-12-19", recordId: "" }, cash)).toHaveProperty("error");
});

test("cash that was already recorded is linked instead of counted again", () => {
  const all = [...cash, receipt];
  expect(pendingMatch(receipt, cash)).toBe(pending);
  expect(pendingMatch({ ...receipt, amount: 749.99 }, cash)).toBeUndefined();
  expect(pendingMatch({ ...receipt, group: "refund" }, cash)).toBeUndefined();
  expect(recordedReceipts(pending, all)).toEqual([receipt]);
  expect(recordedReceipts(pending, [...cash, { ...receipt, account: "edge" }, { ...receipt, date: "2026-12-01" }])).toEqual([]);

  const result = buildSettlement(pending.id, { receivedDate: "", recordId: receipt.id }, all);
  expect(result).toEqual({ settlement: { receivedDate: "2026-12-19", recordId: "M-1" } });
  const after = applySettlements(all, "settlement" in result ? { [pending.id]: result.settlement } : {});
  expect(propCash(after)).toMatchObject({ payouts: 3000, pending: 0 });
  expect(after.find((r) => r.id === "M-1")).toEqual({ ...receipt, pendingSince: "2026-12-18" });
  expect(recordedReceipts({ ...pending, id: "other" }, after)).toEqual([]);
});

test("a settlement whose linked receipt is missing leaves the payout pending", () => {
  const after = applySettlements(cash, { [pending.id]: { receivedDate: "2026-12-19", recordId: "gone" }, unknown: { receivedDate: "2026-12-19" } });
  expect(after).toEqual(cash);
});
