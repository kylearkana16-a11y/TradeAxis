import { describe, expect, test } from "vitest";
import { parseInitialRecords } from "@/lib/accounts/initial-records";
import { buildManualAccount } from "@/lib/accounts/manual-account";
import type { Account, CashRecord } from "@/lib/domain/types";
import { buildGeneralRecord, DEMO_LINK } from "@/lib/finance/general";
import { buildFinancialRecord, DEMO_CASH, recordPhrase, recordTypeOptions } from "@/lib/finance/records";
import { financeScopeOf } from "@/lib/report-builder";
import { cashInScope } from "@/lib/finance/scope";
import { applySettlements, buildReceipt } from "@/lib/finance/settlement";
import { financialSummary } from "@/lib/finance/summary";

const account = (id: string, patch: Partial<Account> = {}): Account => ({
  id, name: "Firm", label: id, type: "Prop Evaluation", status: "Active", size: 50000, equity: null, balance: null, code: "F", login: "1",
  broker: "Firm", server: "S", platform: "MT5", observedAt: null, environment: "real", stage: null, ...patch,
});
const real = account("real");
const breached = account("breached", { status: "Breached", archivedAt: "2026-12-10" });
const live = account("live", { type: "Personal Live", size: null });
const demo = account("demo", { environment: "demo", stage: "Free Trial" });
const accounts = [real, breached, live, demo];
const rec = (id: string, patch: Partial<CashRecord>): CashRecord => ({
  id, date: "2026-12-05", account: "real", kind: "Evaluation fee", group: "expense", amount: 100, status: "Paid", source: "Manual", ...patch,
});

describe("initial account fee and deposit", () => {
  const prop = { type: "Prop Evaluation" as const, environment: "real" as const, openedOn: "2026-12-20" };
  const liveAccount = { ...prop, type: "Personal Live" as const };

  test("a prop fee and a live fee plus deposit become exact ledger entries", () => {
    expect(parseInitialRecords({ feeType: "Evaluation fee", fee: "149.5", deposit: "" }, prop)).toEqual({
      value: [{ group: "expense", kind: "Evaluation fee", amount: "149.50", status: "Paid" }],
    });
    expect(parseInitialRecords({ feeType: "Account setup fee", fee: "10", deposit: "5000.00" }, liveAccount)).toEqual({
      value: [
        { group: "liveExpense", kind: "Account setup fee", amount: "10.00", status: "Paid" },
        { group: "transfer", kind: "Deposit", amount: "5000.00", status: "Settled" },
      ],
    });
  });

  test("empty or zero amounts create nothing; the size and opening balance never become a deposit", () => {
    expect(parseInitialRecords({ feeType: "", fee: "", deposit: "" }, prop)).toEqual({ value: [] });
    expect(parseInitialRecords({ feeType: "Evaluation fee", fee: "0.00", deposit: "0" }, liveAccount)).toEqual({ value: [] });
    expect(parseInitialRecords(undefined, prop)).toEqual({ value: [] });
  });

  test("invalid amounts, categories, prop deposits, demo money and a missing date are refused", () => {
    const refused = [
      [{ feeType: "Evaluation fee", fee: "1.005" }, prop],
      [{ feeType: "Evaluation fee", fee: "-5" }, prop],
      [{ feeType: "Evaluation fee", fee: "Infinity" }, prop],
      [{ feeType: "Evaluation fee", fee: "1e3" }, prop],
      [{ feeType: "Made-up fee", fee: "5" }, prop],
      [{ feeType: "Account setup fee", fee: "5" }, prop],
      [{ deposit: "100" }, prop],
      [{ feeType: "Evaluation fee", fee: "5" }, { ...prop, environment: "demo" as const }],
      [{ deposit: "100" }, { ...liveAccount, environment: "demo" as const }],
      [{ feeType: "Evaluation fee", fee: "5" }, { ...prop, openedOn: null }],
    ] as const;
    for (const [raw, target] of refused) expect("error" in parseInitialRecords(raw, target), JSON.stringify(raw)).toBe(true);
  });

  test("the account form refuses a fee or deposit for a demo account", () => {
    let n = 0;
    const input = {
      type: "prop" as const, provider: "ACG", name: "Trial", login: "9", server: "S", date: "2026-12-20", stage: "Free Trial" as const,
      environment: "demo", size: "50000", deposit: "", feeType: "Evaluation fee", fee: "49",
    };
    expect(buildManualAccount(input, [], () => `id-${n++}`)).toHaveProperty("error");
    expect(buildManualAccount({ ...input, fee: "" }, [], () => `id-${n++}`)).toMatchObject({ records: [] });
  });
});

