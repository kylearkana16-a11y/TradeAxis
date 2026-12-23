import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields, toAccount, type AccountValues } from "@/lib/accounts/account-input";
import { realizedR, summarizeR } from "@/lib/finance/r-multiple";
import { accountsInScope, forAccounts } from "@/lib/finance/scope";
import type { ManualTradeInput } from "@/lib/trades/manual-trade";

type Accounts = typeof import("@/server/dal/accounts");
type Trading = typeof import("@/server/dal/trading");
const admin = new Client(inject("adminUrl"));
let accounts: Accounts;
let trading: Trading;
let listLedger: typeof import("@/server/dal/ledger").listLedger;
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
const TODAY = "2026-12-23";

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  // The restricted role of the running app, never the administrator.
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  accounts = await import("@/server/dal/accounts");
  trading = await import("@/server/dal/trading");
  ({ listLedger } = await import("@/server/dal/ledger"));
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
const input = (accountId: string, over: Partial<ManualTradeInput> = {}): ManualTradeInput => ({
  accountId, symbol: "XAUUSD", direction: "Buy", lots: "0.50", entryPrice: "2650.12345678", exitPrice: "2655.1", stopLoss: "", takeProfit: "",
  openedAt: "2026-12-22T09:00", closedAt: "2026-12-22T09:30", pnlBasis: "net", pnl: "245.00", commission: "", swap: "", otherFees: "",
  initialRisk: "50.00", plannedRr: "1:2", ...over,
});
const strategy = (name: string): import("@/server/dal/trading").StrategyFields => ({
  name, description: "", instruments: "XAUUSD", timeframe: "M15", rr: "", target: "Custom", maxTrades: "", risk: "", breakEven: "", entry: "", exit: "", session: "",
});
/**
 * A synthetic trade inserted by the test administrator (P2F-R): the app has no way to create one by hand, and imports and
 * synchronization come later. Without `external_key` and batch it is a historical manual record. Only this disposable database.
 */
