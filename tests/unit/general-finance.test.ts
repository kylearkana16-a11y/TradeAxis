import { expect, test } from "vitest";
import type { CashRecord } from "@/lib/domain/types";
import { activityFor } from "@/lib/finance/activity";
import { buildGeneralRecord, reminders, type GeneralRecordInput } from "@/lib/finance/general";
import { FINANCE_TABS, inFinanceScope, isSameEntry, ledgerRecords, tabOf } from "@/lib/finance/records";
import { cashInScope } from "@/lib/finance/scope";
import { deductibilityTotals, financialSummary } from "@/lib/finance/summary";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";
import { formatMoney } from "@/lib/format";

const input: GeneralRecordInput = {
  type: "expense", category: "FX Replay", customCategory: "", description: "Annual plan", amount: "100", currency: "USD", status: "Paid",
  date: "2026-12-10", accountId: "", recurring: "", deductibility: "unreviewed", reference: "",
};
const attempt = (patch: Partial<GeneralRecordInput> = {}) => buildGeneralRecord({ ...input, ...patch }, accounts, "M-g");
function build(patch: Partial<GeneralRecordInput> = {}): CashRecord {
  const result = attempt(patch);
  if ("error" in result) throw new Error(result.error);
  return result.record;
}

test("a general expense needs no account and counts once, only in the whole business", () => {
  const record = build();
  expect(record).toMatchObject({ account: "", group: "overhead", status: "Paid", kind: "FX Replay" });
  const all = [...cash, record];
  expect(cashInScope(all, accounts, "all")).toContain(record);
  for (const scope of ["prop", "live", ...accounts.map((a) => a.id)]) expect(cashInScope(all, accounts, scope), scope).not.toContain(record);
  // A linked account is an explicit allocation, and only to that account.
  const linked = build({ accountId: "acg" });
  expect(accounts.filter((a) => cashInScope([linked], accounts, a.id).length).map((a) => a.id)).toEqual(["acg"]);
});

test("All Finances adds every paid expense and keeps transfers, pending and unpaid amounts out", () => {
  const before = financialSummary(cash);
  expect(before).toMatchObject({ expenses: 1274, payouts: 2250, refunds: 99, net: 1075, pending: 750, general: 29 });
  expect(before.roi).toBeCloseTo((1075 / 1274) * 100, 10);
  expect(before.live).toMatchObject({ deposits: 500, net: 500 });
  const after = financialSummary([...cash, build(), build({ status: "Unpaid", amount: "900", date: "2027-01-05" }), build({ type: "refund", amount: "25" })]);
  expect(after).toMatchObject({ expenses: 1374, refunds: 124, net: 1000, unpaid: 900, general: 129, generalRefunds: 25 });
  // Prop and live figures never see general records.
  expect(after.prop).toEqual(before.prop);
  expect(after.live).toEqual(before.live);
  expect(financialSummary([]).roi).toBeNull();
});

test("trading results never see general expenses", () => {
  const data = { accounts, trades, cash };
  expect(activityFor("2026-12", "all", { ...data, cash: [...cash, build()] }).net).toBe(activityFor("2026-12", "all", data).net);
  expect(activityFor("2026-12-10", "all", { ...data, cash: [...cash, build()] }).overhead).toBe(100);
});

test("other currencies are excluded, reported and never converted", () => {
  const peso = build({ currency: "PHP", amount: "5000" });
  expect(financialSummary([...cash, peso])).toMatchObject({ expenses: 1274, excluded: 1 });
  expect(financialSummary([...cash, peso], "PHP")).toMatchObject({ expenses: 5000, payouts: 0, net: -5000, roi: -100 });
  expect(formatMoney(-5000, "PHP", true)).toBe("−₱5,000.00");
  expect(formatMoney(5, "USD", true)).toBe("+$5.00");
});

test("general entries are validated", () => {
  const invalid: Partial<GeneralRecordInput>[] = [
    { amount: "0" }, { amount: "1.005" }, { category: "Unknown" }, { category: "Custom category" }, { currency: "XXX" }, { date: "2026-02-30" },
    { date: "2026-12-20" }, { accountId: "missing" },
  ];
  for (const patch of invalid) expect(attempt(patch), JSON.stringify(patch)).toHaveProperty("error");
  expect(build({ category: "Custom category", customCategory: "Coaching" }).kind).toBe("Coaching");
  expect(build({ type: "refund", recurring: "month", deductibility: "potential" })).not.toHaveProperty("recurring");
});

test("reminders follow the latest payment and are never records", () => {
  const monthly = build({ recurring: "month", date: "2026-11-30" });
  expect(reminders([monthly])).toEqual([{ record: monthly, due: "2026-12-30", overdue: false }]);
  expect(reminders([build({ recurring: "month", date: "2026-10-31" })])[0]).toMatchObject({ due: "2026-11-30", overdue: true });
  expect(reminders([build({ recurring: "year" }), monthly])).toMatchObject([{ due: "2027-12-10" }]);
  // The next payment is already entered as unpaid.
  expect(reminders([monthly, { ...monthly, id: "M-2", date: "2026-12-30", group: "payable", status: "Unpaid" }])).toEqual([]);
});

test("every record has one ledger section, and a repeated entry is recognized", () => {
  const records = [...cash, build(), build({ status: "Unpaid" }), build({ type: "refund" })];
  for (const r of records) {
    const tabs = FINANCE_TABS.all.slice(1).filter(([tab]) => ledgerRecords(records, tab).includes(r));
    expect(tabs.map(([tab]) => tab)).toEqual([tabOf(r.group)]);
    expect((["prop", "live", "general"] as const).filter((scope) => inFinanceScope(r, scope))).toHaveLength(1);
  }
  expect(isSameEntry(build(), { ...build(), id: "other" })).toBe(true);
  expect(isSameEntry(build(), build({ description: "Monthly" }))).toBe(false);
});

test("review statuses split the paid expenses without overlap", () => {
  const records = [...cash, build({ deductibility: "potential" }), build({ deductibility: "non", status: "Unpaid" })];
  const totals = deductibilityTotals(records);
  expect(totals).toEqual({ unreviewed: 1274, potential: 100, partial: 0, non: 0, actual: 1374, deductible: 100, nonDeductible: 0, partialMissing: 0 });
  expect(totals.unreviewed + totals.potential + totals.partial + totals.non).toBe(financialSummary(records).expenses);
  expect(totals.actual).toBe(financialSummary(records).expenses);
});
