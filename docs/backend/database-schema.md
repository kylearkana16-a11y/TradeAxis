# Database schema

Built in P2B.3: `prisma/schema.prisma` and the first migration hold these 22 tables. Field sources: `src/lib/domain/types.ts`. Precision: `financial-precision.md`. Policies: `security.md`.

## Entity relationships

```mermaid
erDiagram
  user_profiles ||--o{ workspaces : owns
  workspaces ||--o{ prop_firms : has
  workspaces ||--o{ accounts : has
  workspaces ||--o{ strategies : has
  workspaces ||--o{ ledger_entries : has
  workspaces ||--o{ files : has
  workspaces ||--o{ audit_events : has
  prop_firms |o--o{ accounts : provides
  accounts ||--o| account_connections : "connects by"
  accounts ||--o{ account_snapshots : observed
  accounts ||--o{ trades : has
  accounts |o--o{ ledger_entries : "optional link"
  accounts ||--o{ certificates : has
  accounts |o--o{ goals : scopes
  accounts ||--o{ import_batches : receives
  accounts ||--o{ trade_deals : receives
  account_connections ||--o{ sync_runs : logs
  strategies ||--o{ strategy_accounts : planned
  accounts ||--o{ strategy_accounts : planned
  strategies |o--o{ trades : "attributed to"
  strategies |o--o{ goals : scopes
  strategies ||--o{ strategy_images : shows
  trades ||--o| journal_entries : reviewed
  trades ||--o{ journal_images : shows
  trades |o--o{ trade_deals : "built from"
  ledger_entries ||--o{ payout_settlements : "pending payout"
  ledger_entries |o--o| payout_settlements : "existing receipt"
  import_batches ||--o{ import_rows : contains
  import_batches |o--o{ trades : created
  files ||--o| certificates : evidence
  files |o--o| ledger_entries : receipt
  files ||--o| journal_images : image
  files ||--o| strategy_images : image
```

## Conventions

- Schema `app`, which the Supabase Data API does not expose. Tables are snake_case; Prisma models map to them.
- `id uuid` primary keys, `created_at` and `updated_at timestamptz`. Broker numbers are never primary keys.
- Every table except `user_profiles` and `workspaces` has `workspace_id not null`. Parents have `unique (workspace_id, id)` and children use
  **composite foreign keys** `(workspace_id, parent_id)`, so the database refuses a link between two workspaces.
- Instants are `timestamptz` in UTC. `date` columns are reporting days in Asia/Manila, as the engine expects.
- Closed lists of values are text with a CHECK, spelled as in `types.ts`.
- Foreign keys between two records of one account (import row, deal or trade to its source) are checked at commit, so one delete can cascade.
- `user_profiles.id` has no foreign key to `auth.users`: Prisma cannot manage a key into another owner's schema. P2C creates and checks it.
- Normalized keys (`server_key`, `name_key`) are real columns, because Prisma cannot model an index on an expression.

## Tables

`?` marks an optional field.

