import { randomUUID } from "node:crypto";
import type { Client } from "pg";

export type Row = Record<string, unknown>;

export async function insert(db: Client, table: string, row: Row) {
  const keys = Object.keys(row);
  await db.query(
    `INSERT INTO app.${table} (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
}

/** Runs `work` as one signed-in user, or as nobody. */
export async function as<T>(app: Client, user: string | null, work: () => Promise<T>): Promise<T> {
  await app.query("BEGIN");
  try {
    if (user) await app.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user })]);
    const result = await work();
    await app.query("COMMIT");
    return result;
  } catch (error) {
    await app.query("ROLLBACK");
    throw error;
  }
}

/** One synthetic workspace with a row in every table. */
export async function seedWorkspace(db: Client, external_key = "T1") {
  const [user, workspace, firm, account, trade, strategy, pending, receipt, batch, connection] = Array.from({ length: 10 }, () => randomUUID());
  const ws = { workspace_id: workspace };
  const file = async (purpose: string) => {
    const id = randomUUID();
    const object_key = `${workspace}/${purpose}/${randomUUID()}`;
    await insert(db, "files", { id, ...ws, purpose, object_key, original_name: "x.png", mime: "image/png", byte_size: 10, uploaded_by: user });
    return id;
  };
  await insert(db, "user_profiles", { id: user });
  await insert(db, "workspaces", { id: workspace, owner_id: user, name: "Synthetic", is_test: true });
  await insert(db, "prop_firms", { id: firm, ...ws, name: "Firm", name_key: "firm" });
  await insert(db, "accounts", {
    id: account, ...ws, prop_firm_id: firm, provider_name: "Firm", label: "Test", type: "Prop Funded", status: "Active", size: "100000",
    login: "1001", server: "Test-Server", server_key: "test-server",
  });
  await insert(db, "account_connections", { id: connection, ...ws, account_id: account, method: "file" });
  await insert(db, "sync_runs", { ...ws, connection_id: connection, started_at: "2026-12-01T00:00:00Z", status: "succeeded" });
  await insert(db, "account_snapshots", { ...ws, account_id: account, observed_at: "2026-12-01T00:00:00Z", balance: "100000.10", source: "manual" });
  await insert(db, "strategies", { id: strategy, ...ws, name: "SNR", name_key: "snr" });
  await insert(db, "strategy_accounts", { ...ws, strategy_id: strategy, account_id: account });
  await insert(db, "strategy_images", { ...ws, strategy_id: strategy, file_id: await file("strategy"), position: 0 });
  await insert(db, "import_batches", { id: batch, ...ws, account_id: account, file_name: "t.csv", file_sha256: "a".repeat(64), format: "csv" });
  await insert(db, "trades", {
    id: trade, ...ws, account_id: account, external_key, trading_day: "2026-12-01", symbol: "XAUUSD", direction: "Buy", recorded_net: "208.34",
    strategy_id: strategy, import_batch_id: batch,
  });
  await insert(db, "trade_deals", {
    ...ws, account_id: account, deal_ticket: "D1", type: "sell", entry: "out", executed_at: "2026-12-01T00:00:00Z", profit: "208.33500000",
    commission: "0", swap: "0", fee: "0", raw_time: "2026.12.01 02:00", trade_id: trade,
  });
  await insert(db, "journal_entries", { ...ws, trade_id: trade, notes: "Synthetic" });
  await insert(db, "journal_images", { ...ws, trade_id: trade, file_id: await file("journal"), position: 0, category: "Entry", source: "upload" });
  const entry = { ...ws, account_id: account, kind: "Payout", amount: "500.00", entry_date: "2026-12-01", source: "manual" };
  await insert(db, "ledger_entries", { ...entry, id: pending, group: "pending", status: "Pending" });
  await insert(db, "ledger_entries", { ...entry, id: receipt, group: "payout", status: "Received", receipt_file_id: await file("receipt") });
  await insert(db, "payout_settlements", { ...ws, pending_entry_id: pending, received_date: "2026-12-02", receipt_entry_id: receipt, amount: "500.00" });
  await insert(db, "import_rows", { ...ws, batch_id: batch, line: 1, raw: "{}", outcome: "imported", trade_id: trade, ledger_entry_id: receipt });
  await insert(db, "goals", {
    ...ws, kind: "profit", scope_type: "account", account_id: account, target: "1000", from_date: "2026-12-01", to_date: "2026-12-31",
  });
  await insert(db, "certificates", {
    ...ws, account_id: account, title: "Payout", type: "Payout", issued_on: "2026-12-01", file_id: await file("certificate"),
  });
  await insert(db, "audit_events", { ...ws, actor_id: user, actor_type: "user", action: "create", entity_type: "account", entity_id: account });
  await insert(db, "exchange_rates", { ...ws, base_currency: "EUR", quote_currency: "USD", rate_date: "2026-12-01", rate: "1.05", source: "Synthetic" });
  // Revoked, so no test finds a live connector it did not make.
  await insert(db, "connector_devices", { ...ws, account_id: account, status: "revoked", revoked_at: "2026-12-01T00:00:00Z" });
  const seen = { ...ws, account_id: account, observed_at: "2026-12-01T00:00:00Z" };
  const order = { ...seen, ticket: "1", symbol: "XAUUSD", volume: "0.10", raw_time: "2026.12.01 02:00" };
  await insert(db, "open_positions", { ...order, direction: "Buy", open_price: "1900", opened_at: "2026-12-01T00:00:00Z" });
  await insert(db, "pending_orders", { ...order, type: "buy_limit", price: "1890", state: "placed", placed_at: "2026-12-01T00:00:00Z" });
  await insert(db, "account_symbols", { ...seen, symbol: "XAUUSD", digits: 2 });
  await insert(db, "trading_events", { ...ws, account_id: account, event_key: "synthetic", kind: "position_opened", occurred_at: "2026-12-01T00:00:00Z" });
  await insert(db, "trade_captures", {
    ...ws, account_id: account, deal_ticket: "1", symbol: "XAUUSD", side: "entry", status: "unavailable", captured_at: "2026-12-01T00:00:00Z",
    expires_at: "2026-12-02T00:00:00Z",
  });
  return { user, workspace, firm, account, trade, strategy, pending, receipt, batch, profilePhoto: await file("profile") };
}
