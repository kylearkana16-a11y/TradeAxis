import { expect, test } from "vitest";
import { accountData } from "@/lib/finance/account";
import { propCash } from "@/lib/finance/cash";
import { overviewData } from "@/lib/finance/overview";
import { buildFinancialRecord, ledgerRecords, recordTypeOptions, type FinancialRecordInput } from "@/lib/finance/records";
import { fixtureAccounts as accounts } from "@/lib/fixtures/accounts";
import { fixtureCash as cash } from "@/lib/fixtures/cash";
import { fixtureTrades as trades } from "@/lib/fixtures/trades";

const newId = (prefix: string) => `${prefix}-test`;
const input: FinancialRecordInput = { accountId: "acg", type: "expense|Reset fee", amount: "99.50", date: "2026-12-19", reference: "" };
const build = (patch: Partial<FinancialRecordInput> = {}) => buildFinancialRecord({ ...input, ...patch }, accounts, newId);

function added(patch: Partial<FinancialRecordInput>) {
  const result = build(patch);
  if ("error" in result) throw new Error(result.error);
  const all = [...cash, result.record];
  const overview = (type: "prop" | "live") => overviewData({ accounts, trades, cash: all, period: "all", type, accountId: "all" });
  const account = accountData(accounts.find((a) => a.id === (patch.accountId ?? "acg"))!, { trades, cash: all, period: "all" });
  return { ...result, all, prop: overview("prop"), live: overview("live"), account };
}

test("each record type maps to its group, status and ledger section", () => {
  const seen = accounts.filter((a) => ["acg", "personal"].includes(a.id)).flatMap((a) =>
    recordTypeOptions(a).map(({ value }) => {
      const { record, tab, all } = added({ accountId: a.id, type: value });
      expect(ledgerRecords(all, tab)).toContain(record);
      return `${record.group} ${record.status} ${tab}`;
    }),
  );
  expect([...new Set(seen)].sort()).toEqual([
    "expense Paid prop", "liveExpense Paid liveExpense", "overhead Paid overhead", "payout Received prop",
    "pending Pending pending", "refund Received prop", "transfer Settled transfer",
  ]);
});

test("every record appears in exactly one ledger section", () => {
  const tabs = ["prop", "pending", "transfer", "liveExpense", "overhead"] as const;
  const ids = tabs.flatMap((tab) => ledgerRecords(cash, tab)).map((r) => r.id);
  expect(ids.sort()).toEqual(cash.map((r) => r.id).sort());
});

test("a new expense changes Overview and its account once, and never trading P&L", () => {
  const { prop, account } = added({});
  expect(prop.prop).toMatchObject({ expenses: 1344.5, net: 1004.5 });
  expect(account.prop).toMatchObject({ expenses: 248.5, net: 2001.5 });
  expect(prop.stats).toEqual(overviewData({ accounts, trades, cash, period: "all", type: "prop", accountId: "all" }).stats);
});

test("pending payouts and operating costs leave received cash and ROI unchanged", () => {
  const before = propCash(cash);
  expect(added({ type: "pending|Payout" }).prop.prop).toEqual({ ...before, pending: 849.5 });
  expect(added({ type: "overhead|Operating cost" }).prop.prop).toEqual(before);
});

test("live transfers and expenses stay out of prop cash", () => {
  const { live, prop } = added({ accountId: "personal", type: "transfer|Withdrawal" });
  expect(live.live).toEqual({ deposits: 500, withdrawals: 99.5, expenses: 0, net: 400.5 });
  expect(prop.prop).toEqual(propCash(cash));
  expect(added({ accountId: "personal", type: "liveExpense|Account setup fee" }).live.live).toMatchObject({ expenses: 99.5, net: 500 });
});

test("invalid entries are rejected", () => {
  const invalid: Partial<FinancialRecordInput>[] = [
    { amount: "0" }, { amount: "-5" }, { amount: "1.005" }, { amount: "" }, { date: "2026-02-30" },
    { accountId: "missing" }, { type: "transfer|Deposit" }, { accountId: "personal", type: "payout|Payout" },
  ];
  for (const patch of invalid) expect(build(patch), JSON.stringify(patch)).toHaveProperty("error");
});
