import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields, parseFirmFields, type AccountValues } from "@/lib/accounts/account-input";
import { insert } from "./seed";

type Dal = typeof import("@/server/dal/accounts");
const admin = new Client(inject("adminUrl"));
let dal: Dal;
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  // The restricted role of the running app, never the administrator.
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  dal = await import("@/server/dal/accounts");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  await admin.connect();
});
afterAll(() => admin.end());

const ZERO = { trades: 0, financialRecords: 0, certificates: 0, journalRecords: 0, goals: 0, generalExpenses: 0 };

const values = (raw: Record<string, string> = {}): AccountValues => {
  const parsed = parseAccountFields(
    {
      type: "Prop Evaluation", provider: "Alpha Capital", label: "Alpha 50K", login: String(Math.floor(Math.random() * 1e9)), server: "Alpha-Live",
      status: "Created", size: "50000", openedOn: "2026-12-20", openingBalance: "", ...raw,
    },
    "2026-12-23",
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.value;
};
const firm = (name: string, code = "") => {
  const parsed = parseFirmFields({ name, code });
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.value;
};

/** A signed-in user with an empty personal workspace, made the way the app makes it. */
async function newUser() {
  const viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  return { viewer, workspace: workspace.id };
}
const create = (viewer: { sub: string }, v = values()) => dal.createAccount(viewer, v, firmKey(v.providerName));
const count = async (table: string, where: string, value: string) =>
  (await admin.query(`SELECT count(*)::int AS n FROM app.${table} WHERE ${where} = $1`, [value])).rows[0].n;

describe("accounts", () => {
  test("run as the restricted app role, which cannot bypass row level security", async () => {
    const { rows } = await admin.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'tradeaxis_app'");
    expect(rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
    expect(new URL(inject("appUrl")).username).toBe("tradeaxis_app");
  });

  test("a new workspace starts with no firm, account or connection", async () => {
    const { viewer } = await newUser();
    expect(await dal.listAccountData(viewer)).toEqual({ firms: [], accounts: [] });
  });

  test("create saves the account, its firm and a manual connection, and nothing financial", async () => {
    const { viewer, workspace } = await newUser();
    const { account, firms } = await create(viewer);
    expect(account).toMatchObject({
      providerName: "Alpha Capital", type: "Prop Evaluation", status: "Created", size: "50000.00", openedOn: "2026-12-20",
      openingBalance: null, archivedOn: null, connection: { method: "manual", status: "never" }, code: "AC",
    });
    expect(firms).toEqual([{ id: account.propFirmId, name: "Alpha Capital", code: "AC" }]);
    for (const table of ["trades", "ledger_entries", "account_snapshots", "payout_settlements", "sync_runs"]) {
      expect(await count(table, "workspace_id", workspace), table).toBe(0);
    }
    const audit = await admin.query("SELECT action, changes FROM app.audit_events WHERE workspace_id = $1 ORDER BY created_at", [workspace]);
    expect(audit.rows.map((r) => r.action)).toEqual(["prop_firm.created", "account.created"]);
    expect(JSON.stringify(audit.rows)).not.toContain("50000");
  });

  test("amounts make the round trip exactly, at the largest size the column holds", async () => {
    const { viewer } = await newUser();
    const big = values({ size: "123456789012345678.99" });
    const live = values({ type: "Personal Live", provider: "Broker", openingBalance: "0.07" });
    expect((await create(viewer, big)).account.size).toBe("123456789012345678.99");
    const saved = (await create(viewer, live)).account;
    expect(saved).toMatchObject({ size: null, openingBalance: "0.07", propFirmId: null, code: "MT5" });
    const { accounts } = await dal.listAccountData(viewer);
    expect(accounts.map((a) => a.size)).toEqual(["123456789012345678.99", null]);
  });

  test("the same login on the same server, in any letter case, is refused", async () => {
    const { viewer } = await newUser();
    const first = values({ login: "555", server: "Alpha-Live" });
    await create(viewer, first);
    await expect(create(viewer, values({ login: "555", server: "ALPHA-live" }))).rejects.toMatchObject({ code: "duplicate" });
    expect((await dal.listAccountData(viewer)).accounts).toHaveLength(1);
  });

  test("an edit keeps the id; a new firm name moves the account to that firm; prop never becomes live", async () => {
    const { viewer } = await newUser();
    const { account } = await create(viewer);
    const moved = values({ provider: "beta  funding", label: "Renamed", login: account.login, status: "Breached", type: "Prop Funded", size: "100000.5" });
    const { account: after, firms } = await dal.updateAccount(viewer, account.id, moved, firmKey(moved.providerName));
    expect(after).toMatchObject({ id: account.id, label: "Renamed", status: "Breached", type: "Prop Funded", size: "100000.50", providerName: "beta funding" });
    expect(after.propFirmId).not.toBe(account.propFirmId);
    expect(firms.map((f) => f.name)).toEqual(["beta funding"]);
    // A breached account is history, not a deleted one.
    expect((await dal.listAccountData(viewer)).accounts.map((a) => a.id)).toEqual([account.id]);
    const live = values({ type: "Personal Live", login: account.login });
    await expect(dal.updateAccount(viewer, account.id, live, firmKey(live.providerName))).rejects.toMatchObject({ code: "invalid" });
  });

  test("a firm name in another letter case joins the saved firm", async () => {
    const { viewer } = await newUser();
    const a = await create(viewer, values({ provider: "Alpha Capital" }));
    const b = await create(viewer, values({ provider: "ALPHA   capital" }));
    expect(b.account.propFirmId).toBe(a.account.propFirmId);
    expect(b.account.providerName).toBe("Alpha Capital");
    expect(b.firms).toEqual([]);
    expect((await dal.listAccountData(viewer)).firms).toHaveLength(1);
  });

  test("demo and Free Trial persist on the same row; reclassifying keeps the id, the firm and the manual connection", async () => {
    const { viewer, workspace } = await newUser();
    const { account } = await create(viewer);
    expect(account).toMatchObject({ environment: "real", stage: null, connection: { method: "manual", status: "never", lastSuccessAt: null } });
    const trial = values({ login: account.login, environment: "demo", stage: "Free Trial" });
    const { account: after } = await dal.updateAccount(viewer, account.id, trial, firmKey(trial.providerName));
    expect(after).toMatchObject({ id: account.id, propFirmId: account.propFirmId, environment: "demo", stage: "Free Trial", status: "Created" });
    const [listed] = (await dal.listAccountData(viewer)).accounts;
    expect(listed).toMatchObject({ id: account.id, environment: "demo", stage: "Free Trial", connection: { method: "manual", status: "never", lastSuccessAt: null } });
    expect(await count("accounts", "workspace_id", workspace)).toBe(1);
    expect(await count("account_connections", "account_id", account.id)).toBe(1);
    expect(await count("account_snapshots", "account_id", account.id)).toBe(0);
    const { rows } = await admin.query("SELECT changes FROM app.audit_events WHERE entity_id = $1 AND action = 'account.updated'", [account.id]);
    expect(rows[0].changes.fields.sort()).toEqual(["environment", "stage"]);
  });

  test("the database refuses a Free Trial that is not a demo evaluation, and an unknown environment", async () => {
    const { viewer } = await newUser();
    const { account } = await create(viewer, values({ environment: "demo", stage: "Free Trial" }));
    const bad = [
      ["environment = 'real'", "accounts_stage_check"],
      ["type = 'Prop Funded'", "accounts_stage_check"],
      ["environment = 'paper'", "accounts_environment_check"],
    ];
    for (const [set, constraint] of bad) {
      await expect(admin.query(`UPDATE app.accounts SET ${set} WHERE id = $1`, [account.id])).rejects.toMatchObject({ constraint });
    }
  });

  test("archive and restore keep the account, its firm and its records", async () => {
    const { viewer, workspace } = await newUser();
    const { account } = await create(viewer);
    await insert(admin, "trades", { workspace_id: workspace, account_id: account.id, trading_day: "2026-12-21", symbol: "XAUUSD", direction: "Buy", recorded_net: "10.25" });
    const archived = await dal.setAccountArchived(viewer, account.id, true);
    expect(archived.archivedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(archived.propFirmId).toBe(account.propFirmId);
    expect(await count("trades", "account_id", account.id)).toBe(1);
    expect((await dal.setAccountArchived(viewer, account.id, false)).archivedOn).toBeNull();
  });
});

describe("permanent deletion", () => {
  async function linked() {
    const user = await newUser();
    const { account } = await create(user.viewer);
    const ws = { workspace_id: user.workspace };
    const trade = randomUUID();
    await insert(admin, "trades", { id: trade, ...ws, account_id: account.id, trading_day: "2026-12-21", symbol: "EURUSD", direction: "Sell", recorded_net: "-4.10" });
    await insert(admin, "journal_entries", { ...ws, trade_id: trade, notes: "n" });
    await insert(admin, "ledger_entries", { ...ws, account_id: account.id, group: "expense", kind: "Evaluation fee", amount: "149.00", entry_date: "2026-12-20", status: "Paid", source: "manual" });
    const general = randomUUID();
    await insert(admin, "ledger_entries", { id: general, ...ws, account_id: account.id, group: "overhead", kind: "Software", amount: "20.00", entry_date: "2026-12-20", status: "Paid", source: "manual" });
    return { ...user, account, general, counts: { ...ZERO, trades: 1, financialRecords: 1, journalRecords: 1, generalExpenses: 1 } };
  }

  test("the preview counts the linked records and names the exact text", async () => {
    const { viewer, account, counts } = await linked();
    expect(await dal.accountDeletionPreview(viewer, account.id)).toEqual({ phrase: `DELETE ${account.label}`, counts });
  });

  test("a wrong text or changed counts delete nothing", async () => {
    const { viewer, account, counts } = await linked();
    await expect(dal.deleteAccount(viewer, account.id, "DELETE something else", counts)).rejects.toMatchObject({ code: "changed" });
    await expect(dal.deleteAccount(viewer, account.id, `DELETE ${account.label}`, { ...counts, trades: 0 })).rejects.toMatchObject({ code: "changed" });
    expect(await count("accounts", "id", account.id)).toBe(1);
    expect(await count("trades", "account_id", account.id)).toBe(1);
  });

  test("removes the account and what only it owns; keeps the general expense, the firm and other accounts", async () => {
    const { viewer, workspace, account, general, counts } = await linked();
    const other = await create(viewer);
    await dal.deleteAccount(viewer, account.id, `DELETE ${account.label}`, counts);
    for (const table of ["accounts", "account_connections"]) expect(await count(table, table === "accounts" ? "id" : "account_id", account.id), table).toBe(0);
    expect(await count("trades", "workspace_id", workspace)).toBe(0);
    expect(await count("journal_entries", "workspace_id", workspace)).toBe(0);
    expect((await admin.query("SELECT account_id FROM app.ledger_entries WHERE workspace_id = $1", [workspace])).rows).toEqual([{ account_id: null }]);
    expect(await count("ledger_entries", "id", general)).toBe(1);
    expect(await count("prop_firms", "id", account.propFirmId!)).toBe(1);
    expect(await count("accounts", "id", other.account.id)).toBe(1);
    const { rows } = await admin.query("SELECT changes FROM app.audit_events WHERE entity_id = $1 AND action = 'account.deleted'", [account.id]);
    expect(rows).toEqual([{ changes: { counts } }]);
  });

  test("a failure inside the transaction leaves everything as it was", async () => {
    const { viewer, account, general, counts } = await linked();
    await admin.query(`CREATE OR REPLACE FUNCTION app.test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF OLD.id = '${account.id}' THEN RAISE EXCEPTION 'refused for the test'; END IF; RETURN OLD; END $$`);
    await admin.query("CREATE TRIGGER test_refuse BEFORE DELETE ON app.accounts FOR EACH ROW EXECUTE FUNCTION app.test_refuse()");
    try {
      await expect(dal.deleteAccount(viewer, account.id, `DELETE ${account.label}`, counts)).rejects.toThrow();
    } finally {
      await admin.query("DROP TRIGGER test_refuse ON app.accounts; DROP FUNCTION app.test_refuse()");
    }
    expect(await count("accounts", "id", account.id)).toBe(1);
    expect(await count("ledger_entries", "account_id", account.id)).toBe(2);
    expect((await admin.query("SELECT account_id FROM app.ledger_entries WHERE id = $1", [general])).rows).toEqual([{ account_id: account.id }]);
    expect(await count("audit_events", "entity_id", account.id)).toBe(1);
  });
});

describe("prop firms", () => {
  test("create, duplicate names in any case refused, rename carries to the accounts", async () => {
    const { viewer } = await newUser();
    const { firm: made } = await dal.createFirm(viewer, firm("Gamma Prop", "gp"));
    expect(made).toMatchObject({ name: "Gamma Prop", code: "GP" });
    await expect(dal.createFirm(viewer, firm("gamma  PROP"))).rejects.toMatchObject({ code: "duplicate" });
    const { account } = await create(viewer, values({ provider: "Gamma Prop" }));
    expect(account).toMatchObject({ propFirmId: made.id, code: "GP" });
    const renamed = await dal.updateFirm(viewer, made.id, firm("Gamma Capital", "GC"));
    expect(renamed.accounts).toEqual([expect.objectContaining({ id: account.id, providerName: "Gamma Capital", broker: "Gamma Capital", code: "GC" })]);
    await dal.createFirm(viewer, firm("Delta"));
    await expect(dal.updateFirm(viewer, made.id, firm("DELTA"))).rejects.toMatchObject({ code: "duplicate" });
  });

  test("a firm with accounts, archived ones included, is never deleted; an empty one is", async () => {
    const { viewer } = await newUser();
    const { account } = await create(viewer, values({ provider: "Epsilon" }));
    await dal.setAccountArchived(viewer, account.id, true);
    await expect(dal.deleteFirm(viewer, account.propFirmId!)).rejects.toMatchObject({ code: "dependent" });
    expect(await count("accounts", "id", account.id)).toBe(1);
    const { firm: empty } = await dal.createFirm(viewer, firm("Zeta"));
    await dal.deleteFirm(viewer, empty.id);
    expect(await count("prop_firms", "id", empty.id)).toBe(0);
  });
});

describe("another user", () => {
  test("can neither read, change, archive, delete nor link to the owner's records", async () => {
    const owner = await newUser();
    const other = await newUser();
    const { account } = await create(owner.viewer);
    const firmId = account.propFirmId!;
    expect(await dal.listAccountData(other.viewer)).toEqual({ firms: [], accounts: [] });
    const edit = values({ login: account.login });
    await expect(dal.updateAccount(other.viewer, account.id, edit, firmKey(edit.providerName))).rejects.toMatchObject({ code: "missing" });
    await expect(dal.setAccountArchived(other.viewer, account.id, true)).rejects.toMatchObject({ code: "missing" });
    await expect(dal.accountDeletionPreview(other.viewer, account.id)).rejects.toMatchObject({ code: "missing" });
    await expect(dal.deleteAccount(other.viewer, account.id, `DELETE ${account.label}`, ZERO)).rejects.toMatchObject({ code: "missing" });
    await expect(dal.updateFirm(other.viewer, firmId, firm("Taken"))).rejects.toMatchObject({ code: "missing" });
    await expect(dal.deleteFirm(other.viewer, firmId)).rejects.toMatchObject({ code: "missing" });
    // The same firm name in the other workspace is a firm of its own.
    expect((await create(other.viewer, values({ provider: "Alpha Capital" }))).account.propFirmId).not.toBe(firmId);
    // Even written directly as the app role, a link into the owner's workspace is refused by the composite key.
    const app = new Client(inject("appUrl"));
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: other.viewer.sub })]);
      await expect(
        app.query(
          `INSERT INTO app.accounts (workspace_id, prop_firm_id, provider_name, label, type, status, size, login, server, server_key)
           VALUES ($1, $2, 'x', 'x', 'Prop Funded', 'Active', 1, '9', 's', 's')`,
          [other.workspace, firmId],
        ),
      ).rejects.toMatchObject({ code: "23503" });
    } finally {
      await app.query("ROLLBACK");
      await app.end();
    }
    expect(await count("accounts", "id", account.id)).toBe(1);
    expect(await count("accounts", "workspace_id", owner.workspace)).toBe(1);
  });

  test("a user without a workspace session sees nothing", async () => {
    await expect(dal.listAccountData({ sub: randomUUID() })).rejects.toMatchObject({ code: "missing" });
  });
});