describe("validation shared by the forms and the server", () => {
  test("a demo account takes no account-specific record", () => {
    for (const type of ["expense|Evaluation fee", "payout|Payout", "pending|Payout", "refund|Refund"]) {
      expect(buildFinancialRecord({ accountId: "demo", type, amount: "10", date: "2026-12-05", reference: "" }, accounts, "x")).toEqual({ error: DEMO_CASH });
    }
    expect(buildFinancialRecord({ accountId: "real", type: "expense|Evaluation fee", amount: "10", date: "2026-12-05", reference: "" }, accounts, "x")).toHaveProperty("record");
  });

  test("a new general expense cannot link a demo account; a historical link is kept when the record is corrected", () => {
    const input = {
      type: "expense", category: "VPS and hosting", customCategory: "", description: "Testing VPS", amount: "20", currency: "USD", status: "Paid",
      date: "2026-12-05", accountId: "demo", recurring: "", deductibility: "", reference: "",
    };
    expect(buildGeneralRecord(input, accounts, "g")).toEqual({ error: DEMO_LINK });
    expect(buildGeneralRecord(input, accounts, "g", undefined, undefined, "real")).toEqual({ error: DEMO_LINK });
    expect(buildGeneralRecord(input, accounts, "g", undefined, undefined, "demo")).toMatchObject({ record: { group: "overhead", account: "demo", amount: 20 } });
    // The same cost without an account, or linked to a real account, is an actual expense.
    expect(buildGeneralRecord({ ...input, accountId: "" }, accounts, "g")).toMatchObject({ record: { account: "", amount: 20 } });
    expect(buildGeneralRecord({ ...input, accountId: "live" }, accounts, "g")).toMatchObject({ record: { account: "live" } });
    expect(buildGeneralRecord({ ...input, accountId: "other-workspace" }, [], "g")).toHaveProperty("error");
  });

  test("the account type decides the transaction types; a manual, not connected real account is eligible", () => {
    const labels = (a: Account) => recordTypeOptions(a).map((o) => o.label);
    expect(labels(real)).toEqual(expect.arrayContaining(["Evaluation fee", "Reset fee", "Other prop expense", "Payout pending (not received)", "Payout received", "Refund received"]));
    expect(labels(real).some((l) => /deposit|withdrawal/i.test(l))).toBe(false);
    expect(labels(live)).toEqual(expect.arrayContaining(["Personal broker deposit", "Personal broker withdrawal", "Broker platform fee"]));
    expect(labels(live).some((l) => /payout|evaluation/i.test(l))).toBe(false);
    // Incompatible types are refused: a deposit on a prop account, a payout on a live account.
    expect(buildFinancialRecord({ accountId: "real", type: "transfer|Deposit", amount: "10", date: "2026-12-05", reference: "" }, accounts, "x")).toHaveProperty("error");
    expect(buildFinancialRecord({ accountId: "live", type: "payout|Payout", amount: "10", date: "2026-12-05", reference: "" }, accounts, "x")).toHaveProperty("error");
    const manual = account("manual", { connection: { method: "manual", status: "never", lastSuccessAt: null } });
    expect(buildFinancialRecord({ accountId: "manual", type: "expense|Reset fee", amount: "10", date: "2026-12-05", reference: "" }, [manual], "x")).toHaveProperty("record");
  });

  test("deductibility is kept on expenses only and never changes an amount or a total", () => {
    const base = { accountId: "live", amount: "250.10", date: "2026-12-05", reference: "", deductibility: "partial" };
    const deposit = buildFinancialRecord({ ...base, type: "transfer|Deposit" }, accounts, "d");
    expect(deposit).toHaveProperty("record");
    expect(deposit).not.toHaveProperty("record.deductibility");
    expect(buildFinancialRecord({ ...base, accountId: "real", type: "payout|Payout" }, accounts, "p")).not.toHaveProperty("record.deductibility");
    expect(buildFinancialRecord({ ...base, type: "liveExpense|Broker platform fee" }, accounts, "f")).toHaveProperty("error");
    const fee = buildFinancialRecord({ ...base, type: "liveExpense|Broker platform fee", deductibleValue: "100.05", deductibleUnit: "amount" }, accounts, "f");
    expect(fee).toMatchObject({ record: { amount: 250.1, deductibility: "partial", deductibleAmount: 100.05 } });
    expect(buildFinancialRecord({ ...base, type: "liveExpense|Broker platform fee", deductibleValue: "250.10" }, accounts, "f")).toHaveProperty("error");
    const ledger = [rec("a", { amount: 149.99 }), rec("b", { group: "payout", kind: "Payout", status: "Received", amount: 300 })];
    const totals = ["unreviewed", "potential", "partial", "non", undefined].map((d) =>
      financialSummary(cashInScope([...ledger, rec("c", { account: "", group: "overhead", kind: "TradingView", amount: 14.95, deductibility: d as CashRecord["deductibility"] })], accounts, "all")),
    );
    for (const t of totals) expect(t).toEqual(totals[0]);
  });

  test("a financial report or filter left on a demo account reads as all accounts", () => {
    expect(financeScopeOf(accounts, "demo")).toBe("all");
    expect(financeScopeOf(accounts, "real")).toBe("real");
    expect(financeScopeOf(accounts, "prop")).toBe("prop");
  });

  test("the server's today bounds paid general expenses and settlements", () => {
    const input = {
      type: "expense", category: "TradingView", customCategory: "", description: "", amount: "15", currency: "USD", status: "Paid",
      date: "2026-12-23", accountId: "", recurring: "", deductibility: "", reference: "",
    };
    expect(buildGeneralRecord(input, accounts, "g", undefined, "2026-12-22")).toHaveProperty("error");
    expect(buildGeneralRecord(input, accounts, "g", undefined, "2026-12-23")).toHaveProperty("record");
    const pending = [rec("p", { group: "pending", kind: "Payout", status: "Pending" })];
    const receipt = { id: "r", amount: String(pending[0].amount), receivedDate: "2026-12-23", recordId: "", reference: "", notes: "" };
    expect(buildReceipt("p", receipt, pending, {}, "2026-12-22")).toHaveProperty("error");
    expect(buildReceipt("p", receipt, pending, {}, "2026-12-23", "T")).toEqual({ receipt: { id: "r", receivedDate: "2026-12-23", amount: pending[0].amount, createdAt: "T" } });
  });

  test("the delete phrase names the type and the exact amount", () => {
    expect(recordPhrase({ kind: "Reset fee", amount: 99 })).toBe("DELETE Reset fee 99.00");
  });
});

