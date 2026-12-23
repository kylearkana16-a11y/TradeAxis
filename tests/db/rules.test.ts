import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, test } from "vitest";
import { insert, type Row, seedWorkspace } from "./seed";

const db = new Client(inject("adminUrl"));
let s: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(() => db.connect());
afterAll(() => db.end());
beforeEach(async () => {
  s = await seedWorkspace(db);
});

const CHECK = { code: "23514" };
const UNIQUE = { code: "23505" };
const FOREIGN_KEY = { code: "23503" };
const ws = () => ({ workspace_id: s.workspace });
const ledger = (row: Row) =>
  insert(db, "ledger_entries", {
    ...ws(), account_id: s.account, group: "expense", kind: "Reset fee", amount: "10.00", entry_date: "2026-12-01", status: "Paid", source: "manual", ...row,
  });
const trade = (row: Row) =>
  insert(db, "trades", { ...ws(), account_id: s.account, trading_day: "2026-12-01", symbol: "XAUUSD", direction: "Buy", recorded_net: "1.00", ...row });
const count = async (table: string) => (await db.query(`SELECT count(*)::int AS n FROM app.${table} WHERE workspace_id = $1`, [s.workspace])).rows[0].n;

describe("ledger", () => {
  test.each([
    { amount: "0" }, { group: "pending", status: "Received" }, { group: "unknown" }, { account_id: null }, { currency: "EUR" },
    { group: "transfer", status: "Settled", kind: "Gift" }, { source: "import" },
  ])("refuses an entry that would distort the totals: %o", async (row) => {
    await expect(ledger(row)).rejects.toMatchObject(CHECK);
  });

  test("a general expense needs no account and keeps its currency", async () => {
    await ledger({ group: "overhead", kind: "Software", account_id: null, currency: "PHP" });
  });

  test("receipts never exceed the request, a receipt entry settles one request, and the account cascade still removes them", async () => {
    await expect(insert(db, "payout_settlements", { ...ws(), pending_entry_id: s.pending, received_date: "2026-12-03", amount: "0.01" })).rejects.toMatchObject(CHECK);
    await expect(insert(db, "payout_settlements", { ...ws(), pending_entry_id: s.pending, received_date: "2026-12-03", amount: "0" })).rejects.toMatchObject(CHECK);
    await expect(insert(db, "payout_settlements", { ...ws(), pending_entry_id: s.pending, received_date: "2026-12-03" })).rejects.toMatchObject({ code: "23502" });
    const reverse = (set: string) => db.query(`UPDATE app.payout_settlements SET ${set} WHERE workspace_id = $1`, [s.workspace]);
    for (const set of [
      "reversal_kind = 'error', reversed_at = now()", "reversal_kind = 'error', reversal_reason = ' ', reversed_at = now()",
      "reversal_kind = 'returned', reversal_reason = 'Back', reversed_at = now()", "reversal_kind = 'returned', reversal_reason = 'Back', reversal_date = '2026-12-01', reversed_at = now()",
      "reversal_kind = 'error', reversal_reason = 'Wrong'", "reversal_kind = 'other', reversal_reason = 'Wrong', reversed_at = now()",
    ]) await expect(reverse(set), set).rejects.toMatchObject(CHECK);
    await reverse("reversal_kind = 'error', reversal_reason = 'Wrong', reversed_at = now()");
    await expect(db.query("UPDATE app.payout_settlements SET reversal_reason = 'Other' WHERE workspace_id = $1", [s.workspace])).rejects.toMatchObject(CHECK);
    await expect(db.query("UPDATE app.payout_settlements SET reversal_kind = 'returned' WHERE workspace_id = $1", [s.workspace])).rejects.toMatchObject(CHECK);
    await expect(insert(db, "payout_settlements", { ...ws(), pending_entry_id: s.pending, received_date: "2026-12-03", amount: "1", receipt_entry_id: s.receipt })).rejects.toMatchObject(CHECK);
    await insert(db, "payout_settlements", { ...ws(), pending_entry_id: s.pending, received_date: "2026-12-03", amount: "500" });
    await expect(insert(db, "payout_settlements", { ...ws(), pending_entry_id: s.receipt, received_date: "2026-12-03", amount: "1" })).rejects.toMatchObject(CHECK);
    await expect(db.query("UPDATE app.ledger_entries SET deductible_amount = 1 WHERE id = $1", [s.receipt])).rejects.toMatchObject(CHECK);
    await db.query("DELETE FROM app.payout_settlements WHERE workspace_id = $1 AND receipt_entry_id IS NULL", [s.workspace]);
    await db.query("UPDATE app.import_rows SET ledger_entry_id = NULL WHERE workspace_id = $1", [s.workspace]);
    await db.query("DELETE FROM app.ledger_entries WHERE id = $1", [s.receipt]);
    expect(await count("payout_settlements")).toBe(0);
    expect(await count("ledger_entries")).toBe(1);
  });
});

