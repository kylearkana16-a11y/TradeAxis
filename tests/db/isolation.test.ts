import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { as, insert, seedWorkspace } from "./seed";

const admin = new Client(inject("adminUrl"));
const app = new Client(inject("appUrl"));
type Seed = Awaited<ReturnType<typeof seedWorkspace>>;
let a: Seed;
let b: Seed;

beforeAll(async () => {
  await Promise.all([admin.connect(), app.connect()]);
  a = await seedWorkspace(admin);
  b = await seedWorkspace(admin, "T2");
});
afterAll(() => Promise.all([admin.end(), app.end()]));

const DENIED = { code: "42501" };
const FOREIGN_KEY = { code: "23503" };
const OWNED = [
  "prop_firms", "accounts", "account_connections", "account_snapshots", "sync_runs", "trades", "trade_deals", "strategies", "strategy_accounts",
  "strategy_images", "journal_entries", "journal_images", "ledger_entries", "payout_settlements", "goals", "certificates", "files",
  "import_batches", "import_rows", "audit_events",
];
const LINKS_ONLY = ["trade_deals", "import_rows"];
const asA = (sql: string, values: unknown[] = []) => as(app, a.user, () => app.query(sql, values));

describe.each(OWNED)("%s", (table) => {
  const count = async () => (await admin.query(`SELECT count(*)::int AS n FROM app.${table} WHERE workspace_id = $1`, [b.workspace])).rows[0].n;

  test("shows a user only their own records, and nobody without a session", async () => {
    expect((await asA(`SELECT DISTINCT workspace_id FROM app.${table}`)).rows).toEqual([{ workspace_id: a.workspace }]);
    expect((await as(app, null, () => app.query(`SELECT 1 FROM app.${table}`))).rowCount).toBe(0);
  });

  test("refuses a new record in another user's workspace", async () => {
    const { row } = (await admin.query(`SELECT to_jsonb(t) AS row FROM app.${table} t WHERE workspace_id = $1 LIMIT 1`, [b.workspace])).rows[0];
    const copy = () => app.query(`INSERT INTO app.${table} SELECT * FROM jsonb_populate_record(NULL::app.${table}, $1)`, [JSON.stringify(row)]);
    await expect(as(app, a.user, copy)).rejects.toMatchObject(DENIED);
    await expect(as(app, null, copy)).rejects.toMatchObject(DENIED);
  });

  test("cannot change, move or delete another user's records", async () => {
    const before = await count();
    expect(before).toBeGreaterThan(0);
    const remove = () => asA(`DELETE FROM app.${table} WHERE workspace_id = $1`, [b.workspace]);
    if (table === "audit_events") {
      await expect(remove()).rejects.toMatchObject(DENIED);
      await expect(asA(`UPDATE app.${table} SET action = 'x' WHERE workspace_id = $1`, [a.workspace])).rejects.toMatchObject(DENIED);
    } else {
      expect((await remove()).rowCount).toBe(0);
      // A payout receipt changes only by its date or its reversal (P2E.1).
      const column = LINKS_ONLY.includes(table) ? "trade_id" : table === "payout_settlements" ? "received_date" : "created_at";
      const touch = (workspace: string) => asA(`UPDATE app.${table} SET ${column} = ${column} WHERE workspace_id = $1`, [workspace]);
      expect((await touch(b.workspace)).rowCount).toBe(0);
      expect((await touch(a.workspace)).rowCount).toBeGreaterThan(0);
    }
    await expect(asA(`UPDATE app.${table} SET workspace_id = $1 WHERE workspace_id = $2`, [b.workspace, a.workspace])).rejects.toMatchObject(DENIED);
    expect(await count()).toBe(before);
  });
});

