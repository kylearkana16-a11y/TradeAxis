import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields, toAccount, type AccountValues } from "@/lib/accounts/account-input";
import type { CashRecord } from "@/lib/domain/types";
import type { GeneralRecordInput } from "@/lib/finance/general";
import { cashInScope } from "@/lib/finance/scope";
import { applySettlements } from "@/lib/finance/settlement";
import { financialSummary } from "@/lib/finance/summary";

type Accounts = typeof import("@/server/dal/accounts");
type Ledger = typeof import("@/server/dal/ledger");
type LedgerDraft = import("@/server/dal/ledger").LedgerDraft;
const admin = new Client(inject("adminUrl"));
let accounts: Accounts;
let ledger: Ledger;
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
const TODAY = "2026-12-23";

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  // The restricted role of the running app, never the administrator.
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  accounts = await import("@/server/dal/accounts");
  ledger = await import("@/server/dal/ledger");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  await admin.connect();
});
afterAll(() => admin.end());

type Viewer = { sub: string };
async function newUser() {
  const viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  return { viewer, workspace: workspace.id };
}
const values = (raw: Record<string, string> = {}): AccountValues => {
  const parsed = parseAccountFields(
    {
      type: "Prop Evaluation", provider: "Alpha Capital", label: "Alpha 50K", login: String(Math.floor(Math.random() * 1e9)), server: "Alpha-Live",
      status: "Created", size: "50000", openedOn: "2026-12-01", openingBalance: "", ...raw,
    },
    TODAY,
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.value;
};
const addAccount = async (viewer: Viewer, raw: Record<string, string> = {}) => {
  const v = values(raw);
  return (await accounts.createAccount(viewer, v, firmKey(v.providerName))).account.id;
};
const general = (patch: Partial<GeneralRecordInput> = {}): LedgerDraft => ({
  scope: "general",
  fields: {
    type: "expense", category: "TradingView", customCategory: "", description: "Pro plan", amount: "14.95", currency: "USD", status: "Paid",
    date: "2026-12-05", accountId: "", recurring: "month", deductibility: "potential", reference: "INV-1", ...patch,
  },
});
const forAccount = (accountId: string, type: string, amount: string, date = "2026-12-05", reference = ""): LedgerDraft => ({
  scope: "account",
  fields: { accountId, type, amount, date, reference, deductibility: "" },
});
const create = async (viewer: Viewer, draft: LedgerDraft, id = randomUUID()) => (await ledger.createLedgerEntry(viewer, id, draft, TODAY)).record;
const rows = async (workspace: string) =>
  (await admin.query("SELECT id, amount::text, currency, \"group\", source FROM app.ledger_entries WHERE workspace_id = $1 ORDER BY created_at", [workspace])).rows;
const auditOf = async (workspace: string) =>
  (await admin.query("SELECT action, changes FROM app.audit_events WHERE workspace_id = $1 AND entity_type <> 'account' AND entity_type <> 'prop_firm' ORDER BY created_at", [workspace])).rows;
/** The workspace's saved cash, through the same mapping and engine as the pages. */
const engine = async (viewer: Viewer) => {
  const { cash, settlements } = await ledger.listLedger(viewer);
  const list = (await accounts.listAccountData(viewer)).accounts.map(toAccount);
  return financialSummary(cashInScope(applySettlements(cash, settlements), list, "all"));
};

describe("ledger persistence", () => {
  test("every supported record type is saved exactly and read back in a new transaction", async () => {
    const { viewer, workspace } = await newUser();
    const prop = await addAccount(viewer);
    const live = await addAccount(viewer, { type: "Personal Live", provider: "IC Markets", size: "", openingBalance: "0" });
    const types: [string, string][] = [
      ["expense|Evaluation fee", "149.99"], ["expense|Reset fee", "99.00"], ["expense|Activation fee", "50"], ["expense|Subscription fee", "20"],
      ["expense|Other prop fee", "35"], ["payout|Payout", "500"], ["pending|Payout", "300"], ["refund|Refund", "149.99"],
    ];
    for (const [type, amount] of types) await create(viewer, forAccount(prop, type, amount));
    for (const [type, amount] of [["transfer|Deposit", "5000"], ["transfer|Withdrawal", "250.5"], ["liveExpense|Broker platform fee", "12"]]) {
      await create(viewer, forAccount(live, type, amount));
    }
    await create(viewer, general());
    await create(viewer, general({ type: "refund", category: "FX Replay", amount: "5" }));
    await create(viewer, general({ status: "Unpaid", category: "VPS and hosting", date: "2027-01-05", amount: "30" }));
    await create(viewer, general({ category: "Custom category", customCategory: "EA licence", currency: "PHP", amount: "1500" }));
    const { cash } = await ledger.listLedger(viewer);
    expect(cash).toHaveLength(15);
    expect(new Set(cash.map((r) => r.group))).toEqual(new Set(["expense", "payout", "pending", "refund", "transfer", "liveExpense", "overhead", "overheadRefund", "payable"]));
    expect(cash.find((r) => r.kind === "TradingView")).toMatchObject({
      account: "", amount: 14.95, currency: "USD", description: "Pro plan", recurring: "month", deductibility: "potential", reference: "INV-1", status: "Paid", source: "Manual",
    });
    expect(cash.find((r) => r.kind === "EA licence")).toMatchObject({ currency: "PHP", amount: 1500, group: "overhead" });
    const stored = await rows(workspace);
    expect(stored.map((r) => r.amount)).toContain("149.99");
    expect(stored.map((r) => r.amount)).toContain("250.50");
    expect(stored.every((r) => r.source === "manual")).toBe(true);
    const audit = await auditOf(workspace);
    expect(audit.filter((a) => a.action === "ledger_entry.created")).toHaveLength(15);
    expect(JSON.stringify(audit)).not.toMatch(/149\.99|5000|INV-1|Pro plan/);
  });

  test("the same submission twice saves one record and one audit line", async () => {
    const { viewer, workspace } = await newUser();
    const id = randomUUID();
    const first = await ledger.createLedgerEntry(viewer, id, general(), TODAY);
    const again = await ledger.createLedgerEntry(viewer, id, general(), TODAY);
    expect(first.repeated).toBe(false);
    expect(again).toEqual({ record: first.record, repeated: true });
    expect(await rows(workspace)).toHaveLength(1);
    expect(await auditOf(workspace)).toHaveLength(1);
  });

  test("invalid input is refused and saves nothing", async () => {
    const { viewer, workspace } = await newUser();
    const prop = await addAccount(viewer);
    const refused: LedgerDraft[] = [
      general({ currency: "XYZ" }),
      general({ date: "2026-02-30" }),
      general({ amount: "1e3" }),
      general({ amount: "NaN" }),
      general({ amount: "Infinity" }),
      general({ amount: "0" }),
      general({ amount: "-5" }),
      general({ amount: "1.005" }),
      general({ date: "2026-12-24" }),
      general({ category: "Made up" }),
      general({ accountId: randomUUID() }),
      forAccount(prop, "transfer|Deposit", "10"),
      forAccount(prop, "expense|Evaluation fee", "10", "2026-12-24"),
      forAccount(randomUUID(), "expense|Evaluation fee", "10"),
    ];
    for (const draft of refused) {
      await expect(ledger.createLedgerEntry(viewer, randomUUID(), draft, TODAY), JSON.stringify(draft.fields)).rejects.toMatchObject({ code: "invalid" });
    }
    expect(await rows(workspace)).toHaveLength(0);
  });

  test("a correction keeps the id, changes the row and audits the field names", async () => {
    const { viewer, workspace } = await newUser();
    const prop = await addAccount(viewer);
    const fee = await create(viewer, forAccount(prop, "expense|Evaluation fee", "149"));
    const { record } = await ledger.updateLedgerEntry(viewer, fee.id, forAccount(prop, "expense|Reset fee", "99.5", "2026-12-06", "corrected"), TODAY);
    expect(record).toMatchObject({ id: fee.id, kind: "Reset fee", amount: 99.5, date: "2026-12-06", reference: "corrected" });
    expect((await rows(workspace)).map((r) => r.amount)).toEqual(["99.50"]);
    const updated = (await auditOf(workspace)).find((a) => a.action === "ledger_entry.updated");
    expect(updated.changes.fields.sort()).toEqual(["amount", "date", "kind", "reference"]);
    await expect(ledger.updateLedgerEntry(viewer, fee.id, general(), TODAY)).rejects.toMatchObject({ code: "invalid" });
  });

  test("deletion needs the exact text, and removes only that record", async () => {
    const { viewer, workspace } = await newUser();
    const keep = await create(viewer, general());
    const gone = await create(viewer, general({ category: "FX Replay", amount: "20" }));
    await expect(ledger.deleteLedgerEntry(viewer, gone.id, "DELETE FX Replay 20")).rejects.toMatchObject({ code: "changed" });
    expect(await rows(workspace)).toHaveLength(2);
    await ledger.deleteLedgerEntry(viewer, gone.id, "DELETE FX Replay 20.00");
    expect((await rows(workspace)).map((r) => r.id)).toEqual([keep.id]);
    expect((await auditOf(workspace)).map((a) => a.action)).toContain("ledger_entry.deleted");
    await expect(ledger.deleteLedgerEntry(viewer, gone.id, "DELETE FX Replay 20.00")).rejects.toMatchObject({ code: "missing" });
  });
});

describe("account creation with its initial fee or deposit", () => {
  test("account and fee, or account and deposit, are saved together", async () => {
    const { viewer, workspace } = await newUser();
    const v = values();
    const fee = [{ group: "expense", kind: "Evaluation fee", amount: "149.00", status: "Paid" }] as const;
    const made = await accounts.createAccount(viewer, v, firmKey(v.providerName), fee);
    expect(made.cash).toEqual([expect.objectContaining({ account: made.account.id, group: "expense", amount: 149, date: "2026-12-01" })]);
    const lv = values({ type: "Personal Live", provider: "IC Markets", size: "", openingBalance: "1000" });
    const deposit = [{ group: "transfer", kind: "Deposit", amount: "5000.00", status: "Settled" }] as const;
    const liveMade = await accounts.createAccount(viewer, lv, firmKey(lv.providerName), deposit);
    expect(liveMade.cash).toEqual([expect.objectContaining({ group: "transfer", kind: "Deposit", amount: 5000 })]);
    // The opening balance is a baseline, never a second deposit.
    expect(await rows(workspace)).toHaveLength(2);
  });

  test("a failed ledger write saves no account, firm or connection", async () => {
    const { viewer, workspace } = await newUser();
    const v = values({ provider: "Rollback Firm" });
    const broken = [{ group: "expense", kind: "Evaluation fee", amount: "0.00", status: "Paid" }] as const;
    await expect(accounts.createAccount(viewer, v, firmKey(v.providerName), broken)).rejects.toBeTruthy();
    for (const table of ["accounts", "prop_firms", "account_connections", "ledger_entries", "audit_events"]) {
      const { rows: [{ n }] } = await admin.query(`SELECT count(*)::int AS n FROM app.${table} WHERE workspace_id = $1`, [workspace]);
      expect(n, table).toBe(0);
    }
  });

  test("a repeated account submission records no second fee, and edits record none", async () => {
    const { viewer, workspace } = await newUser();
    const v = values();
    const fee = [{ group: "expense", kind: "Evaluation fee", amount: "99.00", status: "Paid" }] as const;
    const { account } = await accounts.createAccount(viewer, v, firmKey(v.providerName), fee);
    await expect(accounts.createAccount(viewer, v, firmKey(v.providerName), fee)).rejects.toMatchObject({ code: "duplicate" });
    await accounts.updateAccount(viewer, account.id, values({ login: v.login, label: "Renamed", status: "Active" }), firmKey(v.providerName));
    expect(await rows(workspace)).toHaveLength(1);
  });
});

describe("payout settlement", () => {
  async function withPending(amount = "2500", date = "2026-11-20") {
    const user = await newUser();
    const prop = await addAccount(user.viewer);
    const pending = await create(user.viewer, forAccount(prop, "pending|Payout", amount, date));
    return { ...user, prop, pending };
  }
  const pay = (viewer: Viewer, pendingId: string, amount: string, receivedDate: string, fields: Partial<{ id: string; recordId: string; reference: string; notes: string }> = {}) =>
    ledger.recordPayoutReceipt(viewer, pendingId, { id: randomUUID(), amount, receivedDate, recordId: "", reference: "", notes: "", ...fields }, TODAY);
  const receiptRows = async (workspace: string) =>
    (await admin.query("SELECT id, amount::text, reversal_kind FROM app.payout_settlements WHERE workspace_id = $1 ORDER BY created_at", [workspace])).rows;
  const progress = async (viewer: Viewer, pendingId: string) => {
    const { cash, settlements } = await ledger.listLedger(viewer);
    const { payoutProgress } = await import("@/lib/finance/settlement");
    const { received, outstanding, status } = payoutProgress(cash.find((r) => r.id === pendingId)!, settlements[pendingId], cash);
    return { received, outstanding, status };
  };

  test("A: $2,500 received as $1,500 then $1,000 is partially, then fully received; pending is never cash", async () => {
    const { viewer, workspace, pending } = await withPending();
    expect(await engine(viewer)).toMatchObject({ payouts: 0, pending: 2500 });
    await pay(viewer, pending.id, "1500", "2026-11-25", { reference: "WIRE-1" });
    expect(await progress(viewer, pending.id)).toEqual({ received: 1500, outstanding: 1000, status: "Partially Received" });
    expect(await engine(viewer)).toMatchObject({ payouts: 1500, pending: 1000 });
    await pay(viewer, pending.id, "1000.00", "2026-12-02");
    expect(await progress(viewer, pending.id)).toEqual({ received: 2500, outstanding: 0, status: "Fully Received" });
    expect(await engine(viewer)).toMatchObject({ payouts: 2500, pending: 0 });
    expect((await receiptRows(workspace)).map((r) => r.amount)).toEqual(["1500.00", "1000.00"]);
    // The request row keeps its original values.
    expect((await ledger.listLedger(viewer)).cash[0]).toMatchObject({ group: "pending", amount: 2500, date: "2026-11-20" });
    expect((await auditOf(workspace)).filter((r) => r.action === "payout_receipt.created")).toHaveLength(2);
  });

  test("B: the same submission sent again saves nothing; a different one under its id is refused", async () => {
    const { viewer, workspace, pending } = await withPending();
    const id = randomUUID();
    expect(await pay(viewer, pending.id, "1500", "2026-11-25", { id })).toMatchObject({ repeated: false });
    expect(await pay(viewer, pending.id, "1500", "2026-11-25", { id })).toMatchObject({ repeated: true });
    const other = await create(viewer, forAccount((await ledger.listLedger(viewer)).cash[0].account, "pending|Payout", "100", "2026-11-20"));
    await expect(pay(viewer, other.id, "100", "2026-11-25", { id })).rejects.toMatchObject({ code: "changed" });
    expect(await receiptRows(workspace)).toHaveLength(1);
    expect(await progress(viewer, pending.id)).toMatchObject({ received: 1500, status: "Partially Received" });
  });

  test("C: a receipt above the outstanding balance, zero, negative or out of dates is refused with no write", async () => {
    const { viewer, workspace, pending } = await withPending();
    await pay(viewer, pending.id, "1500", "2026-11-25");
    for (const [amount, date] of [["1200", "2026-11-26"], ["0", "2026-11-26"], ["-5", "2026-11-26"], ["1.234", "2026-11-26"], ["10", "2026-11-19"], ["10", "2026-12-24"]]) {
      await expect(pay(viewer, pending.id, amount, date), `${amount} ${date}`).rejects.toMatchObject({ code: "invalid" });
    }
    expect(await receiptRows(workspace)).toHaveLength(1);
    expect(await progress(viewer, pending.id)).toEqual({ received: 1500, outstanding: 1000, status: "Partially Received" });
    // The database guard refuses an over-settlement written past the app, as the app role.
    const app = new Client(inject("appUrl"));
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: viewer.sub })]);
      await expect(app.query("INSERT INTO app.payout_settlements (workspace_id, pending_entry_id, received_date, amount) VALUES ($1, $2, '2026-11-26', 1000.01)", [workspace, pending.id]))
        .rejects.toMatchObject({ code: "23514" });
    } finally {
      await app.query("ROLLBACK");
      await app.end();
    }
  });

  test("D: a recording error leaves $1,500 received and $1,000 outstanding, and keeps the receipt and its audit", async () => {
    const { viewer, workspace, pending } = await withPending();
    await pay(viewer, pending.id, "1500", "2026-11-25");
    const wrong = randomUUID();
    await pay(viewer, pending.id, "1000", "2026-12-02", { id: wrong });
    await expect(ledger.reversePayoutReceipt(viewer, wrong, { kind: "error", reason: " ", date: "" }, TODAY)).rejects.toMatchObject({ code: "invalid" });
    const done = await ledger.reversePayoutReceipt(viewer, wrong, { kind: "error", reason: "Entered twice", date: "" }, TODAY);
    expect(done).toMatchObject({ repeated: false });
    expect(done.settlements[pending.id][1]).toMatchObject({ id: wrong, amount: 1000, reversal: { kind: "error", reason: "Entered twice" } });
    expect(await progress(viewer, pending.id)).toEqual({ received: 1500, outstanding: 1000, status: "Partially Received" });
    expect(await engine(viewer)).toMatchObject({ payouts: 1500, pending: 1000 });
    expect(await ledger.reversePayoutReceipt(viewer, wrong, { kind: "error", reason: "Entered twice", date: "" }, TODAY)).toMatchObject({ repeated: true });
    await expect(ledger.reversePayoutReceipt(viewer, wrong, { kind: "returned", reason: "x", date: "2026-12-03" }, TODAY)).rejects.toMatchObject({ code: "changed" });
    expect((await receiptRows(workspace)).map((r) => r.reversal_kind)).toEqual([null, "error"]);
    expect((await auditOf(workspace)).filter((r) => r.action === "payout_receipt.reversed")).toEqual([
      { action: "payout_receipt.reversed", changes: { pendingEntryId: pending.id, kind: "error", fields: ["reversalKind", "reversalReason", "reversedAt"] } },
    ]);
  });

  test("E: returned money stays received in its month, and the reversal counts in its own later month", async () => {
    const { viewer, pending } = await withPending();
    const id = randomUUID();
    await pay(viewer, pending.id, "2500", "2026-11-25", { id });
    await expect(ledger.reversePayoutReceipt(viewer, id, { kind: "returned", reason: "Chargeback", date: "2026-11-24" }, TODAY)).rejects.toMatchObject({ code: "invalid" });
    await ledger.reversePayoutReceipt(viewer, id, { kind: "returned", reason: "Chargeback", date: "2026-12-05" }, TODAY);
    const { cash, settlements } = await ledger.listLedger(viewer);
    const shown = applySettlements(cash, settlements);
    const month = (m: string) => financialSummary(shown.filter((r) => r.date.startsWith(m))).payouts;
    expect([month("2026-11"), month("2026-12")]).toEqual([2500, -2500]);
    expect(await engine(viewer)).toMatchObject({ payouts: 0, pending: 2500 });
    expect(await progress(viewer, pending.id)).toEqual({ received: 0, outstanding: 2500, status: "Pending" });
    await expect(ledger.reversePayoutReceipt(viewer, id, { kind: "returned", reason: "Chargeback", date: "2026-12-06" }, TODAY)).rejects.toMatchObject({ code: "changed" });
  });

  test("F: concurrent receipts above the outstanding balance save one, never an over-settlement", async () => {
    const { viewer, workspace, pending } = await withPending();
    const results = await Promise.allSettled([1, 2, 3].map(() => pay(viewer, pending.id, "1500", "2026-11-25")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await receiptRows(workspace)).toHaveLength(1);
    expect(await progress(viewer, pending.id)).toMatchObject({ received: 1500, outstanding: 1000 });
  });

  test("an already recorded payout is linked once, only by choice; history is never deleted or rewritten", async () => {
    const { viewer, workspace, prop, pending } = await withPending("300", "2026-12-10");
    const other = await create(viewer, forAccount(prop, "pending|Payout", "300", "2026-12-10"));
    const tooBig = await create(viewer, forAccount(prop, "payout|Payout", "300.01", "2026-12-12"));
    const tooEarly = await create(viewer, forAccount(prop, "payout|Payout", "300", "2026-12-09"));
    const receipt = await create(viewer, forAccount(prop, "payout|Payout", "200", "2026-12-12"));
    for (const recordId of [tooBig.id, tooEarly.id]) await expect(pay(viewer, pending.id, "", "", { recordId })).rejects.toMatchObject({ code: "invalid" });
    const linked = await pay(viewer, pending.id, "", "", { recordId: receipt.id });
    expect(linked.settlements[pending.id]).toEqual([expect.objectContaining({ receivedDate: "2026-12-12", amount: 200, recordId: receipt.id })]);
    await expect(pay(viewer, other.id, "", "", { recordId: receipt.id })).rejects.toMatchObject({ code: "invalid" });
    // 200 counted once (the linked record), plus the two independent received payouts; 100 + 300 still pending.
    expect(await engine(viewer)).toMatchObject({ payouts: 800.01, pending: 400 });

    await expect(ledger.updateLedgerEntry(viewer, receipt.id, forAccount(prop, "payout|Payout", "250", "2026-12-12"), TODAY)).rejects.toMatchObject({ code: "invalid" });
    const moved = await ledger.updateLedgerEntry(viewer, receipt.id, forAccount(prop, "payout|Payout", "200", "2026-12-13", "Wire 7"), TODAY);
    expect(moved.settlements[pending.id][0]).toMatchObject({ receivedDate: "2026-12-13" });
    await expect(ledger.updateLedgerEntry(viewer, pending.id, forAccount(prop, "pending|Payout", "350", "2026-12-10"), TODAY)).rejects.toMatchObject({ code: "invalid" });
    expect((await ledger.updateLedgerEntry(viewer, pending.id, forAccount(prop, "pending|Payout", "300", "2026-12-10", "Request 9"), TODAY)).record).toMatchObject({ reference: "Request 9" });
    await expect(ledger.deleteLedgerEntry(viewer, receipt.id, "DELETE Payout 200.00")).rejects.toMatchObject({ code: "invalid" });
    await expect(ledger.deleteLedgerEntry(viewer, pending.id, "DELETE Payout 300.00")).rejects.toMatchObject({ code: "invalid" });
    expect(await receiptRows(workspace)).toHaveLength(1);
    // The app role cannot delete a receipt or change its amount.
    const app = new Client(inject("appUrl"));
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: viewer.sub })]);
      await expect(app.query("UPDATE app.payout_settlements SET amount = 1 WHERE workspace_id = $1", [workspace])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.query("ROLLBACK");
      await app.end();
    }
  });
});