async function seedTrade(workspace: string, account: string, over: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    id: randomUUID(), workspace_id: workspace, account_id: account, trading_day: "2026-12-22", opened_at: "2026-12-22T01:00:00Z",
    closed_at: "2026-12-22T01:30:00Z", source_timezone: "Asia/Manila", symbol: "XAUUSD", direction: "Buy", lots: "0.50",
    entry_price: "2650.12345678", exit_price: "2655.1", recorded_net: "245.00", initial_risk: "50.00", planned_rr: "2.00", ...over,
  };
  const keys = Object.keys(row);
  await admin.query(`INSERT INTO app.trades (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
  return row.id as string;
}
const journal = (over: Partial<import("@/server/dal/trading").JournalInput> = {}): import("@/server/dal/trading").JournalInput => ({
  strategyId: null, notes: "", lesson: "", improvements: "", initialRisk: "50.00", plannedRr: "1:2", plannedRisk: "", plannedReward: "", ...over,
});
const tradeRow = async (id: string) => (await admin.query("SELECT *, recorded_net::text AS net_text, lots::text AS lots_text, entry_price::text AS entry_text FROM app.trades WHERE id = $1", [id])).rows[0];
const auditOf = async (workspace: string, type: string) =>
  (await admin.query("SELECT action, changes FROM app.audit_events WHERE workspace_id = $1 AND entity_type = $2 ORDER BY created_at", [workspace, type])).rows;

describe("trade persistence", () => {
  test("no manual trade can be created: the data layer and the server actions have no create path (P2F-R)", async () => {
    expect(Object.keys(trading).filter((k) => /create|add|insert|record/i.test(k))).toEqual([]);
    const actions = (await import("node:fs")).readFileSync("src/server/actions/trading.ts", "utf8");
    expect(actions).not.toMatch(/export async function (create|add|insert|record)\w*Trade/i);
    expect(actions).not.toMatch(/\.trade\.(create|createMany|upsert)\(/);
    // A correction of a trade that does not exist is refused, never turned into a new trade.
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    await expect(trading.correctManualTrade(viewer, randomUUID(), input(account))).rejects.toMatchObject({ code: "missing" });
    await expect(trading.saveJournalEntry(viewer, randomUUID(), journal())).rejects.toMatchObject({ code: "missing" });
    expect((await admin.query("SELECT count(*)::int AS n FROM app.trades WHERE workspace_id = $1", [workspace])).rows[0].n).toBe(0);
  });

  test("a historical manual trade is read back exactly with its id, source and realized R", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const id = await seedTrade(workspace, account);
    const { trades } = await trading.listTrading(viewer);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ id, account, date: "2026-12-22", net: 245, fees: null, initialRisk: 50, plannedRr: 2, source: "Manual", closedAt: "2026-12-22T01:30:00.000Z" });
    expect(realizedR(trades[0])).toBeCloseTo(4.9, 10);
  });

  test("realized R uses the original monetary risk; a missing risk is N/A, never -1R", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    for (const net of ["150.00", "300.00", "-50.00", "-25.00", "-75.00", "0.00"]) await seedTrade(workspace, account, { recorded_net: net });
    await seedTrade(workspace, account, { recorded_net: "-40.00", initial_risk: null });
    const { trades } = await trading.listTrading(viewer);
    expect(trades.map(realizedR)).toEqual([3, 6, -1, -0.5, -1.5, 0, null]);
    expect(summarizeR(trades)).toMatchObject({ total: 6, covered: 6, count: 7 });
  });

  test("one Save Journal writes strategy, notes, lessons, improvements and risk together, and never an execution field", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const plan = await trading.saveStrategy(viewer, randomUUID(), strategy("SNR"), []);
    const id = await seedTrade(workspace, account, { initial_risk: null, planned_rr: null, commission: "7.00", swap: "-1.50" });
    const before = await tradeRow(id);
    const saved = await trading.saveJournalEntry(
      viewer, id, journal({ strategyId: plan.strategy.id, notes: "Clean break", lesson: "Wait for the retest", improvements: "Size down on news", initialRisk: "100.00", plannedRr: "1:3" }),
    );
    expect(saved.changed).toBe(true);
    expect(saved.trade).toMatchObject({ id, net: 245, initialRisk: 100, plannedRr: 3, strategyId: plan.strategy.id });
    expect(realizedR(saved.trade)).toBe(2.45);
    // A new request reads the same.
    const read = await trading.listTrading(viewer);
    expect(read.journal[id]).toEqual({ notes: "Clean break", lesson: "Wait for the retest", improvements: "Size down on news", images: [] });
    expect(read.trades[0]).toMatchObject({ id, strategyId: plan.strategy.id, initialRisk: 100 });
    // Execution values, id, creation time and source are untouched.
    const after = await tradeRow(id);
    for (const column of ["id", "created_at", "account_id", "symbol", "direction", "net_text", "lots_text", "entry_text", "exit_price", "commission", "swap", "closed_at", "corrected_net", "external_key"]) {
      expect([column, after[column]]).toEqual([column, before[column]]);
    }
    const actions = (await admin.query("SELECT action, changes FROM app.audit_events WHERE workspace_id = $1 AND entity_type IN ('trade', 'journal_entry')", [workspace])).rows;
    expect(actions.map((a) => a.action).sort()).toEqual(["journal_entry.created", "trade.risk_updated", "trade.strategy_changed"]);
    expect(JSON.stringify(actions)).not.toContain("Clean break");
    // The same values again: nothing changes and nothing is audited.
    const audits = async () => (await admin.query("SELECT count(*)::int AS n FROM app.audit_events WHERE workspace_id = $1", [workspace])).rows[0].n;
    const counted = await audits();
    const again = await trading.saveJournalEntry(
      viewer, id, journal({ strategyId: plan.strategy.id, notes: "Clean break", lesson: "Wait for the retest", improvements: "Size down on news", initialRisk: "100.00", plannedRr: "1:3" }),
    );
    expect(again.changed).toBe(false);
    expect(await audits()).toBe(counted);
  });

  test("an invalid journal save changes nothing at all", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const id = await seedTrade(workspace, account);
    await expect(trading.saveJournalEntry(viewer, id, journal({ notes: "kept?", initialRisk: "-5" }))).rejects.toMatchObject({ code: "invalid" });
    await expect(trading.saveJournalEntry(viewer, id, journal({ notes: "kept?", strategyId: randomUUID() }))).rejects.toMatchObject({ code: "invalid" });
    await expect(trading.saveJournalEntry(viewer, id, journal({ lesson: "x".repeat(20_001) }))).rejects.toMatchObject({ code: "invalid" });
    expect((await trading.listTrading(viewer)).journal).toEqual({});
    expect((await tradeRow(id)).initial_risk).toBe("50.00");
  });

  test("a correction keeps the id, creation time, journal and strategy, and is audited by field name", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const plan = await trading.saveStrategy(viewer, randomUUID(), strategy("SNR"), []);
    const id = await seedTrade(workspace, account, { strategy_id: plan.strategy.id });
    await trading.saveJournalEntry(viewer, id, journal({ strategyId: plan.strategy.id, notes: "Clean break", lesson: "Wait for the retest" }));
    const before = await tradeRow(id);
    const { trade, changed } = await trading.correctManualTrade(viewer, id, input(account, { pnl: "240.00", exitPrice: "2655.00" }));
    expect(changed).toBe(true);
    expect(trade).toMatchObject({ id, net: 240, strategyId: plan.strategy.id });
    const after = await tradeRow(id);
    expect(after.created_at).toEqual(before.created_at);
    expect(after.workspace_id).toBe(workspace);
    expect((await trading.listTrading(viewer)).journal[id]).toEqual({ notes: "Clean break", lesson: "Wait for the retest", improvements: "", images: [] });
    const corrected = (await auditOf(workspace, "trade")).find((a) => a.action === "trade.corrected");
    expect(corrected.changes.fields.sort()).toEqual(["exitPrice", "recordedNet"]);
    expect(JSON.stringify(corrected.changes)).not.toContain("240");
    // Same values again: nothing changes and nothing is audited.
    expect((await trading.correctManualTrade(viewer, id, input(account, { pnl: "240.00", exitPrice: "2655.00" }))).changed).toBe(false);
  });

  test("an imported trade keeps its broker values: only the audited net correction changes its result", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const id = await seedTrade(workspace, account, { external_key: "DEAL-1", symbol: "EURUSD", direction: "Sell", recorded_net: "12.00", initial_risk: null });
    expect((await trading.listTrading(viewer)).trades[0]).toMatchObject({ id, source: "Sync", net: 12 });
    await expect(trading.correctManualTrade(viewer, id, input(account))).rejects.toMatchObject({ code: "invalid" });
    // Journal saving never corrects a result, and keeps an earlier correction.
    const { trade } = await trading.correctTradeNet(viewer, id, "10.00");
    expect(trade).toMatchObject({ net: 10, recordedNet: 12 });
    const saved = await trading.saveJournalEntry(viewer, id, journal({ initialRisk: "5.00", plannedRr: "" }));
    expect(saved.trade).toMatchObject({ net: 10, recordedNet: 12, initialRisk: 5 });
    expect(realizedR(saved.trade)).toBe(2);
    expect((await trading.correctTradeNet(viewer, id, "12.00")).trade).toMatchObject({ net: 12 });
    expect((await tradeRow(id)).corrected_net).toBeNull();
    await expect(trading.correctTradeNet(viewer, id, "1.234")).rejects.toMatchObject({ code: "invalid" });
    const manual = await seedTrade(workspace, account);
    await expect(trading.correctTradeNet(viewer, manual, "1.00")).rejects.toMatchObject({ code: "invalid" });
  });

  test("removal hides the trade and keeps the row and its journal", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const id = await seedTrade(workspace, account);
    await trading.saveJournalEntry(viewer, id, journal({ notes: "kept" }));
    await expect(trading.removeTrade(viewer, id, "remove")).rejects.toMatchObject({ code: "invalid" });
    await trading.removeTrade(viewer, id, "REMOVE XAUUSD");
    expect((await trading.listTrading(viewer)).trades).toHaveLength(0);
    expect((await tradeRow(id)).voided_at).not.toBeNull();
    expect((await admin.query("SELECT notes FROM app.journal_entries WHERE trade_id = $1", [id])).rows).toEqual([{ notes: "kept" }]);
    await expect(trading.saveJournalEntry(viewer, id, journal({ notes: "x" }))).rejects.toMatchObject({ code: "missing" });
  });

  test("a correction of an archived account's historical trade keeps its account; invalid input is refused", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const id = await seedTrade(workspace, account);
    await expect(trading.correctManualTrade(viewer, id, input(account, { pnl: "1.234" }))).rejects.toMatchObject({ code: "invalid" });
    await accounts.setAccountArchived(viewer, account, true);
    expect((await trading.correctManualTrade(viewer, id, input(account, { pnl: "200.00" }))).trade).toMatchObject({ net: 200, account });
  });
});

describe("strategies and plans", () => {
  test("create, edit, unique names, archive and restore keep attribution and figures", async () => {
    const { viewer, workspace } = await newUser();
    const a = await addAccount(viewer);
    const id = randomUUID();
    const created = await trading.saveStrategy(viewer, id, strategy("CRT"), [a]);
    await trading.saveStrategy(viewer, id, strategy("CRT"), [a]);
    expect((await admin.query("SELECT count(*)::int AS n FROM app.strategies WHERE workspace_id = $1", [workspace])).rows[0].n).toBe(1);
    expect(created.assignments).toEqual({ [a]: [id] });
    await expect(trading.saveStrategy(viewer, randomUUID(), strategy("crt"), [])).rejects.toMatchObject({ code: "duplicate" });
    await expect(trading.saveStrategy(viewer, randomUUID(), strategy("Unassigned"), [])).rejects.toMatchObject({ code: "duplicate" });
    // A custom name is allowed.
    await trading.saveStrategy(viewer, randomUUID(), strategy("London open fade v2"), []);

    const t = await seedTrade(workspace, a, { strategy_id: id });
    await trading.setStrategyArchived(viewer, id, true);
    const archived = await trading.listTrading(viewer);
    expect(archived.strategies.find((s) => s.id === id)?.archivedAt).toBeTruthy();
    expect(archived.trades[0].strategyId).toBe(id);
    expect(archived.assignments[a]).toEqual([id]);
    // No other trade may be tagged with it; the tagged one keeps it.
    const other = await seedTrade(workspace, a);
    await expect(trading.saveJournalEntry(viewer, other, journal({ strategyId: id }))).rejects.toMatchObject({ code: "invalid" });
    expect((await trading.saveJournalEntry(viewer, t, journal({ strategyId: id }))).changed).toBe(false);
    // The name stays reserved.
    await expect(trading.saveStrategy(viewer, randomUUID(), strategy("CRT"), [])).rejects.toMatchObject({ code: "duplicate" });
    await trading.setStrategyArchived(viewer, id, false);
    expect((await trading.listTrading(viewer)).strategies.find((s) => s.id === id)?.archivedAt).toBeUndefined();
    expect((await auditOf(workspace, "strategy")).map((e) => e.action)).toEqual(["strategy.created", "strategy.updated", "strategy.created", "strategy.archived", "strategy.restored"]);
  });

  test("several strategies per account, one strategy on several accounts; plans never tag trades and removing one keeps attribution", async () => {
    const { viewer, workspace } = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer, { label: "Beta 100K" })];
    const [snr, breakout] = [randomUUID(), randomUUID()];
    await trading.saveStrategy(viewer, snr, strategy("SNR"), [a, b]);
    await trading.saveStrategy(viewer, breakout, strategy("Breakout"), []);
    const plans = await trading.assignAccountStrategies(viewer, a, [snr, breakout]);
    expect(plans.assignments[a]?.sort()).toEqual([snr, breakout].sort());
    expect(plans.assignments[b]).toEqual([snr]);

    const untagged = await seedTrade(workspace, a);
    expect((await trading.listTrading(viewer)).trades[0].strategyId).toBeNull();
    await trading.saveJournalEntry(viewer, untagged, journal({ strategyId: breakout }));
    await trading.assignAccountStrategies(viewer, a, [snr]);
    const after = await trading.listTrading(viewer);
    expect(after.trades[0].strategyId).toBe(breakout);
    expect(after.assignments[a]).toEqual([snr]);
    await trading.saveJournalEntry(viewer, untagged, journal({ strategyId: null }));
    expect((await trading.listTrading(viewer)).trades[0].strategyId).toBeNull();
  });
});

describe("environments and the financial ledger", () => {
  test("demo trades persist, stay out of real scope, and no trade writes a ledger record", async () => {
    const { viewer, workspace } = await newUser();
    const real = await addAccount(viewer);
    const demo = await addAccount(viewer, { environment: "demo", stage: "Free Trial" });
    await seedTrade(workspace, real, { recorded_net: "100.00" });
    await seedTrade(workspace, demo, { recorded_net: "900.00" });
    // A journal save on a demo trade changes no figure and writes no cash.
    await trading.saveJournalEntry(viewer, (await trading.listTrading(viewer)).trades[1].id, journal({ notes: "demo" }));
    const { trades } = await trading.listTrading(viewer);
    const list = (await accounts.listAccountData(viewer)).accounts.map(toAccount);
    const net = (env?: "real" | "demo" | "all") => forAccounts(trades, accountsInScope(list, "all", env)).reduce((s, t) => s + t.net, 0);
    expect([net(), net("demo"), net("all")]).toEqual([100, 900, 1000]);
    expect(forAccounts(trades, accountsInScope(list, demo)).map((t) => t.net)).toEqual([900]);
    expect((await listLedger(viewer)).cash).toHaveLength(0);
  });
});

describe("workspace isolation", () => {
  test("another user can neither read, change, tag, plan nor link across workspaces", async () => {
    const owner = await newUser();
    const other = await newUser();
    const account = await addAccount(owner.viewer);
    const otherAccount = await addAccount(other.viewer);
    const trade = await seedTrade(owner.workspace, account);
    const plan = randomUUID();
    await trading.saveStrategy(owner.viewer, plan, strategy("SNR"), [account]);
    await trading.saveJournalEntry(owner.viewer, trade, journal({ notes: "private" }));

    expect(await trading.listTrading(other.viewer)).toEqual({ trades: [], strategies: [], assignments: {}, journal: {} });
    const own = await seedTrade(other.workspace, otherAccount);
    await expect(trading.saveJournalEntry(other.viewer, own, journal({ strategyId: plan }))).rejects.toMatchObject({ code: "invalid" });
    for (const attempt of [
      () => trading.correctManualTrade(other.viewer, trade, input(otherAccount)),
      () => trading.saveJournalEntry(other.viewer, trade, journal({ notes: "x" })),
      () => trading.correctTradeNet(other.viewer, trade, "1.00"),
      () => trading.removeTrade(other.viewer, trade, "REMOVE XAUUSD"),
      () => trading.setStrategyArchived(other.viewer, plan, true),
      () => trading.assignAccountStrategies(other.viewer, account, []),
    ]) await expect(attempt()).rejects.toMatchObject({ code: "missing" });
    await expect(trading.saveStrategy(other.viewer, plan, strategy("Taken"), [])).rejects.toMatchObject({ code: "duplicate" });
    await expect(trading.saveStrategy(other.viewer, randomUUID(), strategy("Mine"), [account])).rejects.toMatchObject({ code: "invalid" });
    await expect(trading.assignAccountStrategies(other.viewer, otherAccount, [plan])).rejects.toMatchObject({ code: "invalid" });

    const kept = await trading.listTrading(owner.viewer);
    expect(kept.trades[0]).toMatchObject({ id: trade, net: 245 });
    expect(kept.journal[trade].notes).toBe("private");
    expect(kept.assignments).toEqual({ [account]: [plan] });
  });

  test("the restricted role keeps RLS and cannot alter the audit history", async () => {
    const { rows } = await admin.query(
      "SELECT c.relrowsecurity AS rls, count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'app' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations' GROUP BY 1",
    );
    expect(rows).toEqual([{ rls: true, n: 22 }]);
    const grants = await admin.query(
      "SELECT privilege_type FROM information_schema.role_table_grants WHERE grantee = 'tradeaxis_app' AND table_schema = 'app' AND table_name = 'audit_events' ORDER BY 1",
    );
    expect(grants.rows.map((r) => r.privilege_type)).toEqual(["INSERT", "SELECT"]);
    const role = await admin.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'tradeaxis_app'");
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });
});
