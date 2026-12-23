import { expect, test } from "vitest";
import type { CashRecord, Settlements } from "@/lib/domain/types";
import { accountData } from "@/lib/finance/account";
import { propCash } from "@/lib/finance/cash";
import { overviewData } from "@/lib/finance/overview";
import { ledgerRecords } from "@/lib/finance/records";
import { applySettlements, buildReceipt, buildReversal, normalizeSettlements, payoutProgress, pendingMatch, recordedReceipts } from "@/lib/finance/settlement";
import { deductibilityTotals, financialSummary } from "@/lib/finance/summary";
import { buildGeneralRecord, reviewLabel } from "@/lib/finance/general";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const pending = cash.find((r) => r.group === "pending")!;
const settled: Settlements = { [pending.id]: [{ receivedDate: "2026-12-19" }] };
const receipt: CashRecord = { ...pending, id: "M-1", group: "payout", status: "Received", date: "2026-12-19", source: "Manual preview" };

test("a settled payout moves from pending to received cash once, and leaves the source entry unchanged", () => {
  const before = structuredClone(cash);
  const after = applySettlements(cash, settled);
  expect(cash).toEqual(before);
  expect(after).toHaveLength(cash.length);
  expect(after.find((r) => r.id === pending.id)).toEqual({
    ...pending, group: "payout", status: "Received", date: "2026-12-19", pendingSince: "2026-12-18", receiptOf: pending.id, derived: true,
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

const input = (fields: Partial<Parameters<typeof buildReceipt>[1]> = {}) => ({
  id: "R-1", amount: "750", receivedDate: "2026-12-19", recordId: "", reference: "", notes: "", ...fields,
});
const NOW = "2026-12-19T10:00:00.000Z";

test("a receipt is refused above the outstanding balance, at zero, or with an invalid date", () => {
  const build = (fields: Partial<ReturnType<typeof input>>, settlements: Settlements = {}) =>
    buildReceipt(pending.id, input(fields), cash, settlements, "2026-12-19", NOW);
  expect(build({ receivedDate: "2026-12-18" })).toEqual({ receipt: { id: "R-1", receivedDate: "2026-12-18", amount: 750, createdAt: NOW } });
  for (const date of ["", "2026-12-17", "2026-12-20", "2026-02-30"]) expect(build({ receivedDate: date }), date).toHaveProperty("error");
  for (const amount of ["0", "-5", "750.01", "1.234", "abc", ""]) expect(build({ amount }), amount).toHaveProperty("error");
  expect(build({}, settled)).toEqual({ error: "This payout is already fully received." });
  expect(buildReceipt("C-1", input(), cash, {}, "2026-12-19")).toHaveProperty("error");
});

test("an earlier complete settlement is read as one receipt of the whole amount", () => {
  const legacy = normalizeSettlements({ [pending.id]: { receivedDate: "2026-12-19" }, broken: 5 });
  expect(legacy).toEqual(settled);
  expect(payoutProgress(pending, legacy[pending.id], cash)).toMatchObject({ received: 750, outstanding: 0, status: "Fully Received" });
});

test("cash that was already recorded is linked instead of counted again", () => {
  const all = [...cash, receipt];
  expect(pendingMatch(receipt, cash)).toBe(pending);
  expect(pendingMatch({ ...receipt, amount: 749.99 }, cash)).toBeUndefined();
  expect(pendingMatch({ ...receipt, group: "refund" }, cash)).toBeUndefined();
  expect(recordedReceipts(pending, all)).toEqual([receipt]);
  expect(recordedReceipts(pending, [...cash, { ...receipt, account: "edge" }, { ...receipt, date: "2026-12-01" }, { ...receipt, amount: 750.01 }])).toEqual([]);

  const result = buildReceipt(pending.id, input({ recordId: receipt.id, amount: "" }), all, {}, "2026-12-19", NOW);
  expect(result).toEqual({ receipt: { id: "R-1", receivedDate: "2026-12-19", amount: 750, recordId: "M-1", createdAt: NOW } });
  const settlements = "receipt" in result ? { [pending.id]: [result.receipt] } : {};
  const after = applySettlements(all, settlements);
  expect(propCash(after)).toMatchObject({ payouts: 3000, pending: 0 });
  expect(after.find((r) => r.id === "M-1")).toEqual({ ...receipt, pendingSince: "2026-12-18", receiptOf: pending.id });
  expect(recordedReceipts({ ...pending, id: "other" }, after, settlements)).toEqual([]);
});

test("a settlement whose linked receipt is missing leaves the payout pending", () => {
  const after = applySettlements(cash, { [pending.id]: [{ receivedDate: "2026-12-19", recordId: "gone" }], unknown: [{ receivedDate: "2026-12-19" }] });
  expect(after.filter((r) => r.group !== "pending")).toEqual(cash.filter((r) => r.group !== "pending"));
  expect(propCash(after)).toEqual(propCash(cash));
});

// P2E.1 owner cases on one $2,500 request.
const request: CashRecord = { ...pending, id: "P-2500", amount: 2500, date: "2026-11-20" };
const base = [...cash.filter((r) => r.id !== pending.id), request];
const receive = (id: string, amount: string, receivedDate: string, settlements: Settlements, today = "2026-12-19") => {
  const result = buildReceipt(request.id, input({ id, amount, receivedDate }), base, settlements, today, NOW);
  if ("error" in result) throw new Error(result.error);
  return { ...settlements, [request.id]: [...(settlements[request.id] ?? []), result.receipt] };
};
const progressOf = (settlements: Settlements) => payoutProgress(request, settlements[request.id], base);

test("A: a $2,500 payout received as $1,500 then $1,000 is partially, then fully received", () => {
  const first = receive("R-1", "1500", "2026-11-25", {});
  expect(progressOf(first)).toMatchObject({ requested: 2500, received: 1500, outstanding: 1000, status: "Partially Received" });
  const shown = applySettlements(base, first);
  expect(shown.find((r) => r.id === request.id)).toMatchObject({ group: "pending", amount: 1000, requested: 2500 });
  expect(propCash(shown).pending).toBe(propCash(cash).pending - 750 + 1000);
  const second = receive("R-2", "1000", "2026-12-02", first);
  expect(progressOf(second)).toMatchObject({ received: 2500, outstanding: 0, status: "Fully Received" });
  const done = applySettlements(base, second);
  expect(done.some((r) => r.id === request.id)).toBe(false);
  expect(done.filter((r) => r.receiptOf === request.id).map((r) => [r.date, r.amount])).toEqual([["2026-11-25", 1500], ["2026-12-02", 1000]]);
  expect(propCash(done).payouts - propCash(applySettlements(base, {})).payouts).toBe(2500);
});

test("B and C: a repeated receipt and an over-settlement change nothing", () => {
  const first = receive("R-1", "1500", "2026-11-25", {});
  expect(() => receive("R-3", "1200", "2026-11-26", first)).toThrow("more than the outstanding $1000.00");
  expect(progressOf(first)).toMatchObject({ received: 1500, outstanding: 1000 });
  const full = receive("R-2", "1000", "2026-12-02", first);
  expect(() => receive("R-2", "1000", "2026-12-02", full)).toThrow("already fully received");
});

test("D: a recording error is removed from every period; the record and its reason stay", () => {
  const full = receive("R-2", "1000", "2026-12-02", receive("R-1", "1500", "2026-11-25", {}));
  const reversal = buildReversal(full[request.id][1], { kind: "error", reason: "Typed twice", date: "" }, "2026-12-19", NOW);
  expect(reversal).toEqual({ reversal: { kind: "error", reason: "Typed twice", at: NOW } });
  const corrected = { [request.id]: full[request.id].map((s) => (s.id === "R-2" && "reversal" in reversal ? { ...s, reversal: reversal.reversal } : s)) };
  expect(progressOf(corrected)).toMatchObject({ received: 1500, outstanding: 1000, status: "Partially Received" });
  expect(progressOf(corrected).receipts).toHaveLength(2);
  const shown = applySettlements(base, corrected);
  expect(shown.some((r) => r.id === "R-2" || r.reversalOf)).toBe(false);
  expect(buildReversal(corrected[request.id][1], { kind: "error", reason: "Again", date: "" })).toEqual({ error: "This receipt was already reversed." });
  expect(buildReversal(full[request.id][0], { kind: "error", reason: "  ", date: "" })).toHaveProperty("error");
});

test("E: returned money keeps the receipt in its month and counts the reversal in a later month", () => {
  const first = receive("R-1", "1500", "2026-11-25", {});
  const returned = buildReversal(first[request.id][0], { kind: "returned", reason: "Chargeback", date: "2026-12-05" }, "2026-12-19", NOW);
  if ("error" in returned) throw new Error(returned.error);
  expect(buildReversal(first[request.id][0], { kind: "returned", reason: "Chargeback", date: "2026-11-24" }, "2026-12-19")).toHaveProperty("error");
  const after = { [request.id]: [{ ...first[request.id][0], reversal: returned.reversal }] };
  expect(progressOf(after)).toMatchObject({ received: 0, outstanding: 2500, status: "Pending" });
  const shown = applySettlements(base, after);
  const month = (m: string) => financialSummary(shown.filter((r) => r.date.startsWith(m) && r.account === request.account)).payouts;
  const before = (m: string) => financialSummary(cash.filter((r) => r.date.startsWith(m) && r.account === request.account && r.id !== pending.id)).payouts;
  expect(month("2026-11") - before("2026-11")).toBe(1500);
  expect(month("2026-12") - before("2026-12")).toBe(-1500);
  expect(shown.find((r) => r.reversalOf === "R-1")).toMatchObject({ date: "2026-12-05", amount: -1500, kind: "Payout reversal", description: "Chargeback" });
  expect(shown.find((r) => r.id === request.id)).toMatchObject({ amount: 2500, group: "pending" });
  expect(shown.find((r) => r.id === request.id)?.requested).toBeUndefined();
});

test("G and H: a partial deduction holds its confirmed part; an earlier partial review stays unconfirmed", () => {
  const fields = { type: "expense", category: "Trading software", customCategory: "", description: "", amount: "100", currency: "USD", status: "Paid", date: "2026-12-10", accountId: "", recurring: "", deductibility: "partial", reference: "" };
  const make = (extra: object) => buildGeneralRecord({ ...fields, ...extra }, accounts, "G-1", undefined, "2026-12-19");
  const byAmount = make({ deductibleValue: "40", deductibleUnit: "amount" });
  const byPercent = make({ deductibleValue: "40", deductibleUnit: "percent" });
  expect(byAmount).toMatchObject({ record: { amount: 100, deductibility: "partial", deductibleAmount: 40 } });
  expect(byPercent).toEqual(byAmount);
  for (const value of ["", "0", "-1", "100", "120"]) expect(make({ deductibleValue: value, deductibleUnit: "amount" }), value).toHaveProperty("error");
  for (const value of ["0", "100", "101", "-5"]) expect(make({ deductibleValue: value, deductibleUnit: "percent" }), value).toHaveProperty("error");
  const expense = "record" in byAmount ? byAmount.record : undefined!;
  const legacy: CashRecord = { ...expense, id: "G-2", deductibleAmount: undefined };
  const totals = deductibilityTotals([expense, legacy]);
  expect(totals).toMatchObject({ actual: 200, deductible: 40, nonDeductible: 60, partialMissing: 100, partial: 200 });
  expect(financialSummary([expense])).toMatchObject({ general: 100, expenses: 100 });
  expect(reviewLabel(expense)).toBe("Partially deductible · 40.00 (40%) deductible");
  expect(reviewLabel(legacy)).toBe("Partially deductible · amount missing, needs review");
});
