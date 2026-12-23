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
const tradeRow = async (id: string) => (await admin.query("SELECT *, recorded_net::text AS net_text, lots::text AS lots_text, entry_price::text AS entry_text FROM app.trades WHERE id = $1", [id])).rows[0];
const auditOf = async (workspace: string, type: string) =>
  (await admin.query("SELECT action, changes FROM app.audit_events WHERE workspace_id = $1 AND entity_type = $2 ORDER BY created_at", [workspace, type])).rows;

describe("trade persistence", () => {
  test("a manual trade is saved exactly, read back in a new request, and repeated submissions save it once", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const id = randomUUID();
    const first = await trading.createManualTrade(viewer, id, input(account), null);
    const again = await trading.createManualTrade(viewer, id, input(account), null);
    expect([first.repeated, again.repeated]).toEqual([false, true]);
    const row = await tradeRow(id);
    expect(row).toMatchObject({ workspace_id: workspace, account_id: account, external_key: null, ticket: null, import_batch_id: null, strategy_id: null });
    expect([row.net_text, row.lots_text, row.entry_text]).toEqual(["245.00", "0.50000000", "2650.12345678"]);
    expect([row.commission, row.swap, row.fees, row.stop_loss]).toEqual([null, null, null, null]);

    const { trades } = await trading.listTrading(viewer);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ id, account, date: "2026-12-22", net: 245, fees: null, initialRisk: 50, plannedRr: 2, source: "Manual", closedAt: "2026-12-22T01:30:00.000Z" });
    expect(realizedR(trades[0])).toBeCloseTo(4.9, 10);
    expect(await auditOf(workspace, "trade")).toEqual([{ action: "trade.created", changes: expect.objectContaining({ source: "manual" }) }]);
  });

  test("gross P&L with costs; signed swap; missing risk is unavailable", async () => {
    const { viewer } = await newUser();
    const account = await addAccount(viewer);
    const { trade } = await trading.createManualTrade(
      viewer, randomUUID(), input(account, { pnlBasis: "gross", pnl: "253.00", commission: "7.00", swap: "-1.50", otherFees: "0.25", initialRisk: "" }), null,
    );
    expect(trade).toMatchObject({ net: 247.25, commission: 7, swap: -1.5, otherFees: 0.25, fees: 5.75, initialRisk: null });
    expect(realizedR(trade)).toBeNull();
    const loss = (await trading.createManualTrade(viewer, randomUUID(), input(account, { pnl: "-50.00" }), null)).trade;
    expect(realizedR(loss)).toBe(-1);
    expect(summarizeR([trade, loss])).toMatchObject({ total: -1, covered: 1, count: 2 });
  });

  test("a correction keeps the id, creation time, journal and strategy, and is audited by field name", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const plan = await trading.saveStrategy(viewer, randomUUID(), strategy("SNR"), []);
    const id = randomUUID();
    await trading.createManualTrade(viewer, id, input(account), plan.strategy.id);
    await trading.saveJournal(viewer, id, { notes: "Clean break", lesson: "Wait for the retest" });
    const before = await tradeRow(id);
    const { trade, changed } = await trading.correctManualTrade(viewer, id, input(account, { pnl: "240.00", exitPrice: "2655.00" }));
    expect(changed).toBe(true);
    expect(trade).toMatchObject({ id, net: 240, strategyId: plan.strategy.id });
    const after = await tradeRow(id);
    expect(after.created_at).toEqual(before.created_at);
    expect(after.workspace_id).toBe(workspace);
    expect((await trading.listTrading(viewer)).journal[id]).toEqual({ notes: "Clean break", lesson: "Wait for the retest", images: [] });
    const corrected = (await auditOf(workspace, "trade")).find((a) => a.action === "trade.corrected");
    expect(corrected.changes.fields.sort()).toEqual(["exitPrice", "recordedNet"]);
    expect(JSON.stringify(corrected.changes)).not.toContain("240");
    // Same values again: nothing changes and nothing is audited.
    expect((await trading.correctManualTrade(viewer, id, input(account, { pnl: "240.00", exitPrice: "2655.00" }))).changed).toBe(false);
  });

  test("risk and net correction keep the recorded value; removal hides the trade and keeps the row", async () => {
    const { viewer } = await newUser();
    const account = await addAccount(viewer);
    const id = randomUUID();
    await trading.createManualTrade(viewer, id, input(account, { initialRisk: "" }), null);
    const { trade } = await trading.saveTradeRisk(viewer, id, { initialRisk: "100.00", plannedRr: "1:3", net: "200.00" });
    expect(trade).toMatchObject({ net: 200, recordedNet: 245, initialRisk: 100, plannedRr: 3 });
    expect(realizedR(trade)).toBe(2);
    await expect(trading.removeTrade(viewer, id, "remove")).rejects.toMatchObject({ code: "invalid" });
    await trading.removeTrade(viewer, id, "REMOVE XAUUSD");
    expect((await trading.listTrading(viewer)).trades).toHaveLength(0);
    expect((await tradeRow(id)).voided_at).not.toBeNull();
    await expect(trading.saveJournal(viewer, id, { notes: "x", lesson: "" })).rejects.toMatchObject({ code: "missing" });
  });

  test("an imported trade keeps its broker values: the manual correction is refused", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const id = randomUUID();
    await admin.query(
      "INSERT INTO app.trades (id, workspace_id, account_id, external_key, trading_day, symbol, direction, recorded_net) VALUES ($1, $2, $3, 'DEAL-1', '2026-12-20', 'EURUSD', 'Sell', '12.00')",
      [id, workspace, account],
    );
    expect((await trading.listTrading(viewer)).trades[0]).toMatchObject({ id, source: "Sync", net: 12 });
    await expect(trading.correctManualTrade(viewer, id, input(account))).rejects.toMatchObject({ code: "invalid" });
  });

  test("invalid input and archived accounts are refused", async () => {
    const { viewer } = await newUser();
    const account = await addAccount(viewer);
    await expect(trading.createManualTrade(viewer, randomUUID(), input(account, { pnl: "1.234" }), null)).rejects.toMatchObject({ code: "invalid" });
    await accounts.setAccountArchived(viewer, account, true);
    await expect(trading.createManualTrade(viewer, randomUUID(), input(account), null)).rejects.toMatchObject({ code: "invalid" });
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

    const t = randomUUID();
    await trading.createManualTrade(viewer, t, input(a), id);
    await trading.setStrategyArchived(viewer, id, true);
    const archived = await trading.listTrading(viewer);
    expect(archived.strategies.find((s) => s.id === id)?.archivedAt).toBeTruthy();
    expect(archived.trades[0].strategyId).toBe(id);
    expect(archived.assignments[a]).toEqual([id]);
    // No new trade may be tagged with it; the tagged one keeps it.
    await expect(trading.createManualTrade(viewer, randomUUID(), input(a), id)).rejects.toMatchObject({ code: "invalid" });
    expect((await trading.setTradeStrategy(viewer, t, id)).changed).toBe(false);
    // The name stays reserved.
    await expect(trading.saveStrategy(viewer, randomUUID(), strategy("CRT"), [])).rejects.toMatchObject({ code: "duplicate" });
    await trading.setStrategyArchived(viewer, id, false);
    expect((await trading.listTrading(viewer)).strategies.find((s) => s.id === id)?.archivedAt).toBeUndefined();
    expect((await auditOf(workspace, "strategy")).map((e) => e.action)).toEqual(["strategy.created", "strategy.updated", "strategy.created", "strategy.archived", "strategy.restored"]);
  });

  test("several strategies per account, one strategy on several accounts; plans never tag trades and removing one keeps attribution", async () => {
    const { viewer } = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer, { label: "Beta 100K" })];
    const [snr, breakout] = [randomUUID(), randomUUID()];
    await trading.saveStrategy(viewer, snr, strategy("SNR"), [a, b]);
    await trading.saveStrategy(viewer, breakout, strategy("Breakout"), []);
    const plans = await trading.assignAccountStrategies(viewer, a, [snr, breakout]);
    expect(plans.assignments[a]?.sort()).toEqual([snr, breakout].sort());
    expect(plans.assignments[b]).toEqual([snr]);

    const untagged = randomUUID();
    await trading.createManualTrade(viewer, untagged, input(a), null);
    expect((await trading.listTrading(viewer)).trades[0].strategyId).toBeNull();
    await trading.setTradeStrategy(viewer, untagged, breakout);
    await trading.assignAccountStrategies(viewer, a, [snr]);
    const after = await trading.listTrading(viewer);
    expect(after.trades[0].strategyId).toBe(breakout);
    expect(after.assignments[a]).toEqual([snr]);
    await trading.setTradeStrategy(viewer, untagged, null);
    expect((await trading.listTrading(viewer)).trades[0].strategyId).toBeNull();
  });
});

