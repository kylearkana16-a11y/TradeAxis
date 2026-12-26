/**
 * What the restricted app role may change (P2K.3, docs/backend/security.md "Database permissions"). A new column or table stays closed
 * until its own migration opens it, and this list with it. The first column of each table is the one the isolation test touches.
 */
export const EDITABLE: Record<string, string[]> = {
  user_profiles: ["name", "display_name", "bio", "country", "style", "timezone", "photo_file_id", "updated_at", "first_name", "last_name", "username", "heard_from", "onboarding", "guide_hidden", "guide_done"],
  workspaces: ["name", "base_currency", "reporting_timezone", "revision", "updated_at"],
  prop_firms: ["name", "name_key", "code", "updated_at"],
  accounts: [
    "label", "prop_firm_id", "provider_name", "broker", "code", "type", "status", "size", "login", "server", "server_key", "opened_on", "opening_balance",
    "environment", "stage", "currency", "archived_at", "updated_at",
  ],
  account_connections: [
    "status", "method", "last_success_at", "cursor", "broker_timezone", "capture_consent_at", "capture_enabled", "capture_entry", "capture_exit",
    "capture_revoked_at", "live_balance", "live_credit", "live_equity", "live_floating_pl", "live_free_margin", "live_margin", "live_margin_level",
    "live_observed_at", "live_positions_at", "updated_at",
  ],
  trades: [
    "strategy_id", "account_id", "trading_day", "opened_at", "closed_at", "source_timezone", "symbol", "direction", "entry_price", "exit_price", "stop_loss",
    "take_profit", "lots", "commission", "swap", "fees", "recorded_net", "corrected_net", "initial_risk", "planned_rr", "planned_risk", "planned_reward",
    "original_risk", "original_reward", "voided_at", "updated_at",
  ],
  trade_deals: ["trade_id"],
  strategies: [
    "name", "name_key", "description", "instruments", "timeframe", "rr", "target", "max_trades", "risk", "break_even", "entry", "exit", "session",
    "archived_at", "updated_at",
  ],
  journal_entries: ["notes", "lesson", "improvements", "updated_at"],
  ledger_entries: [
    "description", "account_id", "group", "kind", "amount", "currency", "entry_date", "status", "reference", "recurring", "deductibility",
    "deductible_amount", "fx_rate_id", "receipt_file_id", "updated_at",
  ],
  payout_settlements: ["received_date", "reversal_kind", "reversal_reason", "reversal_date", "reversed_at", "updated_at"],
  exchange_rates: ["superseded_at"],
  certificates: ["title", "account_id", "type", "issued_on", "notes", "file_id", "updated_at"],
  files: [
    "updated_at", "status", "byte_size", "sha256", "width", "height", "validated_at", "upload_deadline", "write_token_sha256", "client_key", "failure_reason",
  ],
  import_batches: ["counts", "updated_at"],
  import_rows: ["trade_id", "ledger_entry_id"],
  connector_devices: [
    "last_error", "account_id", "status", "pairing_code_hash", "pairing_expires_at", "token_hash", "mt5_login", "mt5_server", "mt5_server_key", "mt5_company",
    "mt5_currency", "mt5_trade_mode", "mt5_margin_mode", "server_offset_minutes", "terminal_build", "terminal_connected", "last_seq", "last_batch_id",
    "last_seen_at", "last_success_at", "backfill_done", "sync_requested_at", "paired_at", "approved_at", "revoked_at", "updated_at", "paused_at",
    "capture_status",
  ],
  open_positions: [
    "symbol", "direction", "volume", "open_price", "opened_at", "raw_time", "current_price", "stop_loss", "take_profit", "profit", "swap", "observed_at",
    "updated_at",
  ],
  pending_orders: [
    "symbol", "type", "volume", "price", "stop_limit", "stop_loss", "take_profit", "state", "placed_at", "raw_time", "expires_at", "observed_at", "updated_at",
  ],
  account_symbols: ["digits", "observed_at", "updated_at"],
  trade_captures: [
    "attempts", "status", "content", "width", "height", "upload_token_sha256", "upload_expires_at", "file_id", "trade_id", "executed_at", "failure_reason",
    "expires_at", "updated_at",
  ],
};

/** Tables the app only reads and adds to. */
export const CLOSED = ["account_snapshots", "audit_events", "goals", "journal_images", "strategy_accounts", "strategy_images", "sync_runs", "trading_events"];

/** Tables the app only reads (P2K.4): the database owner alone changes limits. usage.test.ts covers its isolation. */
export const READ_ONLY = ["usage_limits"];
/** Tables only database functions reach (P2K.4, P2K.5, P2K.7). */
export const UNREACHABLE = ["account_deletions", "live_pictures", "live_rooms", "live_watchers", "rate_limits", "usage_slots"];
/** Records of a user, not of a workspace (P2K.5). Read only to the app role; public-accounts.test.ts covers their isolation. */
export const PERSONAL_RECORDS = ["user_consents", "user_sessions"];

/** Tables whose rows the app deletes itself. Everything else goes only with its parent, through the foreign keys. */
export const DELETABLE = [
  "accounts", "certificates", "connector_devices", "files", "journal_images", "ledger_entries", "open_positions", "pending_orders", "prop_firms",
  "strategy_accounts", "strategy_images",
];