| Table | Main fields beyond the conventions | Unique and check rules |
| --- | --- | --- |
| `user_profiles` | `id` = Supabase user id; name, display_name, bio, country, style, timezone, photo_file_id? | Email comes from Auth and is not copied |
| `workspaces` | owner_id, name, base_currency, reporting_timezone, revision, is_test | base_currency = reporting currency, one of the 10 supported codes (P2G-R; default `USD`), timezone `Asia/Manila` for now |
| `prop_firms` | name, name_key, code | (workspace, name_key) |
| `accounts` | prop_firm_id?, provider_name, broker, label, code, type, status, size?, login, server, server_key, platform, opened_on?, opening_balance?, currency (P2G-R, default `USD`), archived_at? | (workspace, server_key, login). currency one of the 10 codes, fixed once the account has trades or records. `size` > 0 and required for prop, null for live |
| `account_snapshots` | observed_at, balance, equity?, margin?, free_margin?, margin_level?, source | (account, observed_at, source) |
| `trades` | account_id, external_key?, ticket?, trading_day, opened_at?, closed_at?, source_timezone?, symbol, direction, entry/exit/stop/target price?, lots?, pips?, commission?, swap?, fees?, recorded_net, corrected_net?, initial_risk?, planned_rr?, planned_risk?, planned_reward?, strategy_id?, import_batch_id?, voided_at? | (account, external_key). Risks and lots > 0; closed_at >= opened_at |
| `strategies` | name, name_key, the 11 existing text fields, archived_at? | (workspace, name_key); "unassigned" refused |
| `strategy_accounts` | strategy_id, account_id | Primary key on both. A plan only |
| `journal_entries` | trade_id, notes, lesson, improvements (P2F-R) | (trade) |
| `ledger_entries` | account_id?, group, kind, amount, currency, entry_date, status, description?, reference?, recurring?, deductibility?, receipt_file_id?, source, external_key?, fx_rate_id? (P2G-R) | (account, external_key). amount > 0; fx_rate_id → (workspace, exchange_rates.id), restrict; see below |
| `exchange_rates` (P2G-R) | base_currency, quote_currency, rate_date, rate `numeric(20,10)`, source, reference?, supersedes_id?, correction_reason?, superseded_at? | 1 base = rate quote. Codes in the list and different; rate > 0; (workspace, supersedes_id) unique; guard trigger; see below |
| `payout_settlements` | pending_entry_id, received_date, receipt_entry_id?, amount, reference?, notes?, reversal_kind?, reversal_reason?, reversal_date?, reversed_at? | One row per receipt (P2E.1). receipt_entry_id unique; amount > 0; reversal all-or-nothing; guard trigger |
| `goals` | kind, scope_type, account_id?, strategy_id?, target, from_date, to_date, loss_basis?, firm_rule | Scope type matches the filled id; to >= from |
| `certificates` | account_id, title, type, issued_on, notes, file_id | (file) |
| `files` | bucket (`workspace-files` only), object_key `{workspace}/{purpose}/{random uuid}` (never the file id; P2H-R), purpose, original_name, mime, byte_size, sha256, status (`pending`, `validating`, `ready`, `rejected`, `failed`, `expired`, `deleting`; P2H-R), source (`upload` or `mt5_capture`), uploaded_by, client_key (retry idempotency), target_id, width, height, validated_at; P2H-R: write_token_sha256 (hash of the one-time server write token, only while validating), upload_deadline (end of the write window), failure_reason (`content`, `write`, `verify`, `record`, `interrupted`, `abandoned`); capture fields captured_at, capture_account_id, capture_side, capture_symbol, capture_timeframe, capture_deal_ticket, capture_position_id (P2H) | (bucket, object_key); (workspace, client_key). Checks: size per purpose (3 MB, strategy/profile 2 MB); `ready` needs sha256 and validated_at; token present exactly while `validating`; `validating` needs a deadline; failure reason only on cleanup states; an upload has uploaded_by and no capture field, a capture is a journal file with time, account and side; dimensions ≤ 16,384. Trigger `files_lifecycle` enforces the transitions (security.md, "P2H-R") and keeps identity and validated content unchanged. Triggers refuse a file of the wrong purpose in a link table and a capture account of another workspace |
| `journal_images`, `strategy_images` | parent id, file_id, position; category (Trade chart, Entry, Exit, Analysis, Annotated chart, Other) and source for journal | (file); (parent, position) since P2H, so at most 8 and 4 slots hold even under concurrent uploads |
| `account_connections` | account_id, method, status, broker_timezone?, last_success_at?, cursor?, ingest_token_hash? | (account) |
| `import_batches` | account_id, file_name, file_sha256, format, mapping, source_timezone, counts, status, confirmed_at? | Lookup index on (account, file_sha256) |
| `import_rows` | batch_id, line, raw jsonb, outcome, message?, trade_id?, ledger_entry_id? | (batch, line) |
| `trade_deals` | account_id, deal_ticket, order_ticket?, position_ticket?, type, entry, executed_at, symbol?, volume?, price?, profit, commission, swap, fee, raw_time, trade_id? | (account, deal_ticket). Source values are never updated (no UPDATE grant), so the trade link is written with the deal (P2I) |
| `sync_runs` | connection_id, started_at, finished_at?, status, counts, error_code? | |
| `audit_events` | actor_id?, actor_type, action, entity_type, entity_id, changes jsonb, request_id, created_at | Append-only: the app role may only insert and read |

Ledger checks:

- `group` keeps the nine existing values, and `status` must match the group as `STATUS` in `records.ts` defines.
- `account_id` is required for prop, live and transfer groups and optional for `overhead`, `overheadRefund` and `payable`.
- A transfer's `kind` is exactly Deposit or Withdrawal, because `signedAmount` reads its direction from the kind.
- Account records are USD. General records keep their own currency. The account's type must allow the group (checked in the transaction).
- A pending payout is one row (the request). Each receipt is a `payout_settlements` row with its own amount and date, or points to a received
  payout already recorded (same account and amount), so cash counts once. Status is derived from the receipts, never stored.
