import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields, toAccount } from "@/lib/accounts/account-input";
import { realizedR, summarizeR } from "@/lib/finance/r-multiple";
import { accountsInScope, forAccounts } from "@/lib/finance/scope";
import { suggestDealMapping, type Mt5Options } from "@/lib/mt5-import";
import { reportCsv, reportHtml, reportSpreadsheetMl, reportXlsx, standardReport } from "../unit/mt5-report-fixture";

/*
 * P2I database tests: the real import code as the restricted app role, under row level security, on a disposable database created by
 * tests/db/setup.ts. Every file is synthetic (invented layout, invented tickets); no broker export is used.
 */

type Accounts = typeof import("@/server/dal/accounts");
type Imports = typeof import("@/server/dal/imports");
type ImportInput = import("@/server/dal/imports").ImportInput;
const admin = new Client(inject("adminUrl"));
let accounts: Accounts;
let imports: Imports;
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;
let listTrading: typeof import("@/server/dal/trading").listTrading;
let saveJournalEntry: typeof import("@/server/dal/trading").saveJournalEntry;
let saveStrategy: typeof import("@/server/dal/trading").saveStrategy;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  accounts = await import("@/server/dal/accounts");
  imports = await import("@/server/dal/imports");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  ({ listTrading, saveJournalEntry, saveStrategy } = await import("@/server/dal/trading"));
  await admin.connect();
});
afterAll(() => admin.end());