describe("environments and the financial ledger", () => {
  test("demo trades persist, stay out of real scope, and no trade writes a ledger record", async () => {
    const { viewer } = await newUser();
    const real = await addAccount(viewer);
    const demo = await addAccount(viewer, { environment: "demo", stage: "Free Trial" });
    await trading.createManualTrade(viewer, randomUUID(), input(real, { pnl: "100.00" }), null);
    await trading.createManualTrade(viewer, randomUUID(), input(demo, { pnl: "900.00" }), null);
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
    const trade = randomUUID();
    const plan = randomUUID();
    await trading.createManualTrade(owner.viewer, trade, input(account), null);
    await trading.saveStrategy(owner.viewer, plan, strategy("SNR"), [account]);
    await trading.saveJournal(owner.viewer, trade, { notes: "private", lesson: "" });

    expect(await trading.listTrading(other.viewer)).toEqual({ trades: [], strategies: [], assignments: {}, journal: {} });
    await expect(trading.createManualTrade(other.viewer, randomUUID(), input(account), null)).rejects.toMatchObject({ code: "invalid" });
    await expect(trading.createManualTrade(other.viewer, randomUUID(), input(otherAccount), plan)).rejects.toMatchObject({ code: "invalid" });
    // Reusing the owner's trade id saves nothing and says nothing about it.
    await expect(trading.createManualTrade(other.viewer, trade, input(otherAccount), null)).rejects.toMatchObject({ code: "duplicate" });
    for (const attempt of [
      () => trading.correctManualTrade(other.viewer, trade, input(otherAccount)),
      () => trading.saveTradeRisk(other.viewer, trade, { initialRisk: "1", plannedRr: "" }),
      () => trading.setTradeStrategy(other.viewer, trade, null),
      () => trading.saveJournal(other.viewer, trade, { notes: "x", lesson: "" }),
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