- Guard trigger `payout_settlement_guard` (P2E.1) locks the pending row, so concurrent receipts wait, and refuses active receipts above the
  requested amount, a receipt of anything but a pending payout, and any change except the received date of a linked receipt or one reversal.
  The app role may update only `received_date` and the reversal columns.
- `ledger_entries.deductible_amount` holds the confirmed part of a partially deductible expense: null, or above 0 and below `amount`.
- P2E: a demo account holds no account-specific entry (no column marks simulated cash); the server refuses it. A general entry may link one.

Exchange rates (P2G-R, migration `20261224000000_multi_currency`):

- Manual entries only, by the owner. Rows are immutable: the guard trigger `exchange_rate_guard` allows one change only, `superseded_at`
  from null to a time, once. The app role may update only that column.
- One active rate per currency pair and day, in either direction (EUR→USD and USD→EUR on one day are refused as contradictory). The trigger
  takes an advisory lock on workspace, pair and day, so concurrent inserts cannot both pass.
- A correction is a new row with `supersedes_id`, a reason and the same pair and day; it must replace a superseded row. The history stays.
- A ledger entry's `fx_rate_id` locks the rate used when it was saved. Deleting a rate that a record uses is refused (no delete grant, and
  the foreign key restricts).
- The migration adds columns with constant defaults and one empty table: no backfill, no rewrite of trades or ledger entries.

### MT5 synchronization (P2J, migration `20261224200000_mt5_automatic_sync`, applied 2026-12-24)

P2J-R1 (migration `20261225000000_automatic_trade_screenshots`, applied 2026-12-25) adds:

| Table / column | Purpose |
| --- | --- |
| `account_connections.capture_enabled`, `capture_entry`, `capture_exit` | Screenshot switches, default false; a CHECK allows any of them only with `capture_consent_at` |
| `account_connections.capture_consent_at`, `capture_revoked_at` | Explicit consent and its revocation |
| `connector_devices.paused_at` | Genuine Paused state, set by the connector's pause report, cleared by the next accepted sync |
| `connector_devices.capture_status` | Optional component state: disabled, not_installed, ready, unavailable, failed, not_permitted (MT5 reports Expert Advisors disabled for the account) |
| `account_connections.live_balance`, `live_equity`, `live_floating_pl`, `live_margin`, `live_free_margin`, `live_margin_level`, `live_credit`, `live_observed_at`, `live_positions_at` | Account figures of the newest connector message as MT5 reported them (overwritten, for Live MT5 Data only; the throttled `account_snapshots` history is separate). `live_positions_at` = newest message that also carried the complete position list. CHECK: balance and its time together |
| `account_symbols` | Broker `digits` (0-10) per account and symbol, for price display only |
| `trade_captures` | One row per (account, deal, side): identity (deal, position, order, symbol, side, execution and capture times, SHA-256, size), single-use ticket hash and expiry, held bytes until publication (then null), status authorized → received → publishing → published, or expired / rejected / withdrawn / limit / failed / unavailable; `file_id`, `trade_id`. Reasons include `queue_full` and `busy` (burst) and `device` (device revoked before publication). Trigger `trade_captures_lifecycle` forbids identity changes, backward moves and second writes of the bytes |
| `trading_events.kind` | Adds `sync_paused`, `sync_resumed` |

P2J-R (desktop connector) adds no migration: a browser authorization stores a `connector_devices` row in status `pairing` with the
account, MT5 login/server/currency and `approved_at` already set (allowed by the existing CHECK), and the claim moves it straight to
`active`. `pairing_code_hash` holds the desktop claim hash.