describe("partial deductibility", () => {
  test("G and H: a confirmed part is kept exactly, revalidated on edit, and never changes cash totals", async () => {
    const { viewer, workspace } = await newUser();
    await expect(create(viewer, general({ amount: "100", deductibility: "partial" }))).rejects.toMatchObject({ code: "invalid" });
    const expense = await create(viewer, general({ amount: "100", deductibility: "partial", deductibleValue: "40", deductibleUnit: "percent" }));
    expect(expense).toMatchObject({ amount: 100, deductibility: "partial", deductibleAmount: 40 });
    expect(await engine(viewer)).toMatchObject({ general: 100, expenses: 100 });
    await expect(ledger.updateLedgerEntry(viewer, expense.id, general({ amount: "30", deductibility: "partial", deductibleValue: "40" }), TODAY)).rejects.toMatchObject({ code: "invalid" });
    const fixed = await ledger.updateLedgerEntry(viewer, expense.id, general({ amount: "30", deductibility: "partial", deductibleValue: "12.50" }), TODAY);
    expect(fixed.record).toMatchObject({ amount: 30, deductibleAmount: 12.5 });
    expect((await ledger.updateLedgerEntry(viewer, expense.id, general({ amount: "30", deductibility: "non" }), TODAY)).record.deductibleAmount).toBeUndefined();
    // A partial review saved before P2E.1 holds no amount: it is read as unconfirmed, never as fully deductible.
    const legacy = await create(viewer, general({ amount: "80", deductibility: "potential" }));
    await admin.query("UPDATE app.ledger_entries SET deductibility = 'partial' WHERE id = $1", [legacy.id]);
    const { deductibilityTotals } = await import("@/lib/finance/summary");
    const totals = deductibilityTotals((await ledger.listLedger(viewer)).cash);
    expect(totals).toMatchObject({ actual: 110, deductible: 0, nonDeductible: 30, partialMissing: 80 });
    await expect(admin.query("UPDATE app.ledger_entries SET deductible_amount = 80 WHERE id = $1", [legacy.id])).rejects.toMatchObject({ code: "23514" });
    expect((await auditOf(workspace)).map((r) => r.action)).toEqual(["ledger_entry.created", "ledger_entry.updated", "ledger_entry.updated", "ledger_entry.created"]);
  });
});

