import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { CLOSED, DELETABLE, EDITABLE, PERSONAL_RECORDS, READ_ONLY } from "./grants";
import { as, insert, seedWorkspace } from "./seed";

/* P2K.3: the exact rights of the app role, protected broker values, and history lines that name their writer. Synthetic values only. */

const admin = new Client(inject("adminUrl"));
const app = new Client(inject("appUrl"));
let s: Awaited<ReturnType<typeof seedWorkspace>>;
const own = (sql: string, values: unknown[] = []) => as(app, s.user, () => app.query(sql, values));
const DENIED = { code: "42501" };
const REFUSED = { code: "23514" };

beforeAll(async () => {
  await Promise.all([admin.connect(), app.connect()]);
  s = await seedWorkspace(admin, "PERMISSIONS");
});
afterAll(() => Promise.all([admin.end(), app.end()]));

describe("the app role", () => {
  test("may update exactly the listed columns and delete from exactly the listed tables", async () => {
    const columns = await admin.query(`SELECT c.relname AS t, a.attname AS c FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE c.relnamespace = 'app'::regnamespace AND c.relkind = 'r' AND has_column_privilege('tradeaxis_app', c.oid, a.attnum, 'UPDATE')`);
    const granted: Record<string, string[]> = {};
    for (const { t, c } of columns.rows) (granted[t] ??= []).push(c);
    const sorted = (map: Record<string, string[]>) => Object.fromEntries(Object.entries(map).map(([t, list]) => [t, [...list].sort()]));
    expect(sorted(granted)).toEqual(sorted(EDITABLE));
    const tables = (right: string) => admin.query(`SELECT relname AS t FROM pg_class WHERE relnamespace = 'app'::regnamespace AND relkind = 'r'
      AND has_table_privilege('tradeaxis_app', oid, $1) ORDER BY 1`, [right]).then((r) => r.rows.map((x) => x.t));
    expect(await tables("DELETE")).toEqual(DELETABLE);
    const every = [...Object.keys(EDITABLE), ...CLOSED].sort();
    expect(await tables("SELECT")).toEqual([...every, ...READ_ONLY, ...PERSONAL_RECORDS].sort());
    expect(await tables("INSERT")).toEqual(every);
    for (const right of ["TRUNCATE", "REFERENCES", "TRIGGER"]) expect(await tables(right)).toEqual([]);
  });

  test("is no superuser, owns nothing, joins no role and cannot bypass row level security", async () => {
    const [role] = (await admin.query("SELECT oid, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication FROM pg_roles WHERE rolname = 'tradeaxis_app'")).rows;
    expect(role).toMatchObject({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, rolreplication: false });
    expect((await admin.query("SELECT 1 FROM pg_auth_members WHERE member = $1", [role.oid])).rowCount).toBe(0);
    expect((await admin.query("SELECT 1 FROM pg_class WHERE relowner = $1", [role.oid])).rowCount).toBe(0);
  });

  test("calls only the functions it needs, and every function has a fixed, safe path", async () => {
    const { rows } = await admin.query(`SELECT p.proname AS name, p.proconfig AS config, has_function_privilege('tradeaxis_app', p.oid, 'EXECUTE') AS app,
      EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x WHERE x.grantee = 0) AS everyone
      FROM pg_proc p WHERE p.pronamespace IN ('app'::regnamespace, 'app_storage'::regnamespace) ORDER BY 1`);
    expect(rows.filter((r) => r.app).map((r) => r.name)).toEqual([
      "connector_device", "connector_pairing", "current_user_id", "delete_account", "end_sessions",
      // P2K.7: the newest live picture, on tables the app cannot reach.
      "live_bump", "live_connections", "live_pause", "live_poll", "live_put", "live_unwatch",
      // P2K.4: shared limits (security definer, on tables the app cannot reach) and quota figures (as the user, under row level security).
      "lock_usage", "refund_rate", "release_slot", "session_ended", "storage_usage", "take_rate", "take_slot", "touch_session", "usage_limits_of",
    ]);
    expect(rows.filter((r) => r.everyone)).toEqual([]);
    for (const r of rows) expect(r.config, r.name).toEqual(["search_path=pg_catalog, pg_temp"]);
  });

  test("workspace policies look the user up once per statement, not once per row", async () => {
    const { rows } = await admin.query("SELECT tablename, qual, with_check FROM pg_policies WHERE schemaname = 'app' AND policyname LIKE 'workspace%'");
    expect(rows.length).toBeGreaterThan(90);
    for (const r of rows) expect(`${r.qual} ${r.with_check}`, r.tablename).toMatch(/= ANY \(ARRAY\(/);
    const plan = await own("EXPLAIN SELECT count(*) FROM app.trades");
    expect(plan.rows.map((r) => r["QUERY PLAN"]).join("\n")).toMatch(/InitPlan/);
  });
});

describe("broker values", () => {
  test.each([
    ["recorded_net", "'999.00'"], ["lots", "9"], ["entry_price", "9"], ["symbol", "'EURUSD'"], ["direction", "'Sell'"], ["trading_day", "'2026-01-01'"],
    ["commission", "9"], ["swap", "9"], ["fees", "9"], ["closed_at", "now()"],
  ])("an imported or synchronized trade keeps its %s", async (column, value) => {
    await expect(own(`UPDATE app.trades SET ${column} = ${value} WHERE id = $1`, [s.trade])).rejects.toMatchObject(REFUSED);
  });

  test("its source, key and deals cannot be changed or deleted", async () => {
    for (const sql of [
      "UPDATE app.trades SET external_key = NULL", "UPDATE app.trades SET import_batch_id = NULL", "DELETE FROM app.trades", "DELETE FROM app.trade_deals",
      "UPDATE app.trade_deals SET profit = 0", "DELETE FROM app.payout_settlements", "DELETE FROM app.import_rows", "DELETE FROM app.account_snapshots",
      "UPDATE app.account_snapshots SET balance = 0", "UPDATE app.exchange_rates SET rate = 2", "UPDATE app.ledger_entries SET source = 'sync'",
    ]) await expect(own(sql), sql).rejects.toMatchObject(DENIED);
    // Not even the database owner turns a broker trade into a manual one by mistake.
    await expect(admin.query("UPDATE app.trades SET external_key = NULL, import_batch_id = NULL WHERE id = $1", [s.trade])).rejects.toMatchObject(REFUSED);
  });

  test("an empty stop or original risk is filled once; the correction, risk notes, strategy and removal still work", async () => {
    const set = (values: string) => own(`UPDATE app.trades SET ${values} WHERE id = $1`, [s.trade]);
    await set("stop_loss = 1890, original_risk = 50");
    await expect(set("stop_loss = 1880")).rejects.toMatchObject(REFUSED);
    await expect(set("original_risk = NULL")).rejects.toMatchObject(REFUSED);
    await set("corrected_net = 200, initial_risk = 40, planned_rr = 2, strategy_id = NULL, voided_at = now()");
    const { rows } = await admin.query("SELECT recorded_net::text, corrected_net::text, stop_loss::float FROM app.trades WHERE id = $1", [s.trade]);
    expect(rows).toEqual([{ recorded_net: "208.34", corrected_net: "200.00", stop_loss: 1890 }]);
  });

  test("a historical manual trade can still be corrected as a whole", async () => {
    const id = randomUUID();
    await insert(admin, "trades", { id, workspace_id: s.workspace, account_id: s.account, trading_day: "2026-12-01", symbol: "XAUUSD", direction: "Buy", recorded_net: "1.00" });
    expect((await own("UPDATE app.trades SET recorded_net = 2, symbol = 'EURUSD', lots = 1 WHERE id = $1", [id])).rowCount).toBe(1);
  });

  test("permanent deletion of an account still removes everything that belongs to it", async () => {
    const t = await seedWorkspace(admin, "DELETION");
    await as(app, t.user, async () => {
      await app.query("DELETE FROM app.ledger_entries WHERE account_id = $1", [t.account]);
      await app.query("DELETE FROM app.accounts WHERE id = $1", [t.account]);
    });
    for (const table of ["trades", "trade_deals", "account_snapshots", "journal_entries", "payout_settlements", "import_batches", "sync_runs", "trade_captures"]) {
      expect((await admin.query(`SELECT 1 FROM app.${table} WHERE workspace_id = $1`, [t.workspace])).rowCount, table).toBe(0);
    }
  });
});

test("only the connector's own actions are recorded as the system's", async () => {
  const line = { workspace_id: s.workspace, actor_id: s.user, actor_type: "system", entity_type: "connector_device", entity_id: s.account };
  await as(app, s.user, () => insert(app, "audit_events", { ...line, action: "connector.paired" }));
  for (const forged of [{ action: "trade.net_corrected" }, { action: "connector.paired", entity_type: "trade" }, { action: "connector.paired", actor_id: randomUUID() }]) {
    await expect(as(app, s.user, () => insert(app, "audit_events", { ...line, ...forged }))).rejects.toMatchObject(DENIED);
  }
});

test("an account shows its newest snapshot, read without its history", async () => {
  vi.stubEnv("TRADEAXIS_OWNER_ID", s.user);
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  const { withUser } = await import("@/server/db");
  const { accountRecords } = await import("@/server/dal/core");
  await admin.query(`INSERT INTO app.account_snapshots (workspace_id, account_id, observed_at, balance, source)
    SELECT $1, $2, timestamptz '2026-12-02 00:00Z' + g * interval '1 minute', g, 'sync' FROM generate_series(1, 300) g`, [s.workspace, s.account]);
  const query = Client.prototype.query as (...args: unknown[]) => Promise<{ rows: unknown[] }>;
  let most = 0;
  const spy = vi.spyOn(Client.prototype, "query").mockImplementation(function (this: Client, ...args: unknown[]) {
    const result = query.apply(this, args);
    result?.then?.((r) => (most = Math.max(most, r.rows?.length ?? 0)), () => {});
    return result;
  } as never);
  const [account] = await withUser({ sub: s.user }, (db) => accountRecords(db, s.workspace));
  spy.mockRestore();
  expect(account.snapshot).toMatchObject({ balance: "300.00", observedAt: "2026-12-02T05:00:00.000Z", source: "sync" });
  expect(most).toBeLessThan(10);
  // Another user's snapshots are not reachable through the same lookup.
  expect(await withUser({ sub: randomUUID() }, (db) => accountRecords(db, s.workspace))).toEqual([]);
  vi.unstubAllEnvs();
});