| Table / column | Purpose |
| --- | --- |
| `connector_devices` | One paired MT5 terminal per row: status `pairing` → `pending` → `active` → `revoked` (a CHECK ties each status to its fields), SHA-256 hashes of the pairing code and device token (64 hex, unique), reported MT5 identity (login, server, normalized server key, company, currency, trade and margin mode, server offset), terminal build and connection, `last_seq`, `last_batch_id`, `last_seen_at`, `last_success_at`, `last_error`, `backfill_done`, `sync_requested_at`, approval and revocation times. Never a password |
| `open_positions`, `pending_orders` | Latest broker lists, unique (account, ticket), replaced on each message, with observed time. Never realized P&L |
| `trading_events` | Normalized broker events, unique (account, event key); 10 kinds (position opened, TP/SL executed, stop out, partial/full close, connection lost/restored, sync stale, risk limit warning). Insert-only |
| `trade_deals` + `source` (`import`/`sync`, default `import`), `reason` (MT5 `DEAL_REASON`), `stop_loss`, `take_profit` (at entry), `risk_money`, `reward_money` | Broker evidence per deal |
| `trades` + `original_risk`, `original_reward` | MT5-computed money at the entry SL/TP; > 0 or null |
| `account_snapshots` + `credit`, `floating_pl` | Floating P&L as MT5 reports it (`ACCOUNT_PROFIT`) |

All new tables carry `workspace_id` with the composite foreign key to `accounts (workspace_id, id)`, RLS with workspace policies
(`trading_events`: select and insert only), and column-level UPDATE grants that never include `id`, `workspace_id` or `created_at`. Two
`SECURITY DEFINER` functions, `app.connector_device(token_hash)` and `app.connector_pairing(code_hash)`, return only (owner, workspace,
device) for a live exact hash; EXECUTE is revoked from PUBLIC and granted to `tradeaxis_app`. Additive only: existing rows get the defaults
(`source = 'import'`) and nulls; nothing is rewritten. 27 tables with RLS afterwards.

Indexes beyond keys (P2K.3 added `trade_deals (account_id, position_ticket)` and `trade_deals (account_id, type, executed_at DESC)`): `trades (workspace_id, trading_day)`, `trades (account_id, trading_day)`, `trades (strategy_id)`,
`ledger_entries (workspace_id, entry_date)`, `ledger_entries (account_id, entry_date)`, `account_snapshots (account_id, observed_at desc)`,
`audit_events (workspace_id, created_at desc)`, `exchange_rates (workspace_id, base_currency, quote_currency, rate_date)`,
`ledger_entries (fx_rate_id)`, `import_rows (trade_id)`, and every foreign key that no key above covers.

### Usage controls (P2K.4, migration `20261227000000_usage_controls`, applied 2026-12-26)

- **`usage_limits`:** storage bytes and connected accounts. One default row without a workspace; a row naming a workspace replaces it there.
- **`rate_limits`:** one row per counted key and window. **`usage_slots`:** places held by running imports and uploads. Both are unlogged
  (no write-ahead log; a database crash empties them) and hold minutes of data. Neither has a policy or a grant: only `take_rate`,
  `refund_rate`, `take_slot` and `release_slot` reach them.
- **Triggers:** `files_storage_quota`, `trade_captures_storage_quota` and `connector_devices_account_limit` refuse what would pass a limit
  (SQLSTATE TX001 storage full, TX002 larger than its reservation, TX003 too many unfinished uploads, TX004 connected accounts).

### Public accounts (P2K.5, migration `20261228000000_public_onboarding`, applied 2026-12-26)

- **`user_profiles`:** first and last name, unique `username`, `heard_from`, `onboarding` (pending or done), `guide_hidden`, `guide_done`. Existing
  profiles start as done with the guide hidden.
- **`user_consents`:** user, document, version, answer, database time. The app role may read and add its user's lines only.
- **`user_sessions`:** sign-in sessions, browser name, first and last use, end. Read-only to the app role; `touch_session` and `end_sessions` write.
- **`account_deletions`:** hash of the user id, counts, time. No policy and no grant; `delete_account` writes and `session_ended` reads it.

### Shared live figures (P2K.7, migration `20261229000000_shared_live_pictures`, not applied yet)

- **`live_pictures`:** one row per account with its newest picture, the connector's time and a version from the sequence `live_version`. Overwritten, never history.
- **`live_rooms`:** change counters per workspace, so other processes know when to load accounts, trades or connections again.
- **`live_watchers`:** which server process has a page of which workspace open. A stopped process expires.
- All three are unlogged, without a policy or a grant; only the `app.live_*` functions reach them. They are not in the user's data export, because the
  same figures are saved in `account_snapshots`, `open_positions` and `pending_orders`.
- **Trigger** `connector_devices_live_ended`: a device that stops being active blanks its account's picture in the same transaction.

## Entities evaluated and not given a table