describe("financial calculations on saved records", () => {
  const ledger: CashRecord[] = [
    rec("fee", { amount: 149.99 }),
    rec("failed", { account: "breached", amount: 99.01 }),
    rec("payout", { group: "payout", kind: "Payout", amount: 500, status: "Received", date: "2026-12-10" }),
    rec("refund", { group: "refund", kind: "Refund", amount: 149.99, status: "Received" }),
    rec("pending", { group: "pending", kind: "Payout", amount: 300, status: "Pending", date: "2026-12-11" }),
    rec("deposit", { account: "live", group: "transfer", kind: "Deposit", amount: 5000, status: "Settled" }),
    rec("software", { account: "", group: "overhead", kind: "TradingView", amount: 14.95, currency: "USD" }),
    rec("vps-demo", { account: "demo", group: "overhead", kind: "VPS and hosting", amount: 20, currency: "USD" }),
    rec("php", { account: "", group: "overhead", kind: "Internet expenses", amount: 1500, currency: "PHP" }),
    rec("unpaid", { account: "", group: "payable", kind: "FX Replay", amount: 30, status: "Unpaid", currency: "USD" }),
  ];

  test("All Finances counts each general expense once, the demo-linked one included", () => {
    const all = cashInScope(ledger, accounts, "all");
    expect(all.filter((r) => r.id === "vps-demo")).toHaveLength(1);
    expect(all.map((r) => r.id)).toEqual(ledger.map((r) => r.id));
    expect(cashInScope(ledger, accounts, "prop").some((r) => r.id === "vps-demo" || r.id === "software")).toBe(false);
    expect(cashInScope(ledger, accounts, "real").map((r) => r.id)).toEqual(["fee", "payout", "refund", "pending"]);
    expect(cashInScope(ledger, accounts, "demo").map((r) => r.id)).toEqual(["vps-demo"]);
  });

  test("an account-specific demo record never reaches a real total", () => {
    const virtual = rec("virtual", { account: "demo", group: "payout", kind: "Payout", amount: 9999, status: "Received" });
    expect(cashInScope([...ledger, virtual], accounts, "all").some((r) => r.id === "virtual")).toBe(false);
  });

  test("prop, refund, transfer, pending and general rules", () => {
    const s = financialSummary(cashInScope(ledger, accounts, "all"));
    expect(s.prop).toMatchObject({ expenses: 249, payouts: 500, refunds: 149.99, pending: 300 });
    // Failed challenge fees stay; the refund recovers cost once and is not income.
    expect(s.prop.net).toBe(400.99);
    expect(s.prop.roi).toBeCloseTo((400.99 / 249) * 100, 10);
    expect(s.general).toBe(34.95);
    expect(s.expenses).toBe(283.95);
    expect(s.net).toBe(366.04);
    expect(s.margin).toBeCloseTo((366.04 / 500) * 100, 10);
    // Deposits are capital, never income or expense; unpaid and other currencies stay apart.
    expect(s.live).toMatchObject({ deposits: 5000, net: 5000 });
    expect(s.unpaid).toBe(30);
    expect(s.excluded).toBe(1);
    expect(financialSummary(ledger, "PHP").general).toBe(1500);
  });

  test("without received payouts the margin is N/A; without paid expenses ROI is N/A", () => {
    const s = financialSummary([rec("only", { group: "pending", kind: "Payout", status: "Pending" })]);
    expect(s.margin).toBeNull();
    expect(s.roi).toBeNull();
  });

  test("a settled pending payout counts once, in either settlement form", () => {
    const pending = rec("p", { group: "pending", kind: "Payout", amount: 300, status: "Pending", date: "2026-12-11" });
    const receipt = rec("r", { group: "payout", kind: "Payout", amount: 300, status: "Received", date: "2026-12-15" });
    const marked = applySettlements([pending], { p: [{ receivedDate: "2026-12-14" }] });
    expect(financialSummary(marked)).toMatchObject({ payouts: 300, pending: 0 });
    expect(marked[0]).toMatchObject({ date: "2026-12-14", pendingSince: "2026-12-11" });
    const linked = applySettlements([pending, receipt], { p: [{ receivedDate: "2026-12-15", recordId: "r" }] });
    expect(financialSummary(linked)).toMatchObject({ payouts: 300, pending: 0 });
  });

  test("cent totals are exact in any order", () => {
    const cents = [0.1, 0.2, 0.3, 19.99, 0.01, 1234.56, 0.07];
    const records = cents.map((amount, i) => rec(`c${i}`, { amount }));
    const total = financialSummary(records).prop.expenses;
    expect(total).toBe(1255.23);
    expect(financialSummary([...records].reverse()).prop.expenses).toBe(total);
  });
});