describe("demo and real isolation", () => {
  test("a demo account takes no account cash and no new general link; a historical link is kept and counts once", async () => {
    const { viewer, workspace } = await newUser();
    const demo = await addAccount(viewer, { environment: "demo", stage: "Free Trial" });
    for (const type of ["expense|Evaluation fee", "payout|Payout", "pending|Payout", "refund|Refund"]) {
      await expect(ledger.createLedgerEntry(viewer, randomUUID(), forAccount(demo, type, "10"), TODAY)).rejects.toMatchObject({ code: "invalid" });
    }
    // The create action validates an initial fee with this rule before the account transaction starts.
    const { parseInitialRecords } = await import("@/lib/accounts/initial-records");
    expect(parseInitialRecords({ feeType: "Evaluation fee", fee: "1" }, values({ environment: "demo", stage: "Free Trial" }))).toHaveProperty("error");
    await expect(create(viewer, general({ category: "VPS and hosting", amount: "20", accountId: demo }))).rejects.toMatchObject({ code: "invalid" });
    expect(await rows(workspace)).toHaveLength(0);

    // History: an expense linked to an account that was real then, as the ACG account was before it was classified demo.
    const former = await addAccount(viewer);
    const vps = await create(viewer, general({ category: "VPS and hosting", amount: "20", accountId: former }));
    await admin.query("UPDATE app.accounts SET environment = 'demo', stage = 'Free Trial' WHERE id = $1", [former]);
    await create(viewer, general({ amount: "14.95" }));
    expect(await engine(viewer)).toMatchObject({ general: 34.95, payouts: 0, expenses: 34.95 });
    // Its correction keeps the link and the full amount; moving it to another demo account is refused; nothing is unlinked.
    const kept = await ledger.updateLedgerEntry(viewer, vps.id, general({ category: "VPS and hosting", amount: "20", accountId: former, deductibility: "non" }), TODAY);
    expect(kept.record).toMatchObject({ account: former, amount: 20, deductibility: "non" });
    await expect(ledger.updateLedgerEntry(viewer, vps.id, general({ category: "VPS and hosting", amount: "20", accountId: demo }), TODAY)).rejects.toMatchObject({ code: "invalid" });
    expect(await rows(workspace)).toHaveLength(2);
    expect(await engine(viewer)).toMatchObject({ general: 34.95, payouts: 0, expenses: 34.95 });
  });

  test("a deductibility review is corrected in place and never changes the saved amount or the totals", async () => {
    const { viewer } = await newUser();
    const live = await addAccount(viewer, { type: "Personal Live", provider: "Broker", label: "Live 1", size: "", openingBalance: "" });
    const fee = await create(viewer, { scope: "account", fields: { accountId: live, type: "liveExpense|Broker platform fee", amount: "33.33", date: "2026-12-05", reference: "", deductibility: "" } });
    await create(viewer, forAccount(live, "transfer|Deposit", "1000"));
    const software = await create(viewer, general({ amount: "14.95", deductibility: "" }));
    expect(fee).not.toHaveProperty("deductibility");
    expect(software).not.toHaveProperty("deductibility");
    const before = await engine(viewer);
    for (const review of ["potential", "partial", "non", "unreviewed"]) {
      const part = review === "partial" ? { deductibleValue: "5.00" } : {};
      const saved = await ledger.updateLedgerEntry(viewer, software.id, general({ amount: "14.95", deductibility: review, ...part }), TODAY);
      expect(saved.record).toMatchObject({ amount: 14.95, deductibility: review });
      expect(await engine(viewer)).toEqual(before);
    }
  });

  test("deleting an account keeps its general expenses unlinked and removes its own records", async () => {
    const { viewer, workspace } = await newUser();
    const prop = await addAccount(viewer);
    await create(viewer, forAccount(prop, "expense|Evaluation fee", "149"));
    const software = await create(viewer, general({ accountId: prop }));
    const preview = await accounts.accountDeletionPreview(viewer, prop);
    expect(preview.counts).toMatchObject({ financialRecords: 1, generalExpenses: 1 });
    await accounts.deleteAccount(viewer, prop, preview.phrase, preview.counts);
    const { cash } = await ledger.listLedger(viewer);
    expect(cash).toEqual([expect.objectContaining({ id: software.id, account: "" })]);
    expect(await rows(workspace)).toHaveLength(1);
  });
});