| Entity | Reason |
| --- | --- |
| Workspace memberships | One owner per workspace today. All policies call one function, so sharing can be added there later |
| User preferences | Theme and display choices stay in the browser |
| Separate balance, equity and margin snapshots | One observation has one time; three tables could disagree |
| Trade corrections | `corrected_net` beside `recorded_net`, with old and new values in `audit_events` |
| Payouts, deposits, refunds, expenses, general records | One ledger. A second table would allow double counting |
| Expense categories | Fixed list in code plus free text in `kind`, as the UI works now |
| Recurring definitions | `reminders()` derives them from the latest payment. Stored copies could be counted |
| Calculated metrics and goal progress | Always derived |
| Open positions, pending orders | Added with automated synchronization (`mt5-integration.md`) |
| Original stop and target, screenshot capture metadata, manual-to-broker trade links, field overrides | Planned for P2H to P2J under the owner automation requirements (`mt5-integration.md`); shape decided with those migrations |
| Exchange rates | Added when conversion is approved: base, quote, rate_date, rate, source; unique on all but the rate |

## Frontend to database

| Frontend | Database | Note |
| --- | --- | --- |
| `Account` | `accounts`, `prop_firms`, latest `account_snapshots` | `balance`, `equity`, `observedAt` come from the snapshot. `name` = provider_name |
| `accountEdits`, `archived`, `deletedAccounts` | `accounts` row, `archived_at`, deletion | Fixture overlays disappear |
| `Trade` + `tradeRisks` + `attribution` | `trades` | `net` = corrected_net ?? recorded_net; `recordedNet` only when corrected |
| `CashRecord`, `cashEdits`, `deletedCash` | `ledger_entries` | `account: ""` = null |
| `Settlements` | `payout_settlements` | `applySettlements` keeps working on the mapped records |
| `Strategy`, `assignments` | `strategies`, `strategy_images`, `strategy_accounts` | Default plans come only from fixtures, so a real account starts with none |
| `JournalEntry` | `journal_entries`, `journal_images` | |
| `Goal.scope` | scope_type + account_id or strategy_id | Mapped back to "all", an id or "strategy:<id>" |
| `Certificate`, `EvidenceFile`, photo | `certificates`, `files` | |
| `TraderProfile` | `user_profiles`, Auth email | |
| Import review rows | `import_batches`, `import_rows` | Today only the imported trades are kept |
| `UiState` | none | Browser only |

A missing optional value is null, never zero or an empty default. The DTO mapper keeps the difference.

## Archive and deletion

- **Archive** sets `archived_at`. All records and totals stay. Strategies have the column, but their control awaits the owner
  (`docs/strategy-lifecycle.md`).
- **Permanent account deletion** is one server transaction: lock the account, count its links again, compare them with the counts and exact
  text the owner confirmed, then delete. A difference deletes nothing and returns the new counts.

| On account deletion | Rule |
| --- | --- |
| Trades, journal, deals, snapshots, connection, runs, imports, certificates, account goals, plans, account ledger entries, settlements | Cascade |
| General ledger entries linked to the account | Kept; the link is cleared before the delete |
| Strategies, prop firm, other accounts | Kept |
| Files of the deleted records | Marked `deleting` in the transaction, then removed from Storage |
| Audit | Audit lines never hold values (P2D: changed field names only), so none has to be removed; one event remains with ids and counts |

- The account key on `ledger_entries` uses NO ACTION, not SET NULL: a composite SET NULL would also clear `workspace_id`. The deletion
  transaction removes the account's own entries and unlinks the general ones first.
- The foreign keys still cascade, for the account's approved permanent deletion only. The app refuses to delete a pending payout with
  receipts or a received payout that is a receipt: a reversal corrects them and the history stays (P2E.1).
- A prop firm is never deleted while an account, archived included, refers to it (`RESTRICT`). Its accounts are moved or deleted first.
- Removing one imported trade sets `voided_at` and leaves every calculation. Its key stays, so importing the file again does not restore it.
- `strategy_id` uses RESTRICT on trades. A used strategy cannot be deleted.
- P2F: a trade's source is derived (Manual: no import batch and no external key; CSV: import batch; Sync: external key only). A manual
  trade's removal sets `voided_at` like an imported one. Strategies are archived with `archived_at`; plans and tagged trades stay.
  `trades.fees` holds execution fees other than commission and swap; the frontend `fees` is the sum of the recorded parts.