describe("trades and accounts", () => {
  test("the same ticket is recorded once per account", async () => {
    await expect(trade({ external_key: "T1" })).rejects.toMatchObject(UNIQUE);
    await expect(trade({ external_key: "t2" })).rejects.toMatchObject(CHECK);
    await expect(trade({ import_batch_id: s.batch })).rejects.toMatchObject(CHECK);
    await trade({ external_key: "T2", import_batch_id: s.batch });
  });

  test("a missing risk stays missing and zero is refused", async () => {
    await expect(trade({ initial_risk: "0" })).rejects.toMatchObject(CHECK);
    expect((await db.query("SELECT initial_risk, fees FROM app.trades WHERE id = $1", [s.trade])).rows).toEqual([{ initial_risk: null, fees: null }]);
  });

  test("sums are exact", async () => {
    for (const recorded_net of ["0.10", "0.20", "-208.64"]) await trade({ recorded_net });
    expect((await db.query("SELECT sum(recorded_net) AS n FROM app.trades WHERE workspace_id = $1", [s.workspace])).rows[0].n).toBe("0.00");
  });

  test("an allocation belongs to prop accounts only, and an account is unique per server", async () => {
    const account = { ...ws(), provider_name: "x", label: "x", status: "Active", login: "2", server: "S", server_key: "s", type: "Personal Live" };
    await expect(insert(db, "accounts", { ...account, size: "100" })).rejects.toMatchObject(CHECK);
    await expect(insert(db, "accounts", { ...account, type: "Prop Funded" })).rejects.toMatchObject(CHECK);
    await insert(db, "accounts", account);
    await expect(insert(db, "accounts", account)).rejects.toMatchObject(UNIQUE);
  });

  test("archiving keeps every record", async () => {
    await db.query("UPDATE app.accounts SET archived_at = now() WHERE id = $1", [s.account]);
    expect([await count("trades"), await count("ledger_entries")]).toEqual([1, 2]);
  });

  test("a used strategy cannot be deleted", async () => {
    await expect(db.query("DELETE FROM app.strategies WHERE id = $1", [s.strategy])).rejects.toMatchObject(FOREIGN_KEY);
  });
});

test("permanent account deletion removes its records and keeps general ones", async () => {
  await ledger({ group: "overhead", kind: "Software" });
  await expect(db.query("DELETE FROM app.accounts WHERE id = $1", [s.account])).rejects.toMatchObject(FOREIGN_KEY);
  await db.query("BEGIN");
  await db.query(`DELETE FROM app.ledger_entries WHERE account_id = $1 AND "group" NOT IN ('overhead', 'overheadRefund', 'payable')`, [s.account]);
  await db.query("UPDATE app.ledger_entries SET account_id = NULL WHERE account_id = $1", [s.account]);
  await db.query("DELETE FROM app.accounts WHERE id = $1", [s.account]);
  await db.query("COMMIT");
  const gone = [
    "trades", "journal_entries", "trade_deals", "account_snapshots", "account_connections", "sync_runs", "import_batches", "import_rows",
    "certificates", "goals", "strategy_accounts", "payout_settlements",
  ];
  for (const table of gone) expect(await count(table), table).toBe(0);
  for (const table of ["strategies", "prop_firms", "ledger_entries", "audit_events"]) expect(await count(table), table).toBe(1);
});

test("goals and files keep their own rules", async () => {
  const goal = { ...ws(), kind: "profit", scope_type: "all", target: "100", from_date: "2026-12-01", to_date: "2026-12-31" };
  for (const wrong of [{ account_id: s.account }, { kind: "maxLoss" }, { to_date: "2026-11-01" }]) {
    await expect(insert(db, "goals", { ...goal, ...wrong })).rejects.toMatchObject(CHECK);
  }
  const file = { ...ws(), object_key: "elsewhere/x", purpose: "receipt", original_name: "x", mime: "image/png", byte_size: 1 };
  await expect(insert(db, "files", file)).rejects.toMatchObject(CHECK);
});