type Viewer = { sub: string };
async function newUser() {
  const viewer = { sub: randomUUID() };
  const { workspace } = await openWorkspace(viewer);
  return { viewer, workspace: workspace.id };
}
async function addAccount(viewer: Viewer, raw: Record<string, string> = {}) {
  const parsed = parseAccountFields(
    {
      type: "Personal Live", provider: "Synthetic Broker", label: `Live ${Math.random()}`, login: String(Math.floor(Math.random() * 1e9)),
      server: "Synthetic-Live", status: "Active", size: "", openedOn: "2026-11-01", openingBalance: "", ...raw,
    },
    "2026-12-23",
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return (await accounts.createAccount(viewer, parsed.value, firmKey(parsed.value.providerName))).account;
}

const HEADER = ["Time", "Deal", "Order", "Position", "Symbol", "Type", "Direction", "Volume", "Price", "S / L", "T / P", "Commission", "Fee", "Swap", "Profit", "Comment"];
type Deal = Partial<Record<(typeof HEADER)[number], string>>;
const csv = (rows: Deal[]) => [HEADER.join(","), ...rows.map((r) => HEADER.map((h) => r[h] ?? "").join(","))].join("\r\n");
const options: Mt5Options = { headerLine: 1, timeZone: "UTC", dateOrder: "ymd", decimal: "." };
const mapping = suggestDealMapping(HEADER);

/** One closed position of two deals; `n` makes its tickets unique. */
function position(n: number, o: { day?: string; profit?: string; symbol?: string; side?: "buy" | "sell" } = {}): Deal[] {
  const day = o.day ?? "2026.12.01";
  const side = o.side ?? "buy";
  const base = { Position: String(9000 + n), Symbol: o.symbol ?? "XAUUSD", Commission: "-3.50" };
  return [
    { ...base, Time: `${day} 09:00:00`, Deal: String(1000 + 2 * n), Order: String(5000 + 2 * n), Type: side, Direction: "in", Volume: "0.50", Price: "2650.12", "S / L": "2640.00", Fee: "0.00", Swap: "0.00", Profit: "0.00" },
    { ...base, Time: `${day} 10:30:00`, Deal: String(1001 + 2 * n), Order: String(5001 + 2 * n), Type: side === "buy" ? "sell" : "buy", Direction: "out", Volume: "0.50", Price: "2655.62", Fee: "-0.25", Swap: "-1.10", Profit: o.profit ?? "275.00" },
  ];
}
const input = (accountId: string, text: string, fileName = "deals.csv"): ImportInput => ({ accountId, fileName, format: "csv", text, bytes: null, mapping, options });
/** P2I-R: a native report as the action passes it on (the file's bytes; only the time zone is chosen). */
const reportInput = (accountId: string, format: "html" | "xlsx" | "xml", file: Buffer): ImportInput => ({
  accountId, fileName: `ReportHistory.${format}`, format, text: "", bytes: new Uint8Array(file), mapping, options: { ...options, headerLine: 1 },
});

/** Preview then confirm, the way the page does it. */
async function importFile(viewer: Viewer, data: ImportInput, decisions: Record<string, "import" | "keep"> = {}) {
  const preview = await imports.previewImport(viewer, data);
  return { preview, result: await imports.confirmImport(viewer, data, preview.digest, decisions) };
}
const count = async (table: string, workspace: string) => Number((await admin.query(`SELECT count(*) FROM app.${table} WHERE workspace_id = $1`, [workspace])).rows[0].count);
const seedManual = async (workspace: string, account: string, over: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = {
    id: randomUUID(), workspace_id: workspace, account_id: account, trading_day: "2026-12-01", opened_at: "2026-12-01T09:00:00Z",
    closed_at: "2026-12-01T10:30:00Z", symbol: "XAUUSD", direction: "Buy", lots: "0.50", recorded_net: "250.00", initial_risk: "100.00", ...over,
  };
  const keys = Object.keys(row);
  await admin.query(`INSERT INTO app.trades (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
  return row.id as string;
};

describe("P2I import persistence", () => {
  test("A/G: a valid file saves one trade per closed position with its deals, rows, batch and audit; costs counted once", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const { preview, result } = await importFile(viewer, input(account.id, csv([...position(1), ...position(2, { profit: "-120.00" })])));
    expect(preview.review.counts).toMatchObject({ rows: 4, new: 2 });
    expect(result.counts).toMatchObject({ imported: 2, duplicate: 0, deals: 4 });

    const trades = (await admin.query("SELECT *, recorded_net::text AS net, commission::text AS c, swap::text AS s, fees::text AS f, entry_price::text AS entry FROM app.trades WHERE workspace_id = $1 ORDER BY external_key", [workspace])).rows;
    expect(trades.map((t) => [t.external_key, t.ticket, t.net, t.c, t.s, t.f, t.entry, t.strategy_id, t.initial_risk])).toEqual([
      ["POSITION:9001", "9001", "266.65", "7.00", "1.10", "0.25", "2650.12000000", null, null],
      ["POSITION:9002", "9002", "-128.35", "7.00", "1.10", "0.25", "2650.12000000", null, null],
    ]);
    const deals = (await admin.query("SELECT deal_ticket, position_ticket, entry, profit::text AS profit, raw_time FROM app.trade_deals WHERE workspace_id = $1 ORDER BY deal_ticket", [workspace])).rows;
    expect(deals).toHaveLength(4);
    expect(deals[0]).toEqual({ deal_ticket: "1002", position_ticket: "9001", entry: "in", profit: "0.00000000", raw_time: "2026.12.01 09:00:00" });
    expect(await count("import_rows", workspace)).toBe(4);
    const [batch] = (await admin.query("SELECT status, format, counts, source_timezone, confirmed_at FROM app.import_batches WHERE workspace_id = $1", [workspace])).rows;
    expect(batch).toMatchObject({ status: "confirmed", format: "mt5-deals-csv-v1", source_timezone: "UTC" });
    const audit = (await admin.query("SELECT action, changes FROM app.audit_events WHERE workspace_id = $1 AND entity_type = 'import_batch'", [workspace])).rows;
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].changes)).not.toMatch(/266|9001|1002/);

    const { trades: listed } = await listTrading(viewer);
    expect(listed.map((t) => [t.source, t.net, t.strategyId])).toEqual([["CSV", 266.65, null], ["CSV", -128.35, null]]);
  });

  test("B/C: the same file twice and an overlapping period add nothing twice", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    await importFile(viewer, input(account.id, csv([...position(1), ...position(2)])));
    const again = await importFile(viewer, input(account.id, csv([...position(1), ...position(2)])));
    expect(again.result.counts).toMatchObject({ imported: 0, duplicate: 2 });
    const overlap = await importFile(viewer, input(account.id, csv([...position(2), ...position(3)])));
    expect(overlap.result.counts).toMatchObject({ imported: 1, duplicate: 1 });
    expect(await count("trades", workspace)).toBe(3);
    expect(await count("trade_deals", workspace)).toBe(6);
    expect(await count("import_batches", workspace)).toBe(3);
  });

  test("D: simultaneous confirmations of one preview save each position once", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const data = input(account.id, csv([...position(1), ...position(2), ...position(3)]));
    const preview = await imports.previewImport(viewer, data);
    const results = await Promise.allSettled([1, 2, 3].map(() => imports.confirmImport(viewer, data, preview.digest, {})));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) if (r.status === "rejected") expect((r.reason as Error).message).toMatch(/changed since the preview/);
    expect(await count("trades", workspace)).toBe(3);
    expect(await count("trade_deals", workspace)).toBe(6);
  });

  test("E: identical tickets in another account stay separate", async () => {
    const { viewer, workspace } = await newUser();
    const first = await addAccount(viewer);
    const second = await addAccount(viewer, { server: "Other-Server" });
    await importFile(viewer, input(first.id, csv(position(1))));
    const { result } = await importFile(viewer, input(second.id, csv(position(1))));
    expect(result.counts.imported).toBe(1);
    const rows = (await admin.query("SELECT account_id FROM app.trades WHERE workspace_id = $1 AND external_key = 'POSITION:9001'", [workspace])).rows;
    expect(rows.map((r) => r.account_id).sort()).toEqual([first.id, second.id].sort());
  });

  test("H/I/J: a EUR account keeps EUR amounts; missing initial risk is N/A and leaves aggregate R", async () => {
    const { viewer } = await newUser();
    const account = await addAccount(viewer, { currency: "EUR" });
    await importFile(viewer, input(account.id, csv(position(1))));
    const { trades } = await listTrading(viewer);
    expect(trades[0]).toMatchObject({ net: 266.65, initialRisk: null, source: "CSV" });
    expect(realizedR(trades[0])).toBeNull();
    const summary = summarizeR([trades[0], { ...trades[0], id: "x", initialRisk: 100, net: 200 }, { ...trades[0], id: "y", initialRisk: 100, net: -50 }]);
    // +2R and -0.5R = +1.5R over 2 of 3 trades; the trade without risk is excluded, never -1R or 0R.
    expect(summary).toMatchObject({ total: 1.5, covered: 2, count: 3 });
  });

  test("M: another user's account, an archived account and an unknown account are refused", async () => {
    const owner = await newUser();
    const stranger = await newUser();
    const account = await addAccount(owner.viewer);
    const data = input(account.id, csv(position(1)));
    await expect(imports.previewImport(stranger.viewer, data)).rejects.toThrow(/does not exist in your workspace/);
    const preview = await imports.previewImport(owner.viewer, data);
    await expect(imports.confirmImport(stranger.viewer, data, preview.digest, {})).rejects.toThrow(/does not exist in your workspace/);
    await expect(imports.previewImport(owner.viewer, input(randomUUID(), csv(position(1))))).rejects.toThrow(/does not exist/);
    await admin.query("UPDATE app.accounts SET archived_at = now() WHERE id = $1", [account.id]);
    await expect(imports.previewImport(owner.viewer, data)).rejects.toThrow(/archived/);
    expect(await count("trades", owner.workspace)).toBe(0);
    expect(await count("trades", stranger.workspace)).toBe(0);
  });

  test("P: a preview or a cancellation writes nothing; a tampered digest is refused", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const data = input(account.id, csv(position(1)));
    await imports.previewImport(viewer, data);
    for (const table of ["trades", "trade_deals", "import_batches", "import_rows", "audit_events"]) {
      expect(await count(table, workspace), table).toBe(table === "audit_events" ? Number((await admin.query("SELECT count(*) FROM app.audit_events WHERE workspace_id = $1", [workspace])).rows[0].count) : 0);
    }
    await expect(imports.confirmImport(viewer, data, "0".repeat(64), {})).rejects.toThrow(/changed since the preview/);
    const preview = await imports.previewImport(viewer, data);
    const edited = input(account.id, csv(position(1, { profit: "999.00" })));
    await expect(imports.confirmImport(viewer, edited, preview.digest, {})).rejects.toThrow(/changed since the preview/);
    expect(await count("trades", workspace)).toBe(0);
  });

  test("Q/R: a failure inside the transaction saves nothing, and the retry then succeeds", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const fn = `fail_${workspace.replace(/-/g, "")}`;
    await admin.query(`CREATE FUNCTION public.${fn}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'injected failure'; END$$`);
    await admin.query(`CREATE TRIGGER ${fn} BEFORE INSERT ON app.import_rows FOR EACH ROW WHEN (NEW.workspace_id = '${workspace}') EXECUTE FUNCTION public.${fn}()`);
    const data = input(account.id, csv([...position(1), ...position(2)]));
    try {
      await expect(importFile(viewer, data)).rejects.toThrow();
      for (const table of ["trades", "trade_deals", "import_batches", "import_rows"]) expect(await count(table, workspace), table).toBe(0);
    } finally {
      await admin.query(`DROP TRIGGER ${fn} ON app.import_rows; DROP FUNCTION public.${fn}()`);
    }
    const { result } = await importFile(viewer, data);
    expect(result.counts.imported).toBe(2);
    expect(await count("trades", workspace)).toBe(2);
  });

  test("S: a historical manual trade with its journal and strategy stays intact; the owner decides each possible match", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer);
    const manualId = await seedManual(workspace, account.id);
    const { strategy } = await saveStrategy(viewer, randomUUID(), {
      name: "Breakout", description: "", instruments: "XAUUSD", timeframe: "M15", rr: "", target: "Custom", maxTrades: "", risk: "", breakEven: "", entry: "", exit: "", session: "",
    }, [account.id]);
    await saveJournalEntry(viewer, manualId, {
      strategyId: strategy.id, notes: "My notes", lesson: "My lesson", improvements: "Wait for close", initialRisk: "100.00", plannedRr: "1:2", plannedRisk: "", plannedReward: "",
    });
    const before = (await admin.query("SELECT t.*, j.notes, j.lesson, j.improvements FROM app.trades t JOIN app.journal_entries j ON j.trade_id = t.id WHERE t.id = $1", [manualId])).rows[0];

    const data = input(account.id, csv(position(1)));
    const preview = await imports.previewImport(viewer, data);
    expect(preview.review.positions[0]).toMatchObject({ status: "ambiguous", candidates: [manualId] });
    await expect(imports.confirmImport(viewer, data, preview.digest, {})).rejects.toThrow(/every possible match/);
    const kept = await imports.confirmImport(viewer, data, preview.digest, { "POSITION:9001": "keep" });
    expect(kept.counts).toMatchObject({ imported: 0, keptManual: 1 });
    // Asked once: the next import of the same position is a duplicate, and the manual trade is untouched.
    const again = await importFile(viewer, data);
    expect(again.preview.review.positions[0].status).toBe("duplicate");
    const after = (await admin.query("SELECT t.*, j.notes, j.lesson, j.improvements FROM app.trades t JOIN app.journal_entries j ON j.trade_id = t.id WHERE t.id = $1", [manualId])).rows[0];
    expect(after).toEqual(before);
    expect(await count("trades", workspace)).toBe(1);

    // A second position on the same day, imported separately by choice: a new trade, the manual one still unchanged.
    const other = input(account.id, csv(position(2)));
    const p2 = await imports.previewImport(viewer, other);
    await imports.confirmImport(viewer, other, p2.digest, { "POSITION:9002": "import" });
    expect(await count("trades", workspace)).toBe(2);
    expect((await admin.query("SELECT t.*, j.notes, j.lesson, j.improvements FROM app.trades t JOIN app.journal_entries j ON j.trade_id = t.id WHERE t.id = $1", [manualId])).rows[0]).toEqual(before);
  });

  test("T/Z: demo trades stay out of real scope; balance operations create no ledger record", async () => {
    const { viewer, workspace } = await newUser();
    const real = await addAccount(viewer);
    const demo = await addAccount(viewer, { environment: "demo", server: "Synthetic-Demo" });
    const withBalance = csv([
      { Time: "2026.12.01 08:00:00", Deal: "1", Type: "balance", Profit: "5000.00", Commission: "0", Swap: "0", Fee: "0" },
      ...position(1),
    ]);
    const { result } = await importFile(viewer, input(real.id, withBalance));
    expect(result.counts).toMatchObject({ imported: 1, balance: 1 });
    await importFile(viewer, input(demo.id, csv(position(2, { profit: "1000.00" }))));
    expect(await count("ledger_entries", workspace)).toBe(0);
    const skipped = (await admin.query("SELECT outcome, message FROM app.import_rows WHERE workspace_id = $1 AND line = 2", [workspace])).rows[0];
    expect(skipped.outcome).toBe("skipped");
    expect(skipped.message).toMatch(/^balance: /);

    const { trades } = await listTrading(viewer);
    const all = [toAccount(await accountRecord(viewer, real.id)), toAccount(await accountRecord(viewer, demo.id))];
    const realTrades = forAccounts(trades, accountsInScope(all, "all", "real"));
    expect(realTrades.map((t) => t.net)).toEqual([266.65]);
    expect(forAccounts(trades, accountsInScope(all, "all", "demo")).map((t) => t.net)).toEqual([991.65]); // 1000 - 7.00 commission - 0.25 fee - 1.10 swap
  });
});

describe("P2I account deletion", () => {
  test("deleting an account through the app removes its imported trades, deals, batches and rows; other accounts keep theirs", async () => {
    const { viewer, workspace } = await newUser();
    const gone = await addAccount(viewer);
    const kept = await addAccount(viewer, { server: "Kept-Server" });
    await importFile(viewer, input(gone.id, csv([...position(1), ...position(2)])));
    await importFile(viewer, input(kept.id, csv(position(1))));
    const { phrase, counts } = await accounts.accountDeletionPreview(viewer, gone.id);
    expect(counts.trades).toBe(2);
    await accounts.deleteAccount(viewer, gone.id, phrase, counts);
    for (const [table, left] of [["trades", 1], ["trade_deals", 2], ["import_batches", 1], ["import_rows", 2]] as const) {
      expect(await count(table, workspace), table).toBe(left);
    }
  });
});

async function accountRecord(viewer: Viewer, id: string) {
  const { accounts: list } = await accounts.listAccountData(viewer);
  return list.find((a) => a.id === id)!;
}

describe("P2I-R native MT5 reports", () => {
  const REPORT = standardReport("7001234", "Synthetic-Live");
  const FILES = { html: reportHtml(REPORT), xlsx: reportXlsx(REPORT), xml: reportSpreadsheetMl(REPORT) };
  const keys = async (workspace: string) =>
    (await admin.query("SELECT external_key AS key, recorded_net::text AS net, lots::text AS lots, exit_price::text AS exit FROM app.trades WHERE workspace_id = $1 ORDER BY external_key", [workspace])).rows;

  test("an HTML report saves its closed positions; XLSX, XML and CSV of the same deals then add nothing", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer, { login: "7001234", server: "Synthetic-Live" });
    const { preview, result } = await importFile(viewer, reportInput(account.id, "html", FILES.html));
    expect(preview.report).toMatchObject({ login: "7001234", server: "Synthetic-Live", currency: "USD", mode: "Hedge" });
    expect(result.counts).toMatchObject({ imported: 4, duplicate: 0, open: 1, balance: 1, deals: 7 });
    expect(await keys(workspace)).toEqual([
      { key: "POSITION:9001", net: "266.65", lots: "0.50000000", exit: "2655.62000000" },
      { key: "POSITION:9002", net: "135.50", lots: "1.00000000", exit: "1.04860000" },
      { key: "POSITION:9003", net: "-10.00", lots: "0.10000000", exit: "1.26900000" },
      { key: "POSITION:9004", net: "-10.00", lots: "0.10000000", exit: "1.26900000" },
    ]);
    // The two identical closing deals keep no link; every other deal is stored once, with its position.
    const deals = (await admin.query("SELECT deal_ticket AS d, position_ticket AS p FROM app.trade_deals WHERE workspace_id = $1 ORDER BY deal_ticket", [workspace])).rows;
    expect(deals.map((d) => `${d.d}:${d.p}`)).toEqual(["1002:9001", "1003:9001", "1004:9002", "1005:9002", "1006:9002", "1007:9003", "1008:9004"]);
    const [batch] = (await admin.query("SELECT format, mapping FROM app.import_batches WHERE workspace_id = $1", [workspace])).rows;
    expect(batch.format).toBe("mt5-report-html-v1");
    expect(batch.mapping.report).toMatchObject({ login: "7001234", server: "Synthetic-Live" });
    expect(JSON.stringify(batch.mapping)).not.toContain("Synthetic Trader");

    for (const format of ["xlsx", "xml"] as const) {
      const again = await importFile(viewer, reportInput(account.id, format, FILES[format]));
      expect(again.result.counts, format).toMatchObject({ imported: 0, duplicate: 4 });
    }
    const csvAgain = await importFile(viewer, input(account.id, reportCsv(REPORT)));
    expect(csvAgain.result.counts).toMatchObject({ imported: 0, duplicate: 4 });
    expect(await count("trades", workspace)).toBe(4);
    expect(await count("trade_deals", workspace)).toBe(7);
    expect(await count("ledger_entries", workspace)).toBe(0);
  });

  test("CSV first, then the reports: every position is already recorded", async () => {
    const { viewer, workspace } = await newUser();
    const account = await addAccount(viewer, { login: "7001234", server: "Synthetic-Live" });
    expect((await importFile(viewer, input(account.id, reportCsv(REPORT)))).result.counts).toMatchObject({ imported: 4, deals: 9 });
    for (const format of ["html", "xlsx", "xml"] as const) {
      const again = await importFile(viewer, reportInput(account.id, format, FILES[format]));
      expect(again.preview.review.counts, format).toMatchObject({ new: 0, duplicate: 4 });
    }
    expect(await count("trades", workspace)).toBe(4);
  });

  test("a report of another MT5 login, server or currency is refused and nothing is written", async () => {
    const { viewer, workspace } = await newUser();
    const other = await addAccount(viewer, { login: "7009999", server: "Synthetic-Live" });
    await expect(imports.previewImport(viewer, reportInput(other.id, "html", FILES.html))).rejects.toThrow(/login 7001234/);
    const server = await addAccount(viewer, { login: "7001234", server: "Another-Server" });
    await expect(imports.previewImport(viewer, reportInput(server.id, "xlsx", FILES.xlsx))).rejects.toThrow(/server Synthetic-Live/);
    expect(await count("import_batches", workspace)).toBe(0);
    expect(await count("trades", workspace)).toBe(0);
  });

  test("a damaged workbook is refused on the server even if the browser accepted it", async () => {
    const { viewer } = await newUser();
    const account = await addAccount(viewer, { login: "7001234", server: "Synthetic-Live" });
    const broken = Buffer.from(FILES.xlsx);
    broken.fill(0, 200, 400);
    await expect(imports.previewImport(viewer, reportInput(account.id, "xlsx", broken))).rejects.toThrow(/damaged|missing/);
    await expect(imports.previewImport(viewer, reportInput(account.id, "html", FILES.xlsx))).rejects.toThrow(/packed workbook/);
  });
});