describe("profiles and workspaces", () => {
  test("belong to one user and can be neither given away nor deleted", async () => {
    expect((await asA("SELECT id FROM app.user_profiles")).rows).toEqual([{ id: a.user }]);
    expect((await asA("SELECT id FROM app.workspaces")).rows).toEqual([{ id: a.workspace }]);
    expect((await asA("UPDATE app.workspaces SET name = 'x' WHERE id = $1", [b.workspace])).rowCount).toBe(0);
    expect((await asA("UPDATE app.user_profiles SET name = 'x' WHERE id = $1", [b.user])).rowCount).toBe(0);
    await expect(asA("INSERT INTO app.workspaces (owner_id, name) VALUES ($1, 'x')", [b.user])).rejects.toMatchObject(DENIED);
    await expect(asA("UPDATE app.workspaces SET owner_id = $1", [b.user])).rejects.toMatchObject(DENIED);
    await expect(asA("DELETE FROM app.workspaces")).rejects.toMatchObject(DENIED);
    await expect(asA("DELETE FROM app.user_profiles")).rejects.toMatchObject(DENIED);
  });

  test("a test workspace stays marked", async () => {
    await expect(asA("UPDATE app.workspaces SET is_test = false")).rejects.toMatchObject(DENIED);
  });

  test("a profile photo must be the user's own file", async () => {
    const setPhoto = (file: string) => asA("UPDATE app.user_profiles SET photo_file_id = $1", [file]);
    await expect(setPhoto(b.profilePhoto)).rejects.toMatchObject(DENIED);
    expect((await setPhoto(a.profilePhoto)).rowCount).toBe(1);
  });
});

test.each([
  ["trades", "account_id", "account"], ["trades", "strategy_id", "strategy"], ["trades", "import_batch_id", "batch"],
  ["accounts", "prop_firm_id", "firm"], ["ledger_entries", "account_id", "account"], ["journal_entries", "trade_id", "trade"],
  ["strategy_accounts", "account_id", "account"], ["goals", "account_id", "account"], ["certificates", "file_id", "profilePhoto"],
  ["payout_settlements", "receipt_entry_id", "receipt"], ["trade_deals", "trade_id", "trade"], ["import_rows", "ledger_entry_id", "receipt"],
] as const)("%s.%s cannot link to another user's record", async (table, column, target) => {
  const link = asA(`UPDATE app.${table} SET ${column} = $1 WHERE ${column} IS NOT NULL`, [b[target]]);
  // A payout receipt's link cannot be changed at all; a new cross-workspace link is refused in tests/db/ledger.test.ts.
  await expect(link).rejects.toMatchObject(table === "payout_settlements" ? DENIED : FOREIGN_KEY);
});

test("an audit event names the user who wrote it", async () => {
  const event = { workspace_id: a.workspace, actor_id: b.user, actor_type: "user", action: "x", entity_type: "trade", entity_id: a.trade };
  await expect(as(app, a.user, () => insert(app, "audit_events", event))).rejects.toMatchObject(DENIED);
  await as(app, a.user, () => insert(app, "audit_events", { ...event, actor_id: a.user }));
});

test.each([
  "CREATE TABLE app.x (id int)", "ALTER TABLE app.trades DISABLE ROW LEVEL SECURITY", "TRUNCATE app.trades", "SET ROLE postgres",
  "SELECT * FROM app._prisma_migrations",
])("the restricted role cannot run: %s", async (sql) => {
  await expect(asA(sql)).rejects.toMatchObject(DENIED);
});

test("the server client limits each transaction to its user and leaves nothing on the connection", async () => {
  vi.stubEnv("TRADEAXIS_OWNER_ID", a.user);
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  const { withUser } = await import("@/server/db");
  // More calls than the pool has connections, so connections serve both users.
  const users = Array.from({ length: 12 }, (_, i) => (i % 2 ? b : a));
  const results = await Promise.all(users.map(({ user }) => withUser({ sub: user }, (db) => db.account.findMany({ select: { id: true } }))));
  expect(results).toEqual(users.map(({ account }) => [{ id: account }]));
  // Stored cents come back exactly.
  const [trade] = await withUser({ sub: a.user }, (db) => db.trade.findMany());
  expect(trade.recordedNet.toFixed(2)).toBe("208.34");
  // The same connection sees nothing once a user's transaction has ended.
  await asA("SELECT 1");
  expect((await app.query("SELECT 1 FROM app.accounts")).rowCount).toBe(0);
  vi.unstubAllEnvs();
});
