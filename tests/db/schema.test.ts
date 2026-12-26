import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, expect, inject, test } from "vitest";

const db = new Client(inject("adminUrl"));
beforeAll(() => db.connect());
afterAll(() => db.end());

const list = async (sql: string) => (await db.query({ text: sql, rowMode: "array" })).rows.map((r: unknown[]) => r.join(" "));

const TABLES = [
  "account_connections", "account_deletions", "account_snapshots", "account_symbols", "accounts", "audit_events", "certificates", "connector_devices", "exchange_rates", "files", "goals",
  "import_batches", "import_rows", "journal_entries", "journal_images", "ledger_entries", "live_pictures", "live_rooms", "live_watchers", "open_positions", "payout_settlements", "pending_orders",
  "prop_firms", "rate_limits", "strategies", "strategy_accounts", "strategy_images", "sync_runs", "trade_captures", "trade_deals", "trades", "trading_events",
  "usage_limits", "usage_slots", "user_consents", "user_profiles", "user_sessions", "workspaces",
];
/** P2K.4: no policy and no grant at all; only the functions behind rate-limit.ts and live-shared.ts (P2K.7) reach them. */
const UNREACHABLE = ["account_deletions", "live_pictures", "live_rooms", "live_watchers", "rate_limits", "usage_slots"];

test("holds exactly the approved tables and one migration history", async () => {
  const names = await list("SELECT tablename FROM pg_tables WHERE schemaname = 'app' AND tablename <> '_prisma_migrations'");
  expect(names.sort()).toEqual([...TABLES].sort());
  expect(await list("SELECT schemaname FROM pg_tables WHERE tablename = '_prisma_migrations'")).toEqual(["app"]);
  expect(await list("SELECT count(*) FROM app._prisma_migrations WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL")).toEqual(["0"]);
});

test("the applied migrations equal the Prisma schema", () => {
  const args = ["migrate", "diff", "--from-config-datasource", "--to-schema=prisma/schema.prisma", "--exit-code"];
  const run = () =>
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], {
      env: { ...process.env, DIRECT_URL: inject("adminUrl") },
      stdio: "pipe",
    });
  expect(run).not.toThrow();
}, 30_000);

test("every table has row level security and the expected policies", async () => {
  expect(await list("SELECT relname FROM pg_class WHERE relnamespace = 'app'::regnamespace AND relkind = 'r' AND NOT relrowsecurity"))
    .toEqual(["_prisma_migrations"]);
  const policies = await list("SELECT tablename, string_agg(cmd, ',' ORDER BY cmd) FROM pg_policies WHERE schemaname = 'app' GROUP BY 1");
  const special: Record<string, string> = { audit_events: "INSERT,SELECT", trading_events: "INSERT,SELECT", usage_limits: "SELECT", user_consents: "INSERT,SELECT", user_sessions: "SELECT", exchange_rates: "INSERT,SELECT,UPDATE", user_profiles: "INSERT,SELECT,UPDATE", workspaces: "INSERT,SELECT,UPDATE" };
  expect(policies.sort()).toEqual(TABLES.filter((t) => !UNREACHABLE.includes(t)).map((t) => `${t} ${special[t] ?? "DELETE,INSERT,SELECT,UPDATE"}`).sort());
  expect(await list("SELECT DISTINCT roles::text FROM pg_policies WHERE schemaname = 'app'")).toEqual(["{tradeaxis_app}"]);
});

test("only the restricted role reaches the schema, and it cannot bypass security", async () => {
  // The catalogs, unlike information_schema, also show grants to PUBLIC and to roles this user does not belong to.
  const grantees = await list(`
    SELECT DISTINCT CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END FROM (
      SELECT relacl AS acl, relowner AS owner FROM pg_class WHERE relnamespace = 'app'::regnamespace
      UNION ALL SELECT attacl, relowner FROM pg_attribute JOIN pg_class ON pg_class.oid = attrelid WHERE relnamespace = 'app'::regnamespace
      UNION ALL SELECT coalesce(proacl, acldefault('f', proowner)), proowner FROM pg_proc WHERE pronamespace = 'app'::regnamespace
      UNION ALL SELECT nspacl, nspowner FROM pg_namespace WHERE nspname = 'app'
    ) x, aclexplode(x.acl) a WHERE a.grantee <> x.owner`);
  expect(grantees).toEqual(["tradeaxis_app"]);
  expect(await list("SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'tradeaxis_app'"))
    .toEqual(["false false false false"]);
  expect(await list("SELECT count(*) FROM pg_auth_members WHERE member = 'tradeaxis_app'::regrole")).toEqual(["0"]);
  expect(await list("SELECT has_table_privilege('tradeaxis_app', 'app._prisma_migrations', 'SELECT')")).toEqual(["false"]);
});

test("financial columns are exact decimals", async () => {
  const columns = "FROM information_schema.columns WHERE table_schema = 'app' AND table_name <> '_prisma_migrations'";
  expect(await list(`SELECT table_name, column_name ${columns} AND data_type IN ('real', 'double precision', 'money')`)).toEqual([]);
  const types = await list(`SELECT table_name, column_name, numeric_precision, numeric_scale ${columns}
    AND column_name IN ('amount', 'balance', 'recorded_net', 'initial_risk', 'planned_rr', 'lots', 'profit', 'entry_price', 'deductible_amount', 'rate')`);
  expect(types.sort()).toEqual([
    "account_snapshots balance 20 2", "exchange_rates rate 20 10", "ledger_entries amount 20 2", "ledger_entries deductible_amount 20 2", "open_positions profit 20 2", "payout_settlements amount 20 2",
    "trade_deals profit 20 8", "trades entry_price 20 8", "trades initial_risk 20 2",
    "trades lots 18 8", "trades planned_rr 6 2", "trades recorded_net 20 2",
  ]);
  expect(await list(`SELECT DISTINCT data_type ${columns} AND data_type LIKE 'timestamp%'`)).toEqual(["timestamp with time zone"]);
});

test("every link between workspace records carries the workspace, and every foreign key has an index", async () => {
  const keys = "SELECT conname FROM pg_constraint f WHERE contype = 'f' AND connamespace = 'app'::regnamespace";
  expect(await list(`${keys} AND confrelid NOT IN ('app.workspaces'::regclass, 'app.user_profiles'::regclass)
    AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = f.conrelid AND attnum = ANY (f.conkey) AND attname = 'workspace_id')`))
    // The photo of a profile. Its policy covers it, see isolation.test.ts.
    .toEqual(["user_profiles_photo_file_id_fkey"]);
  // Covered: an index starts with the linked column, or with the workspace followed by the linked column.
  expect(await list(`${keys} AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = f.conrelid
    AND (i.indkey[0] = f.conkey[cardinality(f.conkey)] OR (i.indkey[0] = f.conkey[1] AND i.indkey[1] = f.conkey[2])))`)).toEqual([]);
});
