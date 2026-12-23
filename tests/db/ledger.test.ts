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
  async function withPending() {
    const user = await newUser();
    const prop = await addAccount(user.viewer);
    const pending = await create(user.viewer, forAccount(prop, "pending|Payout", "300", "2026-12-10"));
    return { ...user, prop, pending };
  }

  test("a pending payout is not received cash until it is marked received, then counts once", async () => {
    const { viewer, pending } = await withPending();
    expect(await engine(viewer)).toMatchObject({ payouts: 0, pending: 300 });
    const done = await ledger.settlePayout(viewer, pending.id, { receivedDate: "2026-12-14", recordId: "" }, TODAY);
    expect(done).toMatchObject({ settlement: { receivedDate: "2026-12-14" }, repeated: false });
    expect(await engine(viewer)).toMatchObject({ payouts: 300, pending: 0 });
    const { cash, settlements } = await ledger.listLedger(viewer);
    expect(applySettlements(cash, settlements)).toEqual([expect.objectContaining({ group: "payout", date: "2026-12-14", pendingSince: "2026-12-10" })]);
    // The original pending row and its date stay.
    expect(cash[0]).toMatchObject({ group: "pending", date: "2026-12-10" });
  });

  test("a repeated settlement is safe, a different one is refused", async () => {
    const { viewer, workspace, pending } = await withPending();
    await ledger.settlePayout(viewer, pending.id, { receivedDate: "2026-12-14", recordId: "" }, TODAY);
    expect(await ledger.settlePayout(viewer, pending.id, { receivedDate: "2026-12-14", recordId: "" }, TODAY)).toMatchObject({ repeated: true });
    await expect(ledger.settlePayout(viewer, pending.id, { receivedDate: "2026-12-15", recordId: "" }, TODAY)).rejects.toMatchObject({ code: "changed" });
    const { rows: [{ n }] } = await admin.query("SELECT count(*)::int AS n FROM app.payout_settlements WHERE workspace_id = $1", [workspace]);
    expect(n).toBe(1);
    expect(await engine(viewer)).toMatchObject({ payouts: 300 });
  });

  test("received dates outside the pending date and today are refused", async () => {
    const { viewer, pending } = await withPending();
    for (const receivedDate of ["2026-12-09", "2026-12-24", "nonsense"]) {
      await expect(ledger.settlePayout(viewer, pending.id, { receivedDate, recordId: "" }, TODAY)).rejects.toMatchObject({ code: "invalid" });
    }
  });

  test("an already recorded receipt is linked only when it matches, and only once", async () => {
    const { viewer, prop, pending } = await withPending();
    const other = await create(viewer, forAccount(prop, "pending|Payout", "300", "2026-12-10"));
    const wrongAmount = await create(viewer, forAccount(prop, "payout|Payout", "299.99", "2026-12-12"));
    const tooEarly = await create(viewer, forAccount(prop, "payout|Payout", "300", "2026-12-09"));
    const receipt = await create(viewer, forAccount(prop, "payout|Payout", "300", "2026-12-12"));
    for (const recordId of [wrongAmount.id, tooEarly.id]) {
      await expect(ledger.settlePayout(viewer, pending.id, { receivedDate: "", recordId }, TODAY)).rejects.toMatchObject({ code: "invalid" });
    }
    const linked = await ledger.settlePayout(viewer, pending.id, { receivedDate: "", recordId: receipt.id }, TODAY);
    expect(linked.settlement).toEqual({ receivedDate: "2026-12-12", recordId: receipt.id });
    // The same receipt cannot settle a second pending payout.
    await expect(ledger.settlePayout(viewer, other.id, { receivedDate: "", recordId: receipt.id }, TODAY)).rejects.toMatchObject({ code: "invalid" });
    // 300 received once (the linked receipt), plus the two separate receipts; the other payout is still pending.
    expect(await engine(viewer)).toMatchObject({ payouts: 899.99, pending: 300 });
  });

  test("correcting a settled payout's date moves the settlement; deleting a linked receipt reopens the pending payout", async () => {
    const { viewer, prop, pending } = await withPending();
    await ledger.settlePayout(viewer, pending.id, { receivedDate: "2026-12-14", recordId: "" }, TODAY);
    const fixed = await ledger.updateLedgerEntry(viewer, pending.id, forAccount(prop, "payout|Payout", "300", "2026-12-16"), TODAY);
    expect(fixed.settlements[pending.id]).toEqual({ receivedDate: "2026-12-16" });
    expect(fixed.record).toMatchObject({ group: "pending", date: "2026-12-10" });
    await expect(ledger.updateLedgerEntry(viewer, pending.id, forAccount(prop, "expense|Reset fee", "300", "2026-12-16"), TODAY)).rejects.toMatchObject({ code: "invalid" });

    const second = await create(viewer, forAccount(prop, "pending|Payout", "120", "2026-12-11"));
    const receipt = await create(viewer, forAccount(prop, "payout|Payout", "120", "2026-12-13"));
    await ledger.settlePayout(viewer, second.id, { receivedDate: "", recordId: receipt.id }, TODAY);
    await expect(ledger.updateLedgerEntry(viewer, receipt.id, forAccount(prop, "refund|Refund", "120", "2026-12-13"), TODAY)).rejects.toMatchObject({ code: "invalid" });
    const after = await ledger.deleteLedgerEntry(viewer, receipt.id, "DELETE Payout 120.00");
    expect(after.settlements[second.id]).toBeUndefined();
    expect(await engine(viewer)).toMatchObject({ payouts: 300, pending: 120 });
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
      const saved = await ledger.updateLedgerEntry(viewer, software.id, general({ amount: "14.95", deductibility: review }), TODAY);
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
    await expect(ledger.settlePayout(b.viewer, pendingA.id, { receivedDate: "2026-12-14", recordId: "" }, TODAY)).rejects.toMatchObject({ code: "missing" });
    await expect(ledger.createLedgerEntry(b.viewer, randomUUID(), forAccount(propA, "expense|Reset fee", "1"), TODAY)).rejects.toMatchObject({ code: "invalid" });
    await expect(ledger.createLedgerEntry(b.viewer, randomUUID(), general({ accountId: propA }), TODAY)).rejects.toMatchObject({ code: "invalid" });
    await expect(ledger.createLedgerEntry(b.viewer, feeA.id, general(), TODAY)).rejects.toMatchObject({ code: "duplicate" });
    expect((await rows(a.workspace)).map((r) => r.amount).sort()).toEqual(["149.00", "300.00"]);
    expect(await rows(b.workspace)).toHaveLength(0);
    expect(await ledger.listLedger(a.viewer)).toMatchObject({ settlements: {} });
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