describe("another user's ledger", () => {
  test("reads, writes, links, settlements and reused ids are refused", async () => {
    const a = await newUser();
    const b = await newUser();
    const propA = await addAccount(a.viewer);
    const feeA = await create(a.viewer, forAccount(propA, "expense|Evaluation fee", "149"));
    const pendingA = await create(a.viewer, forAccount(propA, "pending|Payout", "300"));
    expect(await ledger.listLedger(b.viewer)).toEqual({ cash: [], settlements: {} });
    await expect(ledger.updateLedgerEntry(b.viewer, feeA.id, general(), TODAY)).rejects.toMatchObject({ code: "missing" });
    await expect(ledger.deleteLedgerEntry(b.viewer, feeA.id, "DELETE Evaluation fee 149.00")).rejects.toMatchObject({ code: "missing" });
    const receipt = { id: randomUUID(), amount: "100", receivedDate: "2026-12-14", recordId: "", reference: "", notes: "" };
    await expect(ledger.recordPayoutReceipt(b.viewer, pendingA.id, receipt, TODAY)).rejects.toMatchObject({ code: "missing" });
    const ownA = await ledger.recordPayoutReceipt(a.viewer, pendingA.id, { ...receipt, amount: "50" }, TODAY);
    await expect(ledger.reversePayoutReceipt(b.viewer, ownA.settlements[pendingA.id][0].id!, { kind: "error", reason: "x", date: "" }, TODAY)).rejects.toMatchObject({ code: "missing" });
    // B's own pending payout cannot link A's received payout.
    const propB = await addAccount(b.viewer);
    const pendingB = await create(b.viewer, forAccount(propB, "pending|Payout", "300"));
    const paidA = await create(a.viewer, forAccount(propA, "payout|Payout", "10"));
    await expect(ledger.recordPayoutReceipt(b.viewer, pendingB.id, { ...receipt, id: randomUUID(), recordId: paidA.id }, TODAY)).rejects.toMatchObject({ code: "missing" });
    await expect(ledger.recordPayoutReceipt(b.viewer, pendingB.id, { ...receipt, id: ownA.settlements[pendingA.id][0].id! }, TODAY)).rejects.toMatchObject({ code: "changed" });
    await expect(ledger.createLedgerEntry(b.viewer, randomUUID(), forAccount(propA, "expense|Reset fee", "1"), TODAY)).rejects.toMatchObject({ code: "invalid" });
    await expect(ledger.createLedgerEntry(b.viewer, randomUUID(), general({ accountId: propA }), TODAY)).rejects.toMatchObject({ code: "invalid" });
    await expect(ledger.createLedgerEntry(b.viewer, feeA.id, general(), TODAY)).rejects.toMatchObject({ code: "duplicate" });
    expect((await rows(a.workspace)).map((r) => r.amount).sort()).toEqual(["10.00", "149.00", "300.00"]);
    expect(await rows(b.workspace)).toHaveLength(1);
    expect(Object.keys((await ledger.listLedger(a.viewer)).settlements)).toEqual([pendingA.id]);
    expect((await ledger.listLedger(b.viewer)).settlements).toEqual({});
  });

  test("the app role without claims sees no ledger row", async () => {
    const { viewer } = await newUser();
    await create(viewer, general());
    const app = new Client(inject("appUrl"));
    await app.connect();
    try {
      const { rows: [{ n }] } = await app.query("SELECT count(*)::int AS n FROM app.ledger_entries");
      expect(n).toBe(0);
    } finally {
      await app.end();
    }
  });
});

describe("reconciliation", () => {
  test("database rows through the mapper give the same totals as the same records in memory", async () => {
    const { viewer } = await newUser();
    const prop = await addAccount(viewer);
    const drafts = [
      forAccount(prop, "expense|Evaluation fee", "149.99"), forAccount(prop, "payout|Payout", "0.10"), forAccount(prop, "payout|Payout", "0.20"),
      forAccount(prop, "refund|Refund", "0.30"), general({ amount: "19.99" }),
    ];
    const saved: CashRecord[] = [];
    for (const d of drafts) saved.push(await create(viewer, d));
    const memory = financialSummary(saved);
    const fromDb = await engine(viewer);
    expect(fromDb).toEqual(memory);
    expect(fromDb).toMatchObject({ payouts: 0.3, refunds: 0.3, expenses: 169.98, net: -169.38 });
  });
});
