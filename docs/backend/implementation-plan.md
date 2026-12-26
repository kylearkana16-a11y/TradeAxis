# Backend plan and progress

- **Phase:** P2D and P2D-R, accounts, prop firms and account connections saved on the server, with Demo/Real per account. Complete:
  PR #14 merged 2026-12-23 (main `82bfec99bf603d0e397e84e8dcddebdd6c3ca7d4`); the owner passed all 9 smoke checks on the official project.
  Status: P2D_ACCOUNTS_PROP_FIRMS_PERSISTENCE_COMPLETE.
- **Before it:** P2C, private authentication. Complete: the owner's real sign-in and Gmail delivery verified on 2026-12-23.
  P2B.3, database foundation: applied to the official project on 2026-12-21.
- **Earlier:** P2B.2R-FIX, official Supabase project corrected and verified. Complete. P2B.2R, old server commit superseded. Complete. P2B.1-2, CI. Complete. P2A, architecture and audit. Documentation only. Complete.
- **Frontend baseline:** `31e7cc2a3892341d3d6caca21801587690d3634e` on `main`.
- **Documents:** `architecture.md`, `database-schema.md` (with the entity diagram and data mapping), `financial-precision.md`, `security.md`,
  `migrations-and-ci.md`, `operations.md`, `mt5-integration.md`, `deployment.md`.

## Source of truth

This repository, branch `main` on GitHub, is the only source of truth. No other workspace or server is needed for development.

### Historical record: `db1b2f3`, superseded

- **Decision:** on 2026-12-21 the owner formally superseded the Manus workspace `/home/ubuntu/tradeaxis` and its commit
  `db1b2f3afb32af254b0e2df06143dbbb3afffca9` (P2B.2R). Do not search for it or try to recover it again.
- **It was never recovered or inspected.** Its contents are unknown, and nothing here claims to match or replace specific parts of it.
- **Searched on 2026-12-21, absent everywhere:** local branches, reflog, stash and unreachable objects; all GitHub branches, pull requests and
  push history (`main` began at `3612ded`); the usual folders on this PC and WSL Ubuntu. There was no access to the server itself.
- Nothing was deleted on any server.
- **What remains:** nothing in the official Supabase project, which has no app tables. Its migrations may have reached the retired project, which
  no longer matters.

## Supabase preflight: official project verified

Official project, set by the owner on 2026-12-21 (P2B.2R-FIX): `srrkstlurqsajqsikcwm`, https://srrkstlurqsajqsikcwm.supabase.co

Read on 2026-12-21 through the Supabase Management API, with the CLI account of this PC. No SQL was run and nothing was changed.

| Checked | Found |
| --- | --- |
| Project | `TradeAxis`, eu-west-1, PostgreSQL 17 (17.12), healthy, created 2026-12-21 |
| `public` schema | Exists, with no table, view, function or enum, so no relationship either |
| `app` schema | Does not exist |
| Migration history | No `supabase_migrations` schema and no `_prisma_migrations` in `public`. No `prisma`, `private`, `tradeaxis` or `drizzle` schema |
| `auth`, `storage`, `realtime`, `vault`, `extensions` | Exist, with Supabase's own objects |
| Storage buckets | None listed |
| Edge functions, preview branches | None |
| Backups | None listed; point-in-time recovery is off |

Compared with `database-schema.md`: 0 of the 22 proposed tables exist (earlier text said 23, a miscount), and nothing found conflicts with them. The first migration can start
clean, without a baseline.

Completed on 2026-12-21 in a read-only transaction, just before the first migration: no policy, custom role, extra schema, Auth user, bucket or
stored object. `public` held only Supabase's own `rls_auto_enable`, an event trigger that turns on row level security for new tables in
`public`. Supabase also grants browser roles full rights on every new table in `public`, so application tables never go there.

The query, for later checks; it only reads:

```sql
select 'schema' as kind, nspname::text as name from pg_namespace where nspname !~ '^pg_'
union all select 'policy', schemaname || '.' || tablename || ': ' || policyname from pg_policies
union all select 'role', rolname::text from pg_roles where rolname !~ '^pg_'
union all select 'grant', table_schema || '.' || table_name || ' ' || privilege_type || ' to ' || grantee
  from information_schema.role_table_grants where table_schema = 'public'
union all select 'auth users', count(*)::text from auth.users
order by 1, 2;
```

### Historical record: `sojvleebwyeuzuskeufw`, RETIRED

The owner replaced this project on 2026-12-21. Never inspect, link, query or migrate it. It was never opened: the CLI account did not list it,
so its contents are unknown.

## Migration readiness

One remote project is used (owner decision, 2026-12-21). A separate development project is not required; destructive tests run on local or CI
databases.

| Step | State |
| --- | --- |
| First migration `20261221000000_initial_schema` | Written and reviewed; deployed from empty on local PostgreSQL 17.12 |
| Schema, isolation and rule tests | 105 passed locally; CI runs them on Supabase's PostgreSQL |
| Rest of the preflight on the official project | Done, 2026-12-21 |
| Migration of the official project | Applied, 2026-12-21. Tables, keys, checks, indexes, policies and grants match the migration; all tables are empty |
| Second migration `20261223000000_account_environment` | Applied 2026-12-23 with the owner's approval (P2D-R, below) |
| Login for `tradeaxis_app` | Done, 2026-12-21. Verified through the transaction pooler: no superuser, no BYPASSRLS, no schema changes, no memberships, certificate and host name checked |
| Registration | Closed on the official project, 2026-12-21; a test registration was refused |
| Owner account and real email | Verified 2026-12-23: Gmail delivery, recovery, password, sign-in, persistence and sign-out (owner's 10 tests; Auth records below) |

## Sequence

The owner renamed the later phases; the approved order is now P2F-R, P2G (database analytics), P2G-R (currency conversion), P2H (private
files), P2I (MT5 CSV import), P2J (automatic MT5 sync), P2K (integration and security review), P2L (deployment). The table below is the
original plan, kept for its exit criteria.

| Phase | Scope | Finished when |
| --- | --- | --- |
| P2B.1-2 | CI and read-only preflight | CI done; preflight continued in P2B.2R-FIX |
| P2B.2R | Old server commit superseded | Done |
| P2B.2R-FIX | Official project corrected and inspected | Done, except the open checks above |
| P2B.3 | Rest of the read-only preflight, exact dependencies, Prisma schema, first migration, RLS, isolation tests | Deploys from empty; every table passes the A/B tests |
| P2C | Authentication, protected routes, demo and personal mode, current day | All existing browser tests pass in demo mode; personal mode starts empty; the owner signs in for real |
| P2D | Server-backed accounts, trades, ledger, settlements, strategies, goals, journal, audit | Engine results equal the in-memory results; deletion and conflict tests pass |
| P2E | Private files | Cross-user file tests and cleanup pass |
| P2F | Performance with large workspaces; server-side engine only if measured as needed | Slow-server measurements recorded |
| P2G | MT5 file import, corrections, import history | Repeated and simultaneous imports add nothing twice |
| P2H | Read-only MT5 synchronization | Reconnect, duplicate and time zone tests pass on a demo account |
| P2I | Production readiness: backups, restore test, monitoring, deployment | Owner authorizes migration and deployment |

Each phase starts only when the owner authorizes it.

## Owner decisions

| Decision | Recommendation | Needed by |
| --- | --- | --- |
| Paid backups | Manual backups are documented; decide on daily backups once real records matter | P2D |
| Enforced checks | A GitHub plan with branch protection for private repositories | Open |
| Branded emails | Live since 2026-12-23 through Gmail SMTP | Done |
| Rounding rule (`financial-precision.md`) | Half away from zero everywhere | P2D |
| Archiving strategies (`docs/strategy-lifecycle.md`) | Archive; delete only when never used | P2D |
| Audit detail after permanent deletion | Keep ids and counts only | P2D |
| Partly closed positions (`mt5-integration.md`) | One trade per closed position | P2G |
| Currency conversion | Off until a rate source is approved | Later |
| Public deployment | **Decided 2026-12-24 (permanent):** public multi-user app on Vercel; no private beta, invitation-only registration or allowlist; no per-user owner approval. P2K builds public readiness, P2L rotates exposed credentials and deploys (`deployment.md`) | Done |

## Verified and not verified

- Verified: the repository audit, npm versions, rounding results on Node 24, and the GitHub plan limits.
- From documentation and search summaries, not tested here: Supabase session, storage and RLS behavior, and Prisma 7 configuration.
- Verified in P2B.3 on local PostgreSQL 17: `set_config` in Prisma transactions, and Prisma's drift check beside the hand-written SQL.
- Verified in P2C: the same through the Supabase transaction pooler, with many users on the same connections.
- Still to test: storage policies calling `app` functions (P2E).

## P2C-R: real sign-in, 2026-12-21

Found on the official project, read-only: the first recovery link was opened 19 seconds after it was sent and confirmed the address, but its
code was never exchanged, so there was no session and no password. The next five requests were refused (`over_email_send_rate_limit`) while the
page said that a message was on its way. Site URL and redirect list are correct.

- Not proven: why that exchange failed. The app did not log it. The likely cause is a link opened in another browser, device or host name.
- Fixed: 127.0.0.1 and localhost had separate cookies; refused links gave
  one vague reason and no log line; the notice claimed a delivery.

## P2C-R2: Gmail SMTP, 2026-12-21

Read-only findings on the official project and in the app's log:

- A second message was sent at 14:51:47 UTC. Its link was opened 15 seconds later and refused with `bad_code_verifier`. The next request, at
  14:52:41, was refused with `over_email_send_rate_limit`. Still one account, no password, no session, no workspace row.
- So there are two causes. The hourly limit needs Gmail SMTP. The refused link means that the browser held the secret of another request:
  most likely another browser or Chrome profile than the one that asked. Not proven, but the same flow passes in CI within one browser.
- Changed: the branded recovery link works in any browser on this computer. It needs Gmail SMTP before Supabase accepts the template.
- 2026-12-23: the owner set Gmail SMTP and 10 messages an hour; the templates were pushed and Auth matches `config.toml`.

- 2026-12-23, owner's real test, all 10 checks passed. Auth records, read-only: one account, password set, recovery token used up, last
  sign-in 05:52:37 UTC, no session left after sign-out; one profile and one empty workspace created on the first visit. The app's log shows
  one refused request (`over_email_send_rate_limit`): a second request 44 seconds after the first, inside the one-a-minute rule.
- Supabase's own Auth log was not read: the CLI has no log command. Evidence is the Auth tables and the app's log.

## P2D: accounts, prop firms and account connections, 2026-12-23

Owner instruction "Proceed with P2D", narrowed to accounts and prop firms. **No migration:** the existing `prop_firms`, `accounts`,
`account_connections` and `audit_events` tables, keys and policies hold every approved field.

Built:

- `src/server/dal/accounts.ts`: every query runs in `withUser` as `tradeaxis_app`, and the workspace comes from the verified user id, never
  from input. Ids from the browser only select records inside that workspace; an id of another workspace answers "no longer exists".
- `src/server/actions/accounts.ts`: server actions start with `requireUser()`, validate again on the server (`src/lib/accounts/account-input.ts`),
  and answer with a typed result. Faults log only a code (`db: ...` lines) and tell the owner that nothing was changed.
  The repository has no Zod; validation follows the existing hand-written convention.
- Amounts travel as exact decimal text from the form to `numeric(20, 2)` and back; the UI converts to numbers for display only.
- The workspace layout reads accounts and firms on the server. A failed read is shown as an alert on every page, never as an empty
  workspace, and nothing synthetic takes its place. Pages show loading and empty states.
- Prop firms: a saved row. Added on the Prop Firms page or found by name when a prop account is saved; names that differ only in letter case
  or spacing are one firm (`name_key`). Renaming a firm renames it on its accounts. A firm with any account, archived included, is never
  deleted; the owner moves or deletes the accounts first. Editing an account's firm name moves it to that firm.
- Accounts: create, view, edit (id unchanged; prop and live never switch), archive, restore, and permanent deletion. Each new account gets an
  `account_connections` row, `method = manual`, `status = never`; the pages say "manual / not connected".
- Permanent deletion: one transaction locks the account, counts its records again, compares them and the exact text `DELETE <label>` with
  what the owner confirmed, unlinks general expenses, deletes the account's ledger entries, then the account (cascade). Any difference deletes
  nothing. Records of the current visit that are not saved yet are counted with the saved ones and removed in the browser.
- Audit: one line per change with the changed field names only, never values, so nothing has to be erased after a deletion (the app role
  cannot change audit lines). Deletion keeps ids and counts, the owner's recommended rule.
- Fee and deposit fields of the account form are disabled in personal mode until the P2E ledger; nothing is dropped or claimed as saved.
  The demo keeps them.
- Not saved yet, so still for the visit only in personal mode: trades, financial records, strategies and their account plans, goals,
  journal, certificates, profile edits. Balances and equity stay unknown until snapshots exist.

Verified on 2026-12-23, read-only on the official project: owner account and personal workspace exist; registration and anonymous sign-in off
(`supabase/config.toml`); 22 tables, all with row level security; no browser grants; `tradeaxis_app` without bypass or superuser; one applied
migration; no firm, account, connection, trade, ledger entry or audit line.

Backup readiness: the procedure is in `operations.md`. This computer has no `pg_dump` 17, so the first manual backup needs the PostgreSQL 17
client tools. The project holds no record yet; make the first backup once the first real accounts exist.

Tests: unit 176 (9 new), database 124 (16 new: CRUD, exact decimals, duplicates, archive, deletion with recount and rollback, firm rules,
another user's reads, writes and links refused, restricted role). Personal browser tests in CI (`tests/auth/workspace-accounts.spec.ts`)
sign in, create, edit, reload, sign out and in, archive, refuse a firm deletion, delete with the exact text, and leave nothing behind.

Accepted by the owner with P2D-R (below).

## P2D-R: owner account verification and demo support, 2026-12-23

The owner registered "ACG Free Trial 50K" through the app. Verified read-only on the official project (read-only transaction through
`DIRECT_URL`): one workspace, owned by the only Auth user, not a test workspace; one firm, Alpha Capital Group (`ACG`, key
`alpha capital group`); one account `6f68167f-aef9-4158-af8e-f6851ca31a00` in that workspace and firm: Prop Evaluation, Created, size
50000.00, MT5, login 3145096, server ACGMarkets-Main, opened 2026-12-23, no opening balance, not archived; one connection, manual, never
synchronized, no cursor or token; audit `prop_firm.created` and `account.created`; no snapshot, sync run, trade or ledger entry.

Built:

- Migration `20261223000000_account_environment`: `accounts.environment` (`real` or `demo`, default `real`) and `accounts.stage`
  (`Free Trial` or null). Check: a Free Trial is a demo Prop Evaluation. Columns only; a constant default rewrites no row. No new table,
  grant or policy (the app role's table-wide grant and the existing policies cover them).
- One rule set in `src/lib/accounts/environment.ts` for forms, server validation and the database check. The forms offer "Free Trial" as a
  stage and an Environment choice; the server validates both again.
- Lifecycle status (Created, Active, Breached) and broker connection are separate. The connection label comes from `account_connections`:
  "Manual / Not connected" until a synchronization has succeeded (`last_success_at`). Nothing writes that column yet.
- Demo results stay out of real portfolio totals by default: `accountsInScope` drops demo accounts from the All, Prop and Live groups, so
  Overview, Finances, Calendar, Analytics, Reports and Prop Firms totals leave them out. Chosen alone, a demo account shows its own results.
  Lists and selectors use `accountChoices`, which keeps it, marked "· Demo". A subtle Demo badge is on the row and the account header.
- Accounts page: one footer instead of two (in personal mode both showed the same private-workspace notice).
- Backup readiness: PostgreSQL 17 client tools, the first manual backup and a restore test (`operations.md`, backup log).

Tests: unit 186 (10 new), database 126 (2 new: persistence of demo and Free Trial with the same id, firm and connection; the database
refuses a real Free Trial, a funded Free Trial and an unknown environment). The personal browser spec creates a demo Free Trial (a real one
is refused), checks the badge, "Manual / Not connected", the single footer, every selector, the edit form and persistence after signing out
and in.

Applied 2026-12-23 with the owner's approval:

- Preflight: CI green on PR #14; migration file SHA-256 `61b295f63e5a241d060e075c4c2de29bdfea8eebd6553881c9641040984c1b95`, the
  checksum Prisma recorded; rehearsal on a restored copy of the real data passed; fresh backup taken and restore-tested (`operations.md`);
  `db:status` showed the official project's session pooler and exactly this pending migration.
- After `db:deploy`: history holds both migrations, none rolled back; `environment` text not null default 'real', `stage` text null;
  `accounts_environment_check` and `accounts_stage_check` present and validated; 22 tables, all with RLS; 84 policies; no browser grant;
  `tradeaxis_app` neither superuser nor bypassing RLS; every row and id unchanged (1 workspace, 1 firm, 1 account, 1 connection).
- Classification: one transaction as `tradeaxis_app` under RLS with the owner's claims, matched on id, workspace, firm, login 3145096,
  Prop Evaluation, real and no stage; exactly one row changed to demo / Free Trial; one audit line `account.updated`, fields
  `environment`, `stage`, source "P2D-R owner-authorized classification". Id, owner, workspace, firm, MT5, server, size, status and the two
  earlier audit lines are unchanged. Paid evaluations stay Real Prop Evaluations; a real classification never makes firm capital owned.

Environment filter (`EnvironmentSelect`, UI state `environment`, Real on every visit; shown only when a demo account exists): Real, Demo or
Real and demo, on Overview, Calendar and Analytics, independent of the finance type, account, period and strategy filters. One rule,
`accountsInScope(accounts, scope, environment)`, feeds Overview, Analytics, the monthly chart, the calendars and period performance. An account
chosen on its own always shows its own results. Cash flow, payouts and financial ROI count real accounts only, whatever the filter
(`cashInScope`, Analytics cash). With both environments, P&L is combined but labelled "Real and simulated results", and balance, growth,
drawdown and returns are unavailable (`UNAVAILABLE.mixedEnvironments`), so demo capital is never added to real capital.

Account page in a personal workspace: the sample-data notice is replaced by the real connection state ("Manual / Not connected", nothing
synchronized); balance and equity say "No broker snapshot" until one exists.

Tests after the filter: unit 189, database 126, typecheck and lint; the personal browser spec also checks Real by default, the Demo and All
notices, the account notice and "No broker snapshot".

Limitations: no MT5 synchronization exists, so no balance, equity or snapshot is shown for any saved account; the environment filter is not
on Journal, Finances, Reports or strategy pages (they count real accounts, or the one account chosen); the choice is not remembered between
visits.

Closeout 2026-12-23: two CI runs failed in the personal browser spec only, on its own expectations (with only the demo account in the
workspace, Real and demo is not a mix and shows "Simulated results"; then a mis-encoded "·" in the test file). Both fixed in the test; the
mixed case stays covered by unit tests. All 8 checks green on `9d5dcf0`; PR #14 merged as `82bfec99bf603d0e397e84e8dcddebdd6c3ca7d4`,
local main equal to origin/main. The owner's local server was stopped, rebuilt in personal mode and restarted on http://localhost:3000; a
read-only check afterwards matched the post-migration state (1 account, demo / Free Trial, same id; 3 audit lines; 22 tables with RLS). The
owner passed all 9 smoke checks (Accounts row, account page, Overview Real/Demo/All, Calendar, Analytics, persistence after signing out and
in, mobile layout). Not deployed to Vercel. MT5 synchronization is not built.

Status: **P2D_ACCOUNTS_PROP_FIRMS_PERSISTENCE_COMPLETE**.

## P2E: financial ledger, 2026-12-23

Owner instruction "Proceed with P2E implementation only". **No migration:** `ledger_entries` and `payout_settlements` (first migration)
already hold every approved field, check, composite key and policy. Read-only preflight on the official project: both migrations applied,
22 tables with RLS, 84 policies, no browser grant, `tradeaxis_app` neither superuser nor bypassing RLS, the ACG account unchanged (demo /
Free Trial), 3 audit lines, no ledger row. No remote write, so no backup was needed.

Built:

- One source of truth: `src/server/dal/ledger.ts`, through `withUser` as `tradeaxis_app`, the workspace found from the verified user. The
  layout reads the ledger with the accounts; a failed read shows the workspace as not loaded, never as empty. Shared helpers moved to
  `src/server/dal/core.ts`.
- Validation: the server runs the same builders as the forms (`buildFinancialRecord`, `buildGeneralRecord`, `buildSettlement`) against the
  workspace's own accounts, with the Manila day as today, and stores the exact decimal text typed (`exactMoney`), never a float.
- Create uses the id the form chose when it opened, so a repeated submission saves one row and one audit line. Edit keeps the id and audits
  the changed field names. Delete needs the exact text `DELETE <type> <amount>`; its settlement goes by cascade, so a payout it settled is
  pending again. Audit lines never hold values.
- Settlement: one transaction locks the pending row; a repeat of the same settlement is answered as done, a different one refused. An existing
  receipt is linked only when the owner chose it and `recordedReceipts` accepts it (same account and amount, on or after the pending date,
  not linked yet); with several matches the form asks which one, never guesses. A settled payout's date correction moves the settlement; a
  linked receipt keeps its account and type. No partial settlement, amount adjustment or undo.
- Account form: fee and deposit fields enabled. `parseInitialRecords` validates them; the account, connection and entries are one
  transaction, so a failed ledger write saves no account. Edits never create entries; size and opening balance are never a deposit.
- Demo isolation without a schema change: a ledger row has no "simulated" mark, so a demo account takes no account-specific record (fee,
  deposit, withdrawal, payout, refund), refused by the shared builder, the form and the server. A real cost of testing is a general expense
  and may link the demo account: `cashInScope` now counts such a record once in All Finances (before, it was dropped with the demo account).
- Receipts (files) are refused in personal mode until file storage exists; the reference field holds the receipt number.

Category mapping: challenge fee = Evaluation fee; reset/retry = Reset fee; TradingView, FX Replay, VPS, education = general categories;
platform fees = Broker platform fee (live) or Trading software; EA/software = Trading software or a custom category. Owner decision
2026-12-23: no dedicated paid prep expense category; the existing categories stay as they are. A firm is associated through the account;
a general record has no firm-only link (no column). Partial deductibility stays a review label with no amount or percentage.

Currencies: account records are USD; general records keep their currency and never join USD totals (counted as excluded). No conversion.

Tests: unit 203 (14 new), database 144 (18 new: every type, exact storage, idempotency, invalid input, correction, deletion, atomic
account + fee with rollback, payouts and repeats, matching, demo isolation, account deletion, another user refused, engine reconciliation).
The personal browser spec saves a real account with its fee, a demo-linked general expense, a pending payout marked received, checks totals
after a reload and no browser storage, deletes by exact text; CI checks that no ledger row or settlement remains.

## P2E-R: finance scope, account-specific form, Deductibility Review, 2026-12-23

Owner decisions: Finances record actual money only; Deductibility Review stays as an optional record-keeping label. **No migration.**

- Real accounts only in every actual-finance selector: the Finances account filter, the account-specific account list, the optional
  linked account of a general record, and the account and firm choices of the financial reports. A filter or report scope left on a demo
  account reads as All accounts. Demo accounts stay in Accounts, Overview, Calendar, Journal, Analytics, Strategies and trading reports.
- A real account is eligible whatever its platform or connection (Manual / Not connected included); archived accounts follow the existing
  rule (offered only for the record that already uses them). The account type decides the types: prop = fees (evaluation, reset,
  activation, subscription, other), payout pending or received, refund; live = deposit, withdrawal, account expenses.
- Without a real account the form opens on General records with no linked-account field; Account-specific shows "No eligible real
  accounts", a Go to Accounts link and a disabled save.
- Server (`buildGeneralRecord`, `validated`): a new or moved link from a general record to a demo account is refused. A record saved with
  a demo link before this rule keeps it when corrected and still counts once in All Finances; nothing is unlinked or deleted.
- Deductibility: stored values unchanged (database check `unreviewed | potential | partial | non`), shown as Needs review, Deductible,
  Partially deductible, Non-deductible. Offered only on expenses (prop and live account expenses, general expenses), never on deposits,
  withdrawals, payouts or refunds. Unset = Needs review. It changes no amount or total. **Limitation:** a partial review stores no
  amount or percentage, so reports show partially deductible records at their full amount and never derive a deductible portion.

Tests: unit 206 (+3), database 145 (+1; the demo-link case now expects refusal and covers the historical link), personal browser spec
updated (Finances filter without demo, empty state, type-dependent review control). Screenshots (demo-mode preview, browser storage
only): `artifacts/p2e-r/`, 60 checks over desktop and mobile in both themes.

## P2E.1: advanced financial ledger, 2026-12-23

Why a migration: `payout_settlements` allowed one row per pending payout (unique `workspace_id, pending_entry_id`), held no amount and no
reversal, and `ledger_entries` had no place for a deductible part. Migration `20261223100000_partial_payout_settlement` (forward only):
drops that unique key for an index, adds `amount` (backfilled: the linked receipt's amount, else the requested amount the settlement
completed), `reference`, `notes`, the reversal columns and `ledger_entries.deductible_amount`, with checks, the guard trigger and narrower
update grants. No row removed or rewritten except the backfill; RLS policies, foreign keys and the cascade for account deletion unchanged.
Official project at the gate: 0 ledger rows and 0 settlements, so the backfill touches nothing there.

Rules: see `docs/analytics/data-contracts.md` (payout settlement, reversal, deductibility). Server: `recordPayoutReceipt` and
`reversePayoutReceipt` in `src/server/dal/ledger.ts`, one transaction each, pending row locked; the receipt id is chosen by the form, so a
repeated submission saves nothing. Audit: `payout_receipt.created`, `payout_receipt.linked`, `payout_receipt.reversed` (kind, field names,
no amounts), `ledger_entry.updated` for review changes. UI: Record payment (amount, date, reference, notes, optional link) and a Payout
settlement drawer (requested, received, outstanding, status, receipts, Reverse) in Finances.

Rollback: before the migration is applied, nothing to undo. After it, forward fix only; a manual reversal would need the unique key back,
which fails as soon as any request has two receipts. Recovery is the pre-migration backup (restore test required at the gate).

Tests: unit 213, database 148 (cases A-J on the restricted role, concurrent receipts, database guard, RLS), browser: partial payment,
over-payment refusal, recording-error and returned-money reversal (demo), two-part payment on the server (personal spec, CI).

Limits: a receipt is reversed whole, not in part; an error-reversed linked receipt cannot be linked again to another request; editing the
requested amount after a receipt is refused (reconciliation of a changed request is a later task); payouts stay USD per account.

Release, 2026-12-23: owner approved the migration. Pre-checks passed (official project, checksum `41610404`, only this migration
pending, 8/8 CI on `900a21c`); fresh backup `tradeaxis-{app,auth}-2026-12-23-pre-p2e1-apply.dump` (outside Git) restored locally without
error. Applied with `prisma migrate deploy`; every app table count unchanged, no financial entries added, ACG account still Demo / Free
Trial, RLS on all 22 tables, `tradeaxis_app` not superuser and without BYPASSRLS, receipt amount update refused, reversal columns
updatable. PR #19 merged, main `f9e8003`; personal build on localhost:3000. Owner acceptance passed 2026-12-23 on an isolated demo
preview ($2,500 requested, $1,500 + $1,000 received, Fully Received, one reversal, overpayment and duplicate refused, $100 expense with
$40 deductible). Status: P2E1_ADVANCED_FINANCIAL_LEDGER_COMPLETE.

For P2K: `tradeaxis_app` keeps the pre-existing table-wide UPDATE on `app.ledger_entries` (all columns, including `id`, `workspace_id`,
`created_at`). Not changed by P2E.1; RLS still confines writes to the user's workspace. Review and narrow it in P2K.

## P2F: trades, journal and strategies, 2026-12-23

Branch `feat/p2f-trades-journal-strategies`. **No migration**: `trades`, `trade_deals`, `strategies`, `strategy_accounts`,
`journal_entries` and `audit_events` of the first migration already hold every field, with RLS and the restricted grants.

- **Server:** `src/server/dal/trading.ts` and `src/server/actions/trading.ts`. Every call runs in `inWorkspace` (verified session,
  workspace found on the server, one transaction under RLS as `tradeaxis_app`). A browser id only selects inside that workspace; an id of
  another workspace is "missing" or, for a create, "duplicate" with no detail. Writes name their columns: never `id`, `workspace_id`,
  `created_at`, `external_key`, `ticket` or `import_batch_id`. Each change writes one audit line with field names only.
- **Reads:** the workspace layout reads accounts, ledger and trading together (`listTrading`): trades not voided, every strategy
  (archived included, so tagged history keeps its name), plans and journal notes. A failed read shows the workspace as not loaded.
- **Manual trade** (creation removed by P2F-R below; correction of historical records stays) (`src/lib/trades/manual-trade.ts`): account of the workspace and not archived,
  instrument, Buy/Sell, closing time (Manila, stored as UTC; `trading_day` = Manila closing day), optional opening time, lots, prices, stop,
  target, costs, initial risk and planned ratio. Empty stays null. P&L is entered **net** (costs recorded, never subtracted again) or
  **gross** (commission, swap and other fees all required, subtracted once in whole cents; a negative swap is a credit). The form chooses
  the id once, so a repeated submission saves one trade. No broker identifier is ever written for a manual trade.
- **Source** is derived, not stored: Manual = no `import_batch_id` and no `external_key`; CSV = an import batch; Sync = an external key
  without a batch. Only Manual is implemented.
- **Correction** (manual trades only) keeps the id, creation time, journal and strategy; it replaces the entry, so an earlier net
  correction is folded in (`corrected_net` cleared). Imported or synchronized trades keep their broker values; only risk, plan and
  `corrected_net` change (`saveTradeRisk`). **Removal** sets `voided_at` after the exact text `REMOVE <SYMBOL>`; row, journal and audit stay.
- **Realized R** = net P&L / initial risk, computed by the existing engine (`r-multiple.ts`), never stored. Missing risk = N/A with
  coverage; planned ratio stays separate. Win rate, profit factor, expectancy, retention and breakeven are unchanged.
- **Journal**: notes and lessons per trade (`journal_entries`), saved apart from trade values. Screenshots and strategy reference images
  are not stored until P2H; the pages say so and the strategy image field is disabled in personal mode.
- **Strategies**: create, edit, archive, restore; names unique per workspace, case ignored, "Unassigned" reserved, archived names stay
  reserved. Archived: kept for tagged trades and figures, out of new tags and new plans, listed under "Archived". No strategy is seeded.
- **Plans** (`strategy_accounts`): many strategies per account and one strategy on many accounts. A plan never tags a trade; removing one
  keeps every attribution. A trade has one primary strategy or Unassigned, set only by the owner.
- **Scope**: Journal, strategy list and strategy page follow Real (default) / Demo / All, with the simulated or mixed notice. Demo trades
  persist; no trade writes a ledger record, so demo or real trading P&L never reaches cash totals. Finances selectors are unchanged.
- **Tests:** unit `tests/unit/manual-trade.test.ts`; database `tests/db/trading.test.ts` (persistence, exact decimals, idempotency,
  correction, risk, removal, imported-trade refusal, strategies, plans, archive, scope, ledger separation, User A / User B, RLS and role);
  personal browser `tests/auth/workspace-trading.spec.ts` (CI only); CI checks trades, journal entries and plans are back to 0.
- **Limitations:** CSV import in personal mode still lasts for the visit only (P2I); no screenshots (P2H); no database analytics (P2G);
  no MT5 import or sync (P2I, P2J). A partial close, several deals per position, netting, hedging and broker adjustments are mapped through
  `trade_deals.position_ticket` to one stable trade by rules written with P2I/P2J; one deal is never assumed to be one closed trade.

## P2F-R: automation-only journal, 2026-12-23

Permanent owner decision: "TradeAxis does not support manual trade creation. Trading execution records originate from authorized broker
synchronization or supported broker CSV imports. Journal annotations remain editable." It supersedes every manual-entry fallback.

- **Removed:** the Journal "Add trade" button and form, `createManualTradeAction`, `createTrade` and the data function `createManualTrade`.
  No action, route or data function inserts a trade; a stale client request to the old action id finds no action. Tests prove it (DB test
  of the module and actions, a CI step on the build's server action manifest, and a browser check of every trading page).
- **Kept:** every stored trade, id, journal entry, strategy attribution, risk value, audit line and derived Manual source. The audited
  correction (`correctManualTrade`) and removal of historical manual records stay. Shared persistence (`toTrade`, `lockedTrade`, the
  `trades` table and its keys) stays for P2I and P2J. No table or field was removed.
- **Unified Edit Journal** (`trade-detail-view.tsx`): read-only trade information (account, server, ids, instrument, direction, volume,
  times, prices, original SL/TP, costs, gross and net, outcome, source) and automatic risk figures; editable strategy, notes, lessons
  learned, improvements, supplemental risk annotations and session-only screenshots; Cancel and one Save Journal. `saveJournalEntry`
  writes strategy, risk annotations and text in one transaction (all or nothing), audited by field name, and never an execution column.
  Saving state, accurate success and error messages, double-submit protection and an unsaved-changes warning. Images still last for the
  visit only (P2H); automatic capture is shown as not available (P2J).
- **Net correction** of an imported or synchronized trade is its own audited action (`correctTradeNet`, `trade.net_corrected`), never
  part of Save Journal; a journal save keeps an earlier correction.
- **Figures** (`src/lib/trades/journal-figures.ts`): realized R = net P&L / original monetary risk (shared engine), risk % of account
  size, achieved RR (winners only), outcome. Missing risk = N/A, never inferred and never -1R. Planned RR stays separate.
- **Status:** Journal shows how trades arrive, each account's real sync state (Connected only after a successful sync) and, for an empty
  workspace, "No trades available. Connect your trading platform to synchronize your trading history." No connection action is shown.
- **Migration** `20261223200000_journal_improvements`: adds `journal_entries.improvements text NOT NULL DEFAULT ''` (owner chose a
  separate column). Additive, catalog-only default, existing rows unchanged, covered by the existing grants and RLS. Applied to the official
  project only after owner approval, with the usual backup and checks.
- **Tests:** database tests use synthetic trades inserted by the test administrator; the personal browser spec inserts them into the
  disposable CI stack through `LOCAL_URL`. No test-only endpoint exists.

**Released and accepted (2026-12-23):** migration `20261223200000_journal_improvements` applied to the official project with the owner's
approval (checksum `ac46ab00…d828`); backup `pre-p2f-r` taken and restore-tested first; trades, journal entries, strategies, accounts and
audit lines unchanged (content hashes), 22/22 tables with RLS, policies and grants unchanged; PR #23 merged, release main `e82e094`. The
owner accepted P2F and P2F-R (closeout PR #24). Manual trade creation stays removed; the owner automation requirements in `CLAUDE.md` and
`mt5-integration.md` stay in force.

## P2G: database-powered analytics, 2026-12-23

Audit result: in personal mode every page already computed from saved records. The personal build replaces the demo fixtures with an empty
module (`next.config.ts`), the workspace layout reads the records on the server under row level security, and Overview, Calendar,
Monthly Analytics, Accounts, Prop Firms, Strategies, Analytics and Reports all run the one shared engine on them. P2G therefore tightened
that path instead of adding a second engine or new tables.

- **One read** (`src/server/dal/analytics.ts`, `loadWorkspaceRecords`): firms, accounts, the ledger with settlements and reversals, closed
  trades with risk and strategy, strategies, plans and journal notes in one transaction (was three), so every view computes from one
  consistent moment. Workspace from the verified user id; `tradeaxis_app` role; reads only. A failure shows the workspace as not loaded,
  never empty and never sample data.
- **Snapshots:** an account's balance, equity and snapshot time come only from its newest row in `account_snapshots` (none exist before
  P2J). Without one they stay unknown (N/A); nothing is derived from P&L.
- **Reports:** trading reports now offer Real (default) / Demo / All when a demo account exists, with the environment named in the report
  ("Simulated results", or "Mixed results … capital and returns are not combined"). Financial reports stay real only. Personal exports no
  longer carry `_DEMO` in file names; the portfolio CSV status is `SAVED_RECORDS_NOT_BROKER_VERIFIED`; the methodology says saved records.
- **Labels:** the account "Sample" badge, "sample trades" count, "Synthetic / manual" data source, trade source "Synthetic data" and the
  export button title no longer appear in personal mode. Demo texts are unchanged.
- **Unchanged:** formulas and metric definitions (realized R per trade and summed, N/A without risk, planned and achieved RR apart, costs
  counted once inside the recorded net), finance rules of P2E and P2E.1, the UI design, and the automation-only journal (no trade creation).
- **Invalidation:** a confirmed save replaces the record in the one client store, and every view recomputes from it; a reload reads the
  database again. No cache is shared between users or workspaces.
- **Tests:** database `tests/db/analytics.test.ts` (one read equals the separate reads and writes nothing; December P&L identical on
  Calendar weeks and month, Monthly Analytics, Overview and report CSVs; signed R sum, coverage, different risks, break-even and partial
  loss; Real/Demo/All and account scopes; general expense once, pending and partial payout, reversed receipt, no ledger rows from trades,
  EUR kept apart; snapshots; journal risk and strategy updates; another workspace reads nothing; empty and missing workspace). Unit
  `tests/unit/database-analytics.test.ts` (report environments, financial reports real only, report labels, snapshot mapping).
- **Migration:** none.
- **Not in P2G:** currency conversion (P2G-R; other currencies stay separate), stored screenshots and files (P2H), CSV import (P2I),
  broker balance, equity, margin, open positions, floating P&L and MAE/MFE (P2J; shown as unavailable).

**Released and accepted (2026-12-23):** PR #25 merged, release main `ce6dbb5`, no migration. Reported validation: unit 243 and
database 170 locally, demo-preview browser checks 38/38 (six pages, both themes, desktop and mobile, no horizontal overflow), personal
browser suite and all 8 CI checks green. The owner accepted P2G. Known limitations kept on record: personal-mode page load times were not
measured (they need the owner's sign-in; demo dev-server loads of 1.7 to 7 s are not representative), and the calendar screenshot script
captured only one display mode. Screenshots stay local (`artifacts/p2g/`, gitignored).

## P2G-R: historical multi-currency conversion, 2026-12-24

- **Currencies** (`src/lib/finance/currency.ts`): USD, PHP, EUR, GBP, JPY, AUD, CAD, SGD, CHF, NZD; JPY has no decimals. General records
  keep their own currency; account records and payouts stay USD; an account has its own currency (trades, risk, size, balances), fixed
  once it has trades or records.
- **Reporting currency:** the workspace `base_currency`, default USD, chosen in Settings → Workspace (audited). Converted values are always
  labeled in it; nothing is relabeled.
- **Rates** (`app.exchange_rates`): entered by the owner (date, pair, rate, source, optional reference). Validation: supported codes, two
  different currencies, date not in the future, positive decimal with at most 10 + 10 digits (no exponent, no zero, no negative, no
  NaN/Infinity), one active rate per pair and day in either direction. Immutable rows; a correction supersedes with a reason and may reprice
  the records locked to the old rate (each audited). No rate API, no scheduler, no backfill.
- **Rate-version policy (verified at release):** a financial record saved with a rate is locked to it; a later rate or a correction never
  changes it unless the owner ticks the reprice option (each moved record audited; the superseded row is kept). Trades store no rate:
  trading P&L, calendars and reports convert with the *active* revision of the trade's closing day, computed live (no stored trading
  snapshots). A new rate only converts records that had none (one active rate per pair and day). A correction is therefore the only way a
  converted trading result changes; it needs a reason, is audited, and its form lists every trade and unlocked record it reconverts and
  requires a confirmation tick before saving (`followingRate`). Trading conversions are not immutable; locking them would need a
  `trades` rate column and a new migration. Realized R, risk and returns stay native and never change with rates or the reporting currency.
  Account-specific records and payout settlements stay USD (settlement currency), separate from the account currency; no cross-currency
  settlement exists.
- **Engine** (`src/lib/finance/fx.ts`): one conversion pass in the client store; every page, chart, calendar, report and export reads its
  result. Rules in `docs/analytics/metric-definitions.md` (Currency conversion). Unconverted records are excluded from totals and disclosed
  by an "Incomplete conversion" banner, row notes and report notes.
- **Forms:** the financial record form shows the rate of the chosen date and the equivalent, or lets the owner type a rate and source that
  are saved with the record and lock to it. Account setup and edit have a currency select (personal mode).
- **Reports:** traceability per record (original amount, original currency, rate, rate date, source, status); converted totals in the
  reporting currency; partial totals named as partial; print fits A4 and Letter.
- **Unchanged:** every approved formula; realized R (native); returns (native, mixed currencies N/A); real/demo split; partial payout and
  deductibility rules; UI design.
- **Migration** `20261224000000_multi_currency` (checksum `ba288427d586f41b730bbb3dde3995cfeb3491ab6db89e507469166a8aa8921d`): widens the
  `workspaces.base_currency` check to the 10 codes; adds `accounts.currency` (default USD) and `ledger_entries.fx_rate_id`; creates
  `exchange_rates` with checks, guard trigger, RLS, three policies and grants (SELECT, INSERT, UPDATE of `superseded_at`). Additive: no
  existing row is rewritten. Rehearsed on the restored `pre-p2g-r` backup (no drift, data unchanged) with a tested rollback script for use
  before any non-USD data exists; afterwards fix forward. **Applied to the official project 2026-12-24 after owner approval** (fresh
  backup `*-2026-12-24-pre-p2g-r-apply.dump` restore-tested and rehearsed; official result identical to the rehearsal: 5 migrations, 23
  tables with RLS, 87 policies, 81 grants, every existing table's content hash unchanged, account USD, 0 rates).
- **Tests:** unit `tests/unit/multi-currency.test.ts` (cases A–Q and S of the phase brief, display, CSV traceability, native
  returns); database `tests/db/currency.test.ts` (catalog, refusals, locks and corrections, duplicates and concurrency, repricing, cross-page
  reconciliation, persistence, workspace isolation); the automation-only case stays covered by `tests/unit/manual-trade.test.ts` and
  `tests/db/trading.test.ts`; print on A4 and Letter by `tests/e2e/reports.spec.ts`.

## P2G-R-S: credential redaction fix and owner decision, 2026-12-24

- **Cause:** part of the `postgres` and `tradeaxis_app` database passwords appeared in one local tool output on 2026-12-23 (blocklist
  filter over `.env.local`). An earlier full disclosure of the `postgres` password and Supabase keys in the 2026-12-21 setup chat is recorded
  alongside. Full record,
  verification scope and residual risk: `docs/backend/security.md`, "Incident record".
- **Owner decision:** credential rotation declined; existing database credentials, API keys and SMTP credentials retained. Rotation is
  **not done** and must not be marked complete. The residual risk is recorded and accepted by the owner.
- **Fixed:** allowlist redaction (`scripts/redact.mjs`), `npm run env:check`, no raw setting into `new URL()` (`prisma/guard.ts`,
  `scripts/app-role.mjs`), masked errors in the setup scripts, tests in `tests/unit/redaction.test.ts`.
- **Verified:** no secret value or fragment of one in any Git object, GitHub pull request, issue, comment or release, published artifact, or
  local artifact folder. No migration, no deployment, no database record, policy or grant changed.

## P2G-R closeout and owner acceptance, 2026-12-24

The owner accepted P2G-R on the completed automated acceptance and the final payout currency verification
(P2G_R_MULTI_CURRENCY_CONVERSION_COMPLETE).

- **PR #27** (main `44f44d5`): multi-currency implementation, including the correction preview fix.
- **PR #28** (main `7f18940`): credential redaction remediation (P2G-R-S above). Rotation declined, deferred to P2L.
- **PR #30** (main `74f2771`): automated authenticated acceptance in CI (`tests/auth/workspace-z-acceptance.spec.ts`,
  `tests/db/acceptance.test.ts`, hand-calculated USD/EUR figures, PDF text checks) and five defect fixes: the finance P&L header names the
  reporting currency, the personal report title, journal risk and net-correction labels use the account currency, the reporting-currency
  select no longer goes stale after sign-in, and a converted financial record can be deleted (the phrase uses the native amount).
- **PR #31** (main `2716573`): the payout settle form and drawer show and link the native settlement amount under any reporting currency
  (`tests/unit/payout-currency.test.ts`, `tests/auth/workspace-zz-payout-currency.spec.ts`).
- **Migration:** `20261224000000_multi_currency` approved by the owner and applied to the official project (23 tables with RLS, 87
  policies, 81 grants, existing content hashes unchanged). No other migration in P2G-R.
- **Backups:** `*-2026-12-24-pre-p2g-r.dump` and `*-2026-12-24-pre-p2g-r-apply.dump` both restore-tested on local PostgreSQL 17 (Backup log
  in `operations.md`).
- **Automated acceptance:** typecheck and lint clean; unit 275, database 189 (incl. the 11 independent acceptance tests); demo browser
  141/141; signed-in acceptance in CI run 51423273263 (8/8). Official records unchanged by the acceptance runs.
- **Final payout currency regression:** EUR and PHP reporting, outstanding, overpayment and converted cases pass; CI run 51428439819 on the
  PR and post-merge run 51429912298 on main `2716573`, 8/8 green each.
- **Documented limitations:** trading conversions follow the active rate revision of the closing day (not locked; locking needs a `trades`
  rate column and a migration); account-specific records and payout settlements stay USD, no cross-currency settlement; rates are entered
  by hand (no rate API, scheduler or backfill); the rollback script is valid only while no non-USD data exists, afterwards fix forward;
  personal-mode page load times not measured; known flakes: the demo scrollbar-fade test and the signed-in "expired session" test.
- **Preserved:** automation-only trading journal (no manual trade creation); public registration only at P2L deployment; credential
  rotation deferred to P2L, before public access; the official Supabase project `srrkstlurqsajqsikcwm`.

## P2H: private file storage, attachments and media, 2026-12-24

Branch `feat/p2h-private-file-storage` from main `27c25a9`. Security model: `security.md`, "Private file storage".

- **Before building (read-only on the official project):** 5 migrations, 23 RLS tables, 87 policies, 81 grants unchanged. The new exchange
  rate (USD/PHP 58, 2026-12-23 17:39 UTC) and the two new audit lines (reporting currency changed 17:38, rate created 17:39) were made by
  the owner's own account, the only Auth user, minutes after the P2G-R apply: ordinary use, not suspicious. 0 files, no bucket, no Storage
  policy, 0 objects.
- **Storage:** one private bucket `workspace-files` (3 MB, PNG/JPEG/WebP/GIF/PDF), created by the migration together with three
  `storage.objects` policies that call `app_storage.object_access`. No service role key in the app; Storage calls run with the user's session.
- **Limits kept as approved since P1:** journal 3 MB × 8 per trade, strategy 2 MB × 4, certificate and receipt 3 MB (PDF allowed), profile
  photo 2 MB. The brief's 5 MB proposal is an owner decision (bucket limit and `files_size_check` change together).
- **Upload lifecycle:** reserve (idempotent client key, slot locked) → direct upload with a signed URL → server read-back, content validation,
  SHA-256 → `ready` and linked in one transaction. The page shows Waiting, Uploading (progress), Checking, Saved or Not saved with Retry
  (same reservation), Cancel and Dismiss; leaving during an upload asks first. Partial failures are compensated (object removed, row deleted)
  or left `pending` for a retry; stale reservations expire after 3 hours; removals are tracked as `deleting` and retried.
- **Modules:** trade journal (unified Edit Journal; uploads never touch notes, risk or P&L; category Annotated chart added), financial records
  (receipt or invoice on any record; amounts, currency, deductibility and settlements never change), certificates (file + details, edit,
  replace keeps the original on failure, remove; account status never changes), strategy images (kept when archived, uploads closed while
  archived), profile photo (sidebar, menu and Settings). Reports name a stored certificate but never embed a private address.
- **Deletion:** permanent account deletion (exact-text confirmation unchanged) removes the account's journal images, certificates and
  account receipts; financial record deletion removes its receipt; strategies are archived, never deleted, so their images stay.
- **MT5 capture:** contract only (`mt5-integration.md`); no capture, agent or endpoint is built.
- **Migration** `20261224100000_private_file_storage`, checksum
  `584924d9f94b904972bd7ef7de07b204a0970b252f62e0c849ccb877b387ffa8` (superseded by P2H-R below; never applied). Additive: new nullable `files` columns, stricter checks on tables that
  hold no rows, unique slots, purpose triggers, the `app_storage` schema, the bucket and its policies. No app table, policy or grant added
  (23 / 87 / 81 stay). Tested on a clean database (DB suite), beside Supabase's own schemas (CI database job), with Storage running (CI
  sign-in job) and on a restored copy of the official project with its Storage structure (no drift, all table hashes unchanged, rollback
  rehearsed). Never applied: superseded by the P2H-R revision.
- **Tests:** unit `attachments.test.ts` (24: signatures, dimensions, deceptive extensions, PDF end marker, decompression limits), database
  `files.test.ts` (22: reservation, idempotency, limits, cross-workspace refusal, compensation, replacement, cleanup, parent deletion),
  `storage-policies.spec.ts` (two synthetic users against real Storage: own reserved keys only, no overwrite, no cross-user list/read/sign/
  delete, anonymous and public URLs refused, signed URL expiry, bucket type and size limits, no `app` access), signed-in acceptance
  `workspace-zzz-files.spec.ts` (Tests A-T, timings and synthetic screenshots in the `authenticated-acceptance` artifact).
- **Limitations:** no malware scanning; no OCR; no per-user quota yet (Supabase Free gives 1 GB per project; P2K decides quotas); files over
  3 MB are refused rather than compressed; the official project needs the migration before the personal app can store files.

## P2H-R: private storage security hardening, strict token mode, 2026-12-24

Same branch and PR #33, continued from `569c179`. The P2H migration approval is **superseded**; nothing was applied to the official project.
Full defect, root cause, fix and limitations: `security.md`, "P2H-R".

- **Defect:** the browser held a Storage signed upload URL. Storage checks such a token only when it is issued, writes as its own superuser
  and commits uploads last-writer-wins, so bytes could be replaced during or after server validation, and a stale token could restore a
  deleted object (orphan). Reproduced on real Storage in CI (first test of `storage-policies.spec.ts`).
- **Fix ("Option A", taken to be the strict server-validated write; the term is not defined elsewhere):** no upload authorization reaches the
  browser. `POST /api/files/{id}` (same-origin, signed-in, 3 MB cap) → conditional claim `pending` → `validating` with a one-time write token
  (hash stored, 300 s deadline) → in-memory validation (refused content never written: `rejected`) → one write of exactly those bytes to a
  random key (no upsert, token header) → read-back and SHA-256 comparison → `ready` and link in one transaction conditional on the token.
  Storage policies accept an insert only in that window and refuse signed upload URLs, upsert, update, copy, move and TUS in every state;
  only `ready` files are read or signed. Lifecycle trigger `files_lifecycle`; states `pending`, `validating`, `ready`, `rejected`, `failed`,
  `expired`, `deleting`.
- **Cleanup:** stale `pending` (60 min) and `validating` past its deadline become `expired`; `rejected`, `failed`, `expired` and `deleting`
  rows are purged by exact key, idempotently, and a row goes only when its object is confirmed gone and its deadline passed (late commits).
  Runs on reservation, after every failure/cancel/removal and once per browser session; no scheduled worker (a P2K item).
- **Migration** `20261224100000_private_file_storage` revised in place (never applied anywhere remote): sha256
  `d70ead9ea8e1b2a76c1dd2fdc05c44b5d9b831b3440002b051a4d9793b2d5d92` (was `584924d9…ffa8`). Adds `write_token_sha256`, `upload_deadline`,
  `failure_reason`; status check widened to seven states; object key must be random (not the file id); new checks (token, deadline,
  failure reason) and the lifecycle trigger; `object_access` rewritten (operation- and token-aware, no time-window insert, no `pending`
  delete). Bucket, three policies, grants and RLS unchanged in shape (23 / 87 / 81). Rehearsed on restored copy `p2hr_restore`
  (operations.md backup log): no drift, all 23 table hashes unchanged, rollback `rollback-p2h-r.sql` restores the exact schema and data.
  Owner-approved and **applied to the official project 2026-12-24** (P2H-R.1, below).
- **Tests:** DB `files.test.ts` rewritten (31: lifecycle trigger, concurrent claims, pause-point races at validating/written/verified, cancel
  and removal refused during validation, tampered object never published, parent deleted mid-validation, refused content never written,
  2 MB bypass refused, uncertain write and late object cleaned after its deadline, interrupted validation recovered, idempotent reconcile,
  exhaustive `object_access` matrix over states × operations × token × upsert × deadline × users); real-Storage `storage-policies.spec.ts`
  rewritten (reproduction, no upload URL in any state, only the token write lands, token worthless after cancel/expiry/failure/rejection/
  ready/deletion, no replay, no copy/move/TUS/PUT, cleanup states deletable but unreadable, cross-workspace and anonymous refused, signed
  URL expiry, bucket limits); browser acceptance uses the new route and takes correctly labelled light/dark screenshots at 390/768/1440
  (the P2H "-light" screenshots were in fact dark: the app is dark unless a light theme is saved).
- **Defect found by CI during P2H-R:** real Storage v1.62.5 answers a metadata read of a missing object with HTTP 400 and body statusCode
  "404", and storage-js `exists()` throws for that form. `removeObjects` let it escape, so the purge of a row that never had an object
  (refused content) failed every time and the `rejected` row stayed (acceptance E/J, run on `eb636d0`). Fixed in `8a13b0a`; the
  real-Storage spec now pins the check for present, removed and never-written objects.
- **Evidence (head `8a13b0a`):** local typecheck, ESLint, unit 302/302, database 220/220; personal and demo production builds in a separate
  worktree (no server setting or demo record in browser code; `/api/files/[id]` present; no signed-upload call in app code); GitHub CI
  8/8 green, sign-in job 64 tests including 15 real-Storage policy tests and the defect reproduction. Timings on the CI runner (personal
  production build, local Supabase stack): upload 2 images 565 ms (send, validate, write, read back, verify, link), reload with 2 previews
  485 ms, download 111 ms, remove 424 ms, receipt upload 211 ms, certificate save 319 ms. Screenshots: 9 views × light and dark at
  390/768/1440 px in the `authenticated-acceptance` artifact (`p2h/`), no page-level horizontal overflow.

## P2H-R.1: approved migration, release and automated acceptance (2026-12-24)

- **Owner approval:** Option A (server-validated private file storage), migration `20261224100000_private_file_storage` sha256
  `d70ead9ea8e1b2a76c1dd2fdc05c44b5d9b831b3440002b051a4d9793b2d5d92`, PR #33, private bucket `workspace-files`, project
  `srrkstlurqsajqsikcwm`. The superseded `584924d9…` was never applied.
- **Preflight (read-only):** PR head `25d0556`, 8/8 CI; checksum matched; connection user, pooler and API all name the official project;
  5 migrations applied, only this one pending; 23 RLS tables, 87 policies, 81 `tradeaxis_app` grants, 0 browser grants; `tradeaxis_app` not
  superuser, no RLS bypass, no create role/database, no TRUNCATE/REFERENCES/TRIGGER; 0 buckets, 0 objects, 0 storage policies. Code review:
  no upload authorization reaches the browser; the write token lives in one request's memory, only its hash is stored, logs carry only the
  operation and status; the browser file view has no key or hash; raw request body (no multipart or base64), 3 MB cap under Vercel's 4.5 MB.
- **Fresh backup and rehearsal:** operations.md backup log, row "before applying P2H-R".
- **Applied** with `npm run db:deploy`: 6 migrations, recorded checksum `d70ead9e…5d92`, finished, not rolled back; bucket `workspace-files`
  private, 3,145,728 bytes, PNG/JPEG/WebP/GIF/PDF; 3 policies (select, insert, delete; no update or ALL); 0 public buckets; 0 objects;
  `files_lifecycle` present; `app_storage.object_access` SECURITY DEFINER with empty search_path; `authenticated` has `app_storage` usage and
  no `app` usage; 23 / 87 / 81 / 0 unchanged; every existing table hash and the auth hashes identical to before. Anonymous Storage API
  probes (read-only): list empty, bucket invisible, public URL, authenticated read and signing refused, `app` not exposed by the Data API.
- **Automated acceptance:** new signed-in spec `tests/auth/workspace-zzzz-file-acceptance.spec.ts` (14 tests, synthetic records in the
  disposable CI stack only): A journal categories Entry/Exit/Annotated chart/Other, 8-image limit, preview, download hashes, replacement
  (remove + upload; journal and strategy images have no in-place replace) and deletion with notes and strategy unchanged; B receipt image and
  invoice PDF with view, download, replace, remove and unchanged amounts and totals; C image and PDF certificates, details edited, replaced,
  removed; D strategy images saved, reloaded, kept through archive, replaced, removed; E profile photo in profile and sidebar across sign-out
  and sign-in, replaced, removed; F browser refusals (wrong extension, mismatched type, empty, 2 MB and 3 MB limits, over 16,384 px, damaged
  PDF, PDF and HTML where images only), server refusals of bytes changed after the browser check, failed replacement keeps the original,
  duplicate submission stores once, expired reservation cannot complete, validation cut off by a restart expires and is purged; G anonymous
  (redirect to sign-in) and cross-site uploads refused, replay leaves a ready file unchanged, every stored object hashes to its recorded
  SHA-256, no orphan objects; 6 widths (320/390/768/1024/1440/1920) x light/dark on journal, receipt, certificate dialog, strategy images and
  profile photo: no page overflow, no clipped or broken image, no off-screen control, at most one dialog, correct theme and theme control;
  layout shift while previews load: journal 0, certificates 0.0044.
- **CI evidence** (head `9555909`, run 51491821926, 8/8): sign-in 85 (71 earlier + 14 new), browser 56 + 44 + 41, database and unit green.
  Local: typecheck, ESLint, unit 302, database 220, demo browser regression 141/141, demo and personal production builds in a separate
  worktree (browser bundle free of server settings, write-token header and signed-upload calls). The first CI run (`9920eaa`) failed one
  acceptance check on the test's own selector (the strategy editor is an inline panel, not a dialog); fixed in the test, no app change.
- **Timings** (CI runner, personal production build, local Supabase stack, ms): single image upload 183-400 (5 runs), 4 images 1,048,
  server validation refusal 416 for 2 files, preview open 292, reload with 4 previews 392, download 103-211, receipt replacement 235,
  certificate replacement 172, journal replacement (remove + upload) 398, strategy replacement 254, deletion 93-162, certificate save
  295-571, journal navigation 433-473, certificate navigation 220-221. Evidence: CI artifact `authenticated-acceptance`, folder `p2h-r1/`.
- **Not tested / limitations:** no second user can sign in to the personal app, so two-user isolation is tested at the Storage and database
  layers (real Storage policy spec, DB suite), not in two browsers; signed-URL expiry is tested on real Storage with a short expiry, not by
  waiting 5 minutes in the browser; a real server restart is simulated by a row left `validating` past its deadline; no malware scanning;
  the official project received no synthetic file. Cosmetic: a receipt under 5 KB shows "0.00 MB".

## P2H closeout, owner acceptance and GitHub security, 2026-12-24

**Owner approval:** the owner accepted P2H-R.1 on 2026-12-24 and authorized P2I (P2H_PRIVATE_FILE_STORAGE_COMPLETE). The owner reported no
manual tests of their own; the acceptance evidence below is the automated acceptance only.

- **Release evidence, verified at closeout:** PR #33 merged 2026-12-24 02:51 UTC as `5314f50` (release head `d716c45`); the official project
  records `20261224100000_private_file_storage` with checksum `d70ead9ea8e1b2a76c1dd2fdc05c44b5d9b831b3440002b051a4d9793b2d5d92`, finished
  and not rolled back, equal to the file in the repository (read-only check). Bucket `workspace-files` private, 3,145,728 bytes, 0 public
  buckets, 3 storage policies (select, insert, delete), 0 objects; 23 RLS tables, 87 policies, 81 `tradeaxis_app` grants, 6 migrations.
- **Hardening delivered:** strict token mode, seven-state file lifecycle, exact-key cleanup (P2H-R above).
- **Automated acceptance:** P2H-R.1 above (sign-in 85, browser 56 + 44 + 41, unit 302, database 220; CI run 51491821926).
- **CI restored:** the Actions billing block ended when the repository became public. Main CI green: run 51495108265 on `5314f50` and run
  51502451249 on `2fc0631`, 8/8 each.
- **PR #34** (main `2fc0631`): the temporary public repository policy (CLAUDE.md "Temporary Public Repository").
- **Open, deferred to P2K:** per-user storage quotas, malware scanning review, rate limits on reservations and `/api/files`, scheduled file
  cleanup worker (deployment.md); a receipt under 5 KB shows "0.00 MB".

**GitHub security (owner-authorized, applied 2026-12-24 and read back through the API):**

- Branch protection on `main`: pull request required (0 approvals, because a solo owner cannot approve their own pull request); all 8 CI
  checks required and bound to the GitHub Actions app (`Typecheck and lint`, `Unit tests`, `Production build`, `Database tests`, `Sign-in
  tests`, `Browser tests (1/3)`, `(2/3)`, `(3/3)`); branch must be up to date with `main` before merging; conversations resolved; applies to
  administrators too (no bypass); force pushes and deletion blocked.
- Unchanged: workflow token read-only, Actions limited to GitHub-owned actions, approval required for every external contributor's
  workflow, no repository secrets, secret scanning and push protection on, repository public.
- Dependabot alerts and Dependabot security updates enabled. Compatible with CI: Dependabot pull requests run the same read-only workflow with
  no secret. First alert (#2, high): `mysql2` <= 3.24.6, a development-only dependency of the Prisma CLI; TradeAxis uses PostgreSQL and never
  loads it. Review any Dependabot pull request like any other: green CI, then merge.
- **Merge process now:** open a pull request, wait for all 8 checks on the head commit, update the branch if `main` moved (`gh pr update-branch`,
  then wait for the new run), merge with a merge commit. A direct push or a merge with a failed check is refused by GitHub, also for the
  owner. Limitation: if CI cannot run (for example Actions billing), nothing can merge until it runs again or the owner changes the
  protection in the GitHub settings.

## P2I: MT5 CSV import, 2026-12-24

- **Owner decision (format):** MetaQuotes documents no CSV export of the history report (HTML and PDF only), so no verified layout exists;
  the owner chose "build on documented fields": an MT5 deal table with a column map per file, real file verified at owner acceptance.
  Contract, formats, methodology and limits: `mt5-integration.md` "P2I: implemented".
- **No migration:** existing `trades` (account, external_key), `trade_deals` (account, deal_ticket), `import_batches`, `import_rows` and
  their grants and RLS suffice; outcomes map onto the existing `import_rows` check set. Official project untouched.
- **Built:** shared parser `src/lib/mt5-import.ts`; DAL `src/server/dal/imports.ts` (preview writes nothing; confirmation re-parses,
  locks the account, checks the digest, saves batch, trades, deals, rows and an audit line in one transaction); actions
  `src/server/actions/imports.ts`; personal Imports page `mt5-import-view.tsx` (account, file, header line, zone, date order, decimal mark,
  column map, preview with New / Duplicates / Possible matches / Not imported, rows that are not trades, per-match decision, explicit
  confirmation, cancel, result summary, import history); `putSavedTrades` refreshes every page from the server's trades. Demo mode keeps
  its browser-only preview. Server Action body limit 3 MB.
- **Tests:** `tests/unit/mt5-import.test.ts` (27), `tests/db/imports.test.ts` (11: A, B/C, D concurrency, E, H/I/J, M, P, Q/R rollback and
  retry, S journal and strategy preserved, T/Z, account deletion), signed-in `tests/auth/workspace-zzzzz-mt5-import.spec.ts` (CI only:
  import, cross-page figures, report CSV and PDF, duplicates, cancel, candidate decision, demo isolation, refusals, 1,000-position
  timing, persistence after sign-out, 6 widths x 2 themes, cleanup through the app).
- **Final verification (PR #37, CI run 51517182131 on `3e052b1`, 8/8 green):** unit 329/329, database 231/231, signed-in 97/97 (all 12
  P2I import tests), browser 56 + 44 + 41, typecheck and lint, production build. Covered: CSV accuracy and UTC broker time (nets
  +266.65 / -128.35 after commission, fee and swap; `source_timezone` UTC), duplicate prevention and idempotency (same file again =
  duplicates only; concurrent and retried confirmations), cross-page consistency (Journal, Calendar weeks, Analytics, Reports, report CSV
  and PDF all +$138.30), realized R N/A without a risk annotation, demo import kept out of Real results, workspace isolation (DB suite),
  a historical manual trade and its journal unchanged after a "keep" decision, 1,000 positions (2,000 deals) in one transaction, no
  page overflow at 320-1920 px in both themes.
- **Defects found by the signed-in CI spec and fixed in PR #37:** (1) app: Chrome's `Intl.supportedValuesOf("timeZone")` omits UTC, so
  UTC could not be chosen as the broker server zone (`8dd53e6`, UTC always offered first); (2)-(5) spec only: review filter queried as
  ARIA tabs instead of the shared toggle-button group (`1c4ebeb`); refusal alerts not scoped past the Next.js route announcer
  (`9b9919e`); the 1,000-position fixture reused XAUUSD Buy on the day of test S's manual trade, so 37 positions were correctly flagged
  as possible matches (`6953f6c`, own symbol); Journal heading is "Trade journal" (`3e052b1`). No migration; official project read-only.

## P2I-R: native MT5 report import, 2026-12-24

- **Why:** owner verification found MT5 saves history as HTML and Excel only; P2I accepted CSV only.
- **Built:** `src/lib/mt5-report.ts` (HTML, `.xlsx`, XML Spreadsheet readers; report checks; deal-to-position matching), wired into the
  P2I DAL, action and page. No migration, no new dependency. Contract and evidence: `mt5-integration.md` "P2I-R"; security: `security.md`.
- **Evidence:** the owner's real ACG demo HTML and XLSX reports were inspected first and read privately (28 positions, net −220.51 = the
  report's total); they are not in the repository. Tests: unit `tests/unit/mt5-report.test.ts`, DB `tests/db/imports.test.ts` "P2I-R",
  signed-in `tests/auth/workspace-zzzzzz-mt5-report.spec.ts`, synthetic files from `tests/unit/mt5-report-fixture.ts`.

## P2I-R2: import automation, UI cleanup, account performance and automatic currency conversion, 2026-12-24

No migration: every change uses existing tables, columns, grants and RLS (`account_snapshots.source` already allowed `import`;
`exchange_rates` already held a named source and reference).

- **Root cause (owner's video, demo account Account Details empty):** `accountData()` called the analytics engine without a scope, so it
  analysed the group "all" with the default environment "real" and the demo account excluded itself: $0.00, "0 saved trades", no recent
  trades and empty growth/profit charts, while Overview and Performance by Period (which pass the account id) were right. Fixed by
  analysing the account's own scope; regression test in `tests/unit/accounts.test.ts`. Balance, equity and margin had no broker data:
  a native report's account summary (Balance, Equity, Margin, Free Margin, Margin Level, Floating P/L at its `Date:`) is now saved as an
  `import` snapshot when equity = balance + floating P/L and credit is 0; otherwise nothing is saved and the values stay N/A. Floating
  P&L is shown only from such a snapshot (MT5-reported), never equity − balance unconditionally. Equity drawdown still needs a series
  of snapshots and stays N/A; realized drawdown comes from closed trades.
- **Import (A):** upload first; `detectAccount()` (`src/lib/mt5-report.ts`) finds the one account with the file's login and server and
  checks its currency, in the browser for display and on the server for preview and confirmation (workspace-scoped query + RLS). None →
  "Create account"; two → ambiguous; archived, other server or other currency → blocked. A CSV names its account only through an MT5
  `Account:` line above its table, else it is refused. The server time zone of an account's last import is offered again. Minimal
  preview: detected account, trading period, closed trades, net P&L, new/duplicate; row review folded unless a decision is needed.
  Cross-format duplicates, digest, explicit confirmation, journal notes and strategy assignments are unchanged.
- **Overview and Calendar (B, C):** a demo scope shows exactly Net P&L, Win rate, Profit factor and Closed trades; no finance selector,
  entry button, financial cards, cash chart, Expenses breakdown, cash-flow calendar modes, financial monthly metrics or simulated
  banner. Calendar filters (environment, account scope filtered by environment) sit in the header; the scope box, the banner and the
  dropdown beside the month navigation are gone. The mixed Real + Demo notice stays (essential warning).
- **Automatic rates (E):** provider Frankfurter (`src/server/fx/provider.ts`): ECB euro reference rates, free, no account or key, no
  published quota, latest and historical from 1999, all 10 supported currencies; pairs without EUR are the provider's cross of two ECB
  rates. Requests carry only currency codes and dates. Before each workspace load (`refreshRates`, `src/server/dal/fx-auto.ts`) the
  server lists every (currency, day) its ledger entries and closed trades convert on, skips days with any saved rate (manual or
  fetched; saved rates are the cache) and fetches the rest in one request per currency. Day policy: a publication day uses its own
  rate; weekends and holidays use the previous publication (reference "ECB <day> (previous available rate)"), saved only for past days;
  today before publication is provisional (display only, never saved or locked); on provider failure a saved provider rate of the same
  pair from the 7 days before is shown as stale (display only); nothing else is ever assumed. A new financial record on a past day
  without a rate fetches and locks that day's rate. One audit line per fetch (counts and pairs, no amounts). The provider is off with
  `TRADEAXIS_FX_PROVIDER=off` (CI) and in tests. Global display currency selector in the top bar (workspace setting), with source and
  last update in its tooltip and a "Stale" marker; manual rates and corrections folded under "advanced" in Settings. Current balances
  (Accounts, Account Details) use the latest saved rate of the pair; without one the native amount is shown with its currency.
- **Tests:** unit `tests/unit/fx-auto.test.ts`, `tests/unit/mt5-report.test.ts` (detection, CSV identity, snapshot), `accounts.test.ts`;
  DB `tests/db/fx-auto.test.ts` (fetch + cache, weekend policy, provisional, stale, malformed answer, manual rate kept, workspace
  isolation) and `tests/db/imports.test.ts` (detection, cross-workspace, ambiguous, currency, CSV without identity, snapshot);
  signed-in specs updated for the detection flow and the demo Overview.
- **Limitations:** a CSV without an `Account:` line cannot be imported (MT5 writes no CSV history); balance, equity and margin are as of
  the last imported report, not live; equity drawdown and margin charts need P2J snapshots; the provider's rates are ECB reference rates,
  not broker execution rates.

## P2I closeout and owner verification, 2026-12-24

**Owner approval:** the owner reported that P2I and P2I-R2 owner verification passed and approved starting P2J
(P2I_MT5_IMPORT_COMPLETE). Release evidence: PR #37 (`49647d1`), PR #38 (`b522387`), PR #39 (`ecf6475`), each merged after 8/8 CI; no
migration in P2I, P2I-R or P2I-R2, so the official project schema is unchanged by the import phases. Limitations stay as recorded above.

## P2J: automatic MT5 synchronization, 2026-12-24

**Authorized** 2026-12-24 by the owner after P2I verification. Branch `feat/p2j-mt5-automatic-sync`, PR #41. Design and as-built contract:
`mt5-integration.md` ("P2J: implemented"); owner guide: `mt5-connector-guide.md`; schema: `database-schema.md`; security: `security.md`.

**Built.** Local read-only MQL5 connector (compiled with MetaEditor: 0 errors, 0 warnings; served at `/connector/TradeAxisConnector.mq5`),
pairing with owner approval, device tokens, `/api/connector/v1/pair` and `/sync`, transactional ingestion reusing the P2I position builder,
open positions and pending orders, sync snapshots with MT5 floating P&L, broker balance history, normalized events, candidate resolution,
eight connection states with the real last sync time, Connect MT5 / Sync now / Disconnect / Revoke, MT5 entry risk and planned RR
(owner annotations kept apart), journal label "Initial risk (MT5 at entry)". No new metric formula: Overview, Accounts, Calendar,
Analytics, Strategies and Reports read synced trades through the existing engine. Demo mode unchanged (routes 404).

**Migration** `20261224200000_mt5_automatic_sync` (additive; sha256 `1c6c6d403033b1570f5ff2a42e1b0c5dca4a725cf3aa0ccb042dd0d8744e2dad`)
**NOT applied.** Gate done: fresh protected backup of the official project, restore on a disposable local database, rehearsal with no drift,
data preserved, 27 / 101 / 92 RLS-policy-grant counts, rollback rehearsed (`operations.md`, backup log). PR #41 must not merge before the
migration is applied, because the code reads the new tables.

**Tests.** Unit 391 (39 files; `tests/unit/connector.test.ts` 35: messages, codes, broker time, states, P2I equivalence, read-only and
capture-privacy source audit). DB 257 (14 files; `tests/db/connector.test.ts` 14). Acceptance A–Z on synthetic fixtures with hand-computed
values: A–U, W, X, Y in the DB tests; V (captures opt-in, one chart, never sent) in the source audit; Z by the existing desktop and mobile
browser suites in CI, unchanged. Signed-in CI spec `tests/auth/workspace-zzzzzzz-mt5-sync.spec.ts` (connect, approve, sync, journal and
R, account switch, disconnect, cleanup). Typecheck, lint, personal and demo production builds (separate worktree), CI 8/8 green on PR #41.

**Measured** (local disposable PostgreSQL 17, synthetic data, server side, two runs): backfill of 5,000 deals into 2,500 trades
8.9–12.8 s (5 pages); a resent 1,000-deal page 0.6–1.0 s with 3 row writes; one closed position incremental median 40–41 ms; heartbeat
median 10–12 ms with 1 row write. Not measured (need the real terminal): connector CPU and memory, end-to-end dashboard refresh,
screenshot overhead.

**Decisions and limits.** Chart capture local-only and off by default; automatic upload not built (no session, no service role; owner
decision needed). Rate limits in memory. Netting reversals refused as in P2I. No real MT5 acceptance yet.

**Owner checklist** (after approving and applying the migration): rebuild and restart the local app; install and pair the connector on the
ACG Free Trial 50K demo (`mt5-connector-guide.md`); approve with the broker zone; confirm Synchronizing → Connected, the existing imported
trades are not duplicated, open positions and floating P&L match MT5, last sync time is real; close MT5 → Offline within 3 minutes;
Disconnect works. TradeAxis places no trades.

## P2J-R: TradeAxis Connector for Windows and multi-terminal sync, 2026-12-24

**Authorized** 2026-12-24 (owner approves the standalone desktop connector as the primary MT5 method; EA kept as fallback). Branch
`feat/p2j-r-desktop-multi-terminal-connector`. Guide, architecture, security, resources and limitations: `desktop-connector.md`.

**Built.** `connector-desktop/` (Python 3.12, official `MetaTrader5` package, tkinter + tray, PyInstaller + Inno Setup installer, unsigned,
per-user, optional start with Windows unticked). Detection of running terminals and their signed-in account; browser authorization page
`/connector/authorize` with match code, per-account match/zone review, Select all eligible; single-use claim
`/api/connector/v1/desktop/claim`; self-revoke `/api/connector/v1/revoke`; one worker process per terminal with independent
cursor, sequence, heartbeat, retry and status; read-only allow-list over the MT5 API; DPAPI token storage; 90-day idle token expiry;
floating-only snapshots at most every 30 s; sign-in returns to the authorization page (`next`, allow-listed). Connect MT5 panel shows
Download / Open TradeAxis Connector first and the EA under a "Fallback" disclosure. No migration: the P2J tables and states are reused.

**Tests.** Unit 396 (40 files), DB 268 (15 files; new `tests/db/desktop-connector.test.ts` 11), connector pytest 19, signed-in CI spec
`tests/auth/workspace-zzzzzzzz-desktop-connector.spec.ts`. Full DB suite on this PC: 2 unrelated tests (ledger, workspace) time out
under load on some runs and pass alone.

**Real MT5 (Claude, owner's ACG Free Trial 50K demo, disposable local database, no trade placed):** detection, authorization, claim,
backfill of 76 deals into 37 trades in 1.37 s, exact reconciliation with MT5 (net -119.73, balance 49,880.27), import of the owner's
`ReportHistory` after sync = 36 duplicates and no change, journal note kept, an SL exit recorded with its broker reason, offline after
closing MT5 and reconnect, disconnect → token refused, installer install/uninstall clean. Measurements: `desktop-connector.md`.
Not verified with real terminals: 2+ accounts at once (synthetic terminals only).

**Owner checklist:** run the installer from Accounts → Connect MT5; Add MT5 account → Connect selected → Authorize in the browser (check
the match code); confirm the ACG account matches and no imported trade is duplicated; balance, equity, open positions and floating P&L
match MT5; a closed trade appears in Journal; a journal edit survives Sync now and a connector restart; close MT5 → Offline, reopen →
Connected; Disconnect and Settings → Disconnect this PC… revoke. Then, if available, two terminals at once.

## P2J-R final owner acceptance and reconciliation, 2026-12-24

Source of truth: the MT5 terminal itself (official `MetaTrader5` package, read-only: `account_info`, `history_deals_get`), the terminal's
own journal (`logs/20261224.log`), and the official database read in read-only transactions. No trade was placed and no record changed.

**1. Balance.** MT5 holds 77 deals at 23:19 Manila: one non-trade deal (Init Balance +50,000.00, 2026-12-23) and 76 buy/sell deals with a
combined net of -237.78. 50,000.00 - 237.78 = 49,762.22 = MT5 balance = equity (no open position, no credit, no other balance, credit,
charge, correction or bonus deal). -237.78 is the account's cumulative trading net, not one trade. The trade that closed after the
earlier test is one position (sell 3 AUDCHF.pro, stopped out at 0.56347 by the broker's SL, -118.05): 49,880.27 - 118.05 = 49,762.22.
The "expected 49,642.49" subtracted the earlier -119.73 twice. No formula was changed; there is no discrepancy.

**2. 36 vs 37.** The owner's `ReportHistory` file was generated at 14:32 Manila and lists exactly 36 closed positions (net -43.43). The
earlier test's sync saw 37: those 36 plus a position stopped out after the export (-76.30); -43.43 - 76.30 = -119.73. All 36 rows of the
file matched an already synchronized trade (correct duplicates); the 37th is not in the file. Nothing was missed or double counted.

**Production sync (the owner connected at 23:20 Manila).** First sync: 77 deals, 2 trades created, 19 deals linked to imported trades,
0 conflicts, 0 candidates, 0 duplicates; the 36 imported trades kept their ids and journal links; snapshot balance 49,762.22. Later
messages followed the owner's own trades (open, close, 5 positions at once). Floating P&L of the snapshot and the sum of open positions
agree on the same message (-111.36); they differ between messages only because floating-only snapshots are written at most every 30 s.

**7. Pages.** A read-only dump of official (23:24) restored to a disposable local database; the page engines (`overviewData`,
`accountData`, `monthTotals`, `reportData`, Journal list) run on it as the restricted role: all report 42 trades and net +511.78, balance
49,751.78. Broker trades only: 39 trades, net -248.22 = MT5 (-237.78 and the owner's next trade -10.44); 50,000 - 248.22 = 49,751.78.
The difference is 3 manual XAUUSD trades of 2026-12-23 (+760.00) on the ACG account that MT5 does not have (early test entries).
They are preserved; whether to void them is the owner's decision.

**Defects found and fixed (no migration):**
- The official report import was confirmed with zone Asia/Manila; MT5 reports show broker server time (UTC+2), so the 36 imported
  trades' times are 6 h early (trading days and amounts unaffected; 0 trades moved day). Records kept as they are. The import page now
  offers the zone confirmed for the account's connector first and warns when another zone is chosen (`brokerTimezone` on the account's
  connection record).
- A synchronized closing deal of a position an import had already recorded was logged as `partial_close`; it is now `full_close`
  (DB test K2). Events only; no amount changed.
- "Set up another MT5 terminal" was static instructions; it is now a guided setup (`connector-desktop/tradeaxis_connector/terminals.py`,
  `desktop-connector.md`), run for real on this PC (portable copy created, started, detected, closed; existing installation and data
  unchanged). 6 new connector tests.

**Not done, needs the owner:**
- Paused as its own web state: the connector stops sending when paused, so the web shows Offline after 3 minutes. Storing it needs a
  migration (`connector_devices.paused_at`, or a `sync_paused` event kind): owner approval first.
- Real two-terminal acceptance (independent positions, floating, balance, equity, closures, reconnection, one terminal failing): needs a
  second MT5 account signed in to a second terminal. Claude does not open broker accounts (it would send personal data to a broker).
- The 3 manual XAUUSD trades and the 6-hour import times: owner decision (void / re-import), nothing changed.
- The installed connector predates the guided setup: rebuild the installer from main and reinstall over it (settings and tokens kept).

## P2J-R1: automatic trade screenshots, Paused, broker precision, 2026-12-25

Design and flow: `automatic-screenshots.md`. Built on `feat/p2j-r1-automatic-trade-screenshots` from main `c9812b3`.

- One additive migration `20261225000000_automatic_trade_screenshots` (first revision sha256 `6233f88e796a22d55f830b31404fccf5c6fa527162760d759a6eef3520017556`, superseded by the final corrections below):
  consent columns on `account_connections`, `paused_at` and `capture_status` on `connector_devices`, tables `account_symbols` and
  `trade_captures` (lifecycle trigger, RLS, 4 policies each), event kinds `sync_paused` / `sync_resumed`. Rehearsed on a restore of
  fresh official backups (operations.md); applied 2026-12-25 in its revised form (release section below). Rollback: `TradeAxis-backups/rollback-p2j-r1.sql`.
- Server: `src/lib/connector/capture.ts`, `src/server/dal/captures.ts`, routes `/api/connector/v1/captures`, `/captures/[id]`, `/state`;
  publication in the workspace layout and `loadTradingAction` (3 per request).
- Web: consent card (Account Details > Connection), *Automatic* captions and *Screenshot unavailable* notes in the Journal, Paused state,
  broker digits in Live MT5 Data.
- Connector 1.1.0: `capture.py` (control file, queue, upload), Screenshots column and guided install dialog, pause report, symbol digits.
- Tests: tests/db/captures.test.ts (18), tests/unit/capture.test.ts, connector-desktop/tests/test_capture.py (11).

**Not done, needs the owner:** migration approval and apply; real ACG demo verification (EA attached by the owner, owner-placed trades:
entry, exit, partial close, Paused/Resume, precision, measured image size and timings); real two-terminal acceptance.

## P2J-R1 final security and compatibility corrections, 2026-12-25

Owner phase "P2J-R1 — FINAL SECURITY AND COMPATIBILITY CORRECTIONS" on PR #46, from head `82b9881`.

- **Broker compatibility.**
  - Alpha Capital Group states that EAs are not enabled on Free Trial accounts and that EAs must be pre-approved.
  - No supported, documented-compliant non-EA capture exists: the MT5 Python API cannot capture charts; window capture is unsupported and
    can show the wrong chart; a generated chart is not a screenshot.
  - Capture stays optional and is refused on ACG Free Trial, non-MT5 and EA-disabled accounts (`captureEligibility`).
  - Consent includes the broker-permission confirmation; the connector's Install waits for TradeAxis consent.
- **Publication.**
  - Six states (Captured, Pending upload, Pending publication, Published, Unavailable, Failed), shown in journal notes and as per-account
    counts.
  - Publication also runs on Live MT5 Data refreshes.
  - Authorization is re-checked before and after the Storage write.
  - Revocation of consent or of the device withdraws held and in-flight captures.
  - Atomic workspace quota (advisory lock); expiry on every connector message.
  - Background publication without the owner's session is not supported safely (it needs an unrestricted credential), so publication stays
    session-based.
- **Bursts.**
  - EA 1.10: 64 capture slots plus 4,096 overflow tickets recorded as `queue_full`; `busy` after 60 s.
  - Connector: 50 images plus 2,000 records per account; a server `queue_full` lasting a day becomes an `unavailable` record.
  - Trades and synchronization are unaffected.
- **Live MT5 Data.** `account_connections.live_*`: the figures of the newest message, plus `live_positions_at`. Same-message figures and
  positions are shown together; others keep their own times. The snapshot history is unchanged.
- **Pause.** Per device and therefore per account; verified with two terminals (DB test and pytest). Images received before a pause still
  publish; revocation during a pause withdraws them.
- **Migration revised in place** (never applied anywhere official). Added:
  - `live_*` columns and `account_connections_live_check`;
  - reasons `queue_full`, `busy`, `device`;
  - component status `not_permitted`.

  New sha256 `98e1efbd65d5d848f14da179b7f7ccaa2cf69d1f36595eea78a25e49af4332c5`. Re-rehearsed on the pre-P2J-R1 backups (operations.md).
  Rollback script updated. Owner-approved and applied 2026-12-25 (release section below).
- **Tests:**
  - tests/db/captures.test.ts: 27 (9 new);
  - tests/unit/capture.test.ts: 27;
  - connector pytest: 40 (4 new);
  - signed-in spec: Live MT5 Data expectations updated to same-message figures.
- **Real capture verification: BLOCKED.** The only MT5 account is the ACG Free Trial, and the EA must not be attached to it. No other
  approved demo exists. Image size, latencies, CPU/RAM, staging and Storage use are not measured, and no synthetic figures were
  substituted.

## P2J-R1 release, 2026-12-25

Owner phase "P2J-R1 — MIGRATION, RELEASE AND FINAL VERIFICATION". Approved: migration `98e1efbd…32c5`, PR #46 at head `f5aeca8`
(CI run 51736632751, 9/9).

- **Migration released.** Fresh backup, restore test and rehearsal, then `npm run db:deploy` on the official project. Evidence is in the
  operations.md backup log. Official schema definitions (policies, constraints, grants, columns, indexes, functions, triggers) equal the
  rehearsed copy. `tradeaxis_app` is neither superuser nor BYPASSRLS. No synthetic record was written.
- **Backup gap found and closed.** Earlier backup sets lacked the `app_storage` schema that the Storage policies need. The runbook now
  includes it.
- **Security validation.** Capture is off on the existing connection: no consent, no switch. Storage bucket, policies and `app_storage` are
  unchanged. On the restored copy the app role saw no rows without an identity and could not change a capture's identity, truncate or
  create tables; browser roles have no access to the schema. Concurrency, quota, expiry, consent and device revocation are covered by
  tests/db/captures.test.ts in CI.
- **Defect found in the security validation and fixed before the merge** (server code only; no migration or Storage change). Between the
  Storage write and the second authorization check, a screenshot was already readable in the journal, also after a concurrent revocation. A
  publication interrupted by a server stop was finished without a new check, so a side switched off meanwhile was ignored. Both are closed
  and tested ("consent revoked while…", "device revoked…", "a publication interrupted…").
- **Broker restriction.** The ACG Free Trial never gets TradeAxisCapture: refused by the server, Install disabled in the connector.
- **Session-dependent publication.** A capture is published only while TradeAxis is open in the owner's signed-in browser. Until then it
  waits in Pending publication (at most 30 MB, 200 captures and 30 days per workspace), after which it expires.
- **Connector 1.1.0** built from the release source: 21,696,568 bytes, sha256
  `32591176992e4144d4101647a4762559a3626e6c621c34520dc9075e27517b5c`, unsigned; 40/40 connector tests, capture EA compiled 0 errors.
- **Pending, not claimed:**
  - real automatic screenshot acceptance and measurements (needs a broker-approved account);
  - real multi-terminal acceptance (needs a second account);
  - installer signing and automatic updates, before public release;
  - storage quotas and capacity testing, in P2K.

## P2J-R1-FIX: connector updates and the Connect MetaTrader 5 panel (2026-12-25, PR #47)

- **Installer root cause:** the running connector (a tray app that hides on close) and its windowless workers hold their own files; Windows'
  Restart Manager cannot close either. Setup now closes, replaces, restores on failure and reopens the connector itself; uninstall keeps the
  user's data by default. Details and acceptance: `desktop-connector.md`, "Updating and closing".
- **Connector 1.1.1:** 21,704,600 bytes, sha256 `7ca208694e05decc1918752195c01813bdb91500e5600f3ddf19f70d6acb6487`, unsigned.
- **Panel:** unstyled classes replaced by a three-step panel; version, size and SHA-256 are read from the served file
  (`src/server/installer.ts`); account rows show one status, masked login and Real/Demo; no financial entry for demo accounts.
- No migration, no server API, calculation or capture-permission change.

## P2J-R1-R: near-real-time live MT5 figures (2026-12-25, PR #48)

- **Cause:** the page asked every 15 s, and one `/sync` message took several seconds over the distance to the database (a round trip per
  changed position) while the connector waited for the answer. Together: figures 13 to 30 s behind MT5.
- **Now:** connector -> `POST /api/connector/v1/live` -> server memory -> `GET /api/live` (event stream) -> only the affected components.
  `/sync` stays the only durable path; snapshot throttling is unchanged and live messages are never stored.
- **Connector 1.2.0.** Older connectors keep working at their old pace. No migration, no financial formula change.
- Measurements, limits and acceptance state: `mt5-integration.md`, P2J-R1-R.
- **Open:** acceptance with moving prices and owner-made opens/closes (market closed on 2026-12-25). P2K: live figures are held in one
  server process, so hosting with several processes needs a shared transport.

## P2J-R2: connection codes, guided connection, live Overview and the motion system (2026-12-26, PR #49)

- **Connection codes** (`src/server/dal/connector.ts`, `POST /api/connector/v1/connect`): the owner ticks saved accounts, gets one code
  (12 characters, 10 minutes, one use, hash only, up to 20 accounts) and types it into the connector. No migration: a code is a set of
  `connector_devices` rows. Rules and limits: `security.md`, "Connection codes".
- **Connector 1.3.0:** redesigned window; an account starts after "Sync This Account" while it is open in MT5, so accounts of one terminal
  are done one after another and accounts of several terminals side by side. Login, server and currency are checked before and after every
  read. It upgrades 1.2.0 in place and keeps authorizations and settings. Browser authorization and the older pairing still work.
- **Overview:** compact Live MT5 Data directly below the Trading Calendar, one account at a time within the page's Real/Demo view,
  numbered pages of 5, 10 or 20, totals from every position. It shares the live stream and the tables of Account Details; no new polling.
- **Whole app:** durations only in `src/app/motion.css`, reduced motion respected, one busy state per action, BUY green / SELL red as an
  icon with a word, independent of the P&L colour.
- **Automatic screenshots card:** redesigned, off by default, settings only in the web app.
- No permission, RLS, calculation or stored-data change.

Measured on this PC with synthetic accounts (medians; the live rows with 234 ms added to every database round trip, three terminals):

| | Before | After |
|---|---|---|
| Overview load / largest paint | 772 / 204 ms | 792 / 228 ms |
| Analytics / Journal load | 390 / 220 ms | 423 / 232 ms |
| Sidebar click to page | 81 ms | 92 ms |
| Filter / edit drawer | 65 / 47 ms | 62 / 47 ms |
| MT5 to screen, median / p95 | 0.28 / 0.68 s | 0.30 / 0.68 s |
| Connector CPU / RAM per terminal | 0.3 to 0.5 % / 26 MB | 0.3 to 0.5 % / 21 MB |
| Connector traffic per terminal | 82 to 85 KB/min | 77 to 80 KB/min |
| Database write statements, three terminals | 247/min | 243/min |

Layout shift stayed at 0 on page loads and below 0.02 while live figures moved; charts were not redrawn by live messages.

- **Verified with synthetic MT5 terminals only:** code flow, sequential and side-by-side synchronization, pause, resume, live figures.
- **Open:** owner acceptance with real terminals, moving prices and a second real account; real screenshot capture (needs a broker-approved
  account). The installer is unsigned, so Windows SmartScreen warns. Live figures are held in one server process (P2K).
- Installer version, size and checksum are in `public/connector/TradeAxisConnectorSetup.json` after each build and on PR #49.

## P2K.2: server security and abuse prevention (2026-12-26)

Follows the P2K.1 assessment, which stays private. No migration, no new dependency, no change to formulas, stored records, permissions, RLS
or the interface. MT5 synchronization stays read-only.

- **Reports** (`src/lib/markup.ts`, `mt5-report.ts`, `mt5-import.ts`, `imports.ts`): HTML, XLSX, XML and CSV are read once from start to end.
  Limits apply to file size, unpacked size, rows, columns, cells, text length and the search that matches closing deals. A damaged or
  oversized file gets a short explanation and imports nothing.
- **Imports:** the file is read and checked before the database transaction starts. One file per user at a time, two per server process,
  a short queue, and a limit per user.
- **Connector requests:** every message has a size and time limit. Refused senders are turned away before the message is read or the database
  is asked. Nobody can use up another user's connection attempts. Changes in one workspace do not touch the connectors of another.
- **Database:** no transaction waits for the exchange-rate provider or for parsing. Every transaction works in UTC.
- **Memory:** live figures, rate limits and caches are bounded, and unused entries are removed.
- **Exports:** text that a spreadsheet would run as a formula is neutralized in more forms.
- **Connector source:** it sends its authorization only to the address the owner entered. Part of the next connector release; the
  published installer 1.3.0 is unchanged.

Measured on this PC (synthetic files, milliseconds):

| | Before | After |
|---|---|---|
| Damaged files, 100 KB | 242 to 7,710 | 1 to 34 |
| Damaged HTML, XML and XLSX, 10 MB | not measured; grew with the square of the size | 8 to 578 |
| Valid HTML, 500 positions: read / check | 66 / 356 | 62 / 117 |
| Valid HTML, 2,500 positions (5.4 MB): read / check | 196 / 2,133 | 242 / 524 |
| Valid XML, 2,500 positions: read / check | 260 / 2,092 | 353 / 391 |

- **Same results:** the old and new readers were compared on generated reports in every format and on 6,000 time-zone conversions. All valid
  files gave identical trades. 82 deliberately damaged files gave a different result; no trade was invented in any of them.
- **Tests:** `tests/unit/resource-limits.test.ts`, `tests/db/abuse.test.ts`, `connector-desktop/tests/test_api.py`.
- **Limitations:** rate limits and live figures are held in one server process (P2K.4 and P2K.7). `TRADEAXIS_TRUSTED_PROXY` must be set on a
  host other than Vercel that puts its own proxy in front (`operations.md`).

Owner decisions (2026-12-26): the repository stays public temporarily; the full assessment stays private and local; PostgreSQL is the
preferred shared rate limiter for P2K.4, subject to a benchmark; Supabase Realtime is the preferred candidate for P2K.7, subject to security
and performance tests; no paid service without approval; no public deployment or registration; Phase 3 stays on hold.

## P2K.3: database security and performance (2026-12-26)

Released 2026-12-26 (PR #51), owner verification pending. No formula, stored record or interface changes. The app before and after works with the database before
and after, in any order.

- **Migration `20261226000000_database_hardening`** (sha256 `a96a89c461f669b6ec16a4af9530d0270f314dd03dfa911721982212398226ad`), applied to the official project 2026-12-26 with owner approval (backup log in `operations.md`). It changes rights, policies,
  function settings, one trigger and two indexes. It adds no table or column and touches no row. Rules: `security.md`, "Database permissions".

| App role | Before | After |
|---|---|---|
| Tables where every column could be updated | 16 | 0 |
| Columns it may update | 335 | 215 |
| Tables it may delete from | 24 | 11 |
| Functions it may call | 4 | 3 |
| Broker values of a synchronized or imported trade | protected by the server code | protected by the database too |

- **Slow pages:** every page read each account's complete balance history to show its newest balance. It now reads one row per account
  (`withSnapshots` in `core.ts`). This part needs no migration.
- **Dependencies:** `mysql2` 3.25.0 and `effect` 3.22.6, both used only by the Prisma command line tool, are pinned with `overrides`; Prisma stays on
  7.10.1. `npm audit` reports 0 vulnerabilities. Remove the overrides when Prisma ships these versions. Pillow has no fixed version yet; the affected
  module is left out of the next connector build.

Measured on this PC with synthetic data (2 workspaces; 50,000 trades, 100,000 deals and 50,000 balance snapshots in the larger one). Median
milliseconds, through the real server functions:

| | Before | After |
|---|---|---|
| All records for the pages | 8,257 (database 6,518) | 3,464 (database 617) |
| Account list | 2,017 | 13 |
| Account deletion preview | 1,322 | 35 |
| Live account view | 29 | 18 |
| Save Journal | 17 | 20 |
| Synchronize a closed trade | 61 | 58 |
| Synchronize a heartbeat | 26 | 32 |

The last three are the same within measurement noise. The rest of the first row is the app turning 50,000 trades into page data.

- **Same results:** old and new code gave identical trades, totals (Real and Demo apart), settlements, balances and live figures on both workspaces.
- **Tests:** `tests/db/permissions.test.ts`, `isolation.test.ts` (now every table), `grants.ts`.
- **Open:** pages still load a workspace's complete history (measure again in the P2K load test).

## P2K.4: shared rate limits, storage quota and usage controls (2026-12-26)

Released 2026-12-26 (PR #52); migration owner-approved and applied. Owner acceptance pending. No formula, stored record, connector or
automation-only rule changes. Rules: `security.md`, "Usage controls (P2K.4)".

- **Migration `20261227000000_usage_controls`** (sha256 `05a205708ddad98b34d542fcd2993123f2c4fd9b69b50748178e51d06f5ef0fa`), applied to the official project 2026-12-26. It adds
  three tables, their functions and three triggers, and changes no existing row, column, policy or right. Order: migration first, then the app. The
  earlier app works on the new database; this app needs the migration.
- **Shared limits** replace the per-process ones as the deciding count. The per-process ones stay in front, as a first stop and as the fallback.
- **Quota:** 100 MB per workspace, 8 connected MT5 accounts, 1 import and 2 uploads at a time. Unchanged: 8 screenshots per trade, 3 MB per
  screenshot, receipt or certificate, 2 MB per profile or strategy image, 10 MB per report.
- **Usage** card in Workspace settings. The demo has none.
- **Large reports:** Next.js cut request bodies at 10 MB, and a report travels as base64, so reports above about 7.5 MB failed. The limit is now
  15 MB (`next.config.ts`), and a browser test previews a 9 MB report.

### Measurements

On this PC, PostgreSQL 17, synthetic data, four server processes with five connections each, through the real connector routes. Every user has
one connected account that sends live figures every second (the maximum) and a saved message every three seconds. **These compare two versions
on one computer. They are not a production capacity.** The official database is far away, so each database call takes longer there.

Milliseconds, median / 95th percentile, first seconds left out:

| Users | Live, before | Live, after | Saved message, before | Saved message, after | Refused by a limit |
|---|---|---|---|---|---|
| 10 | 0.5 / 10 | 0.9 / 12 | 30 / 65 | 30 / 49 | 0 |
| 50 | 0.4 / 8 | 0.8 / 11 | 29 / 141 | 30 / 123 | 0 |
| 100 (60 s, after only) | - | 0.6 / 2.4 | - | 24 / 78 | 0 |
| 200 (14 s of warm-up) | 0.3 / 0.6 | 0.6 / 1.7 | 22 / 279 | 24 / 61 | 0 |
| 250, all starting at once | 0.5 / 4,072 | 2,379 / 6,523 | 3,181 / 4,883 | 4,839 / 8,123 | 0 |
| 500, all starting at once | 9,940 / 10,066 | 10,004 / 10,103 | 10,038 / 10,188 | 10,026 / 10,220 | 0 |

- **200 users once running:** no meaningful difference. **250 starting at once:** both versions queue for the 20 connections and the new one
  queues longer, because every process first asks for every connector. **500:** both versions overload this PC and refuse messages, which
  connectors send again.
- **Database writes by the limits:** 1,340 rows a minute with 100 users (about 13 per user), out of 7,540 in total. 8,000 messages a minute need
  far fewer counts because a process takes several uses at once.
- **One count:** 0.45 ms median alone, 0.7 ms with 5 connections, 3 ms with 20 (about 6,000 a second), 9 ms with 50.
- **Atomic:** 20 connections asking about 5,500 times a second for one key with a limit of 1,000 got exactly 1,000.
- **Table size:** 3 rows per connected user (280 KB with 100 users). 100,000 expired rows were removed by ordinary calls within seconds; the
  file on disk (36 MB in that test) is reused, not given back.
- **Quota calculation:** 1.3 ms with 100 files, 1.7 ms with 1,000, 7 ms with 10,000.

**Verdict:** PostgreSQL is suitable. The connector's own database work reaches its limit first, not the counts. Redis is not recommended.

### Estimated use

Upper bounds from the measured rates, every user connected with one account and prices moving all day; 500 is extrapolated.

| Users | Limit writes a minute | Requests a day (live and saved) | Files if every quota is full |
|---|---|---|---|
| 10 | 130 | 1.2 million | 1 GB |
| 50 | 670 | 5.8 million | 5 GB |
| 100 | 1,340 | 11.5 million | 10 GB |
| 500 | 6,700 | 58 million | 50 GB |

- **Requests are the main cost risk.** One account sends up to 115,000 a day, each one a function call on Vercel. Estimate and the open choice: "P2K.7".
- **Storage:** Supabase Free holds 1 GB of files for the whole project, so about 10 full workspaces.

### Known limitations

- Reports above about 3.3 MB would have been refused by Vercel. Solved in P2K.6.
- The limits on failed sign-ins for one email from everywhere are wide, but many addresses together can still use them up. The emailed
  code or link stays available.
- Without a trusted forwarding header (`TRADEAXIS_TRUSTED_PROXY`) sign-in has no limit per address, only per email.
- Cleanup of unfinished uploads runs on use; there is no scheduled worker. Unfinished uploads count until then.
- Replacing a file needs room for both files until the old one is removed.
- Past the page limit (180 full page loads a minute) a page says its records were not loaded.
- Live figures were still held in one server process. Solved by P2K.7, once its migration is applied.

## P2K.5: public registration, authentication and onboarding (2026-12-26)

Built on `feat/p2k5-registration-onboarding`. Registration stays closed on the official project until P2L; nothing changes for the owner's
sign-in. No new dependency or paid service, no change to formulas or to the read-only MT5 synchronization. Rules: `security.md`, "Public accounts".

- **Registration:** `/register` (address only), `/auth/confirm` (button behind every emailed link, first password), sending again, one private
  workspace per user on the first visit.
- **First visit:** required consents on their own screen, then a welcome window where every field is optional, then the getting-started guide on
  the Overview. The guide ticks what is really saved; Workspace preferences shows it again. Video tutorials are a line of text for now.
- **Settings:** the profile is saved on the server. New tabs Security (password, sessions, connected devices) and Privacy and data (consents,
  export, account deletion).
- **Testing access:** every user gets every function. There is no plan, price, payment or lock in the code or the database; the P2K.4 limits hold.
- **Personal installation (registration closed):** no consent screen, welcome window or account deletion; the owner's profile is marked as onboarded.
- **Migration** `20261228000000_public_onboarding` (sha256 `d217b4188ad36169f19d4429dc1eb8f7c2a0b9ff1866e5941a7b2d18968790a0`): additive, rehearsed,
  applied 2026-12-26 with owner approval, every existing row unchanged. See `operations.md`.
- **Tests:** `tests/unit/public-accounts.test.ts`, `tests/db/public-accounts.test.ts`, `tests/auth-public` (two new users in a real browser against
  Supabase's own Auth and Storage in CI, inside the "Sign-in tests" check).
- **Open:** legal review of the texts and of how long backups may keep deleted data; two-factor enrolment; a transactional email provider; the real
  delivery test to outside addresses (P2L).

## P2K.6: browser, API and hosting protection (2026-12-26)

Built on `feat/p2k6-browser-hosting-hardening`. No migration, new dependency, purchase or deployment; formulas, records and the read-only MT5
synchronization are unchanged. Rules: `security.md`, "Browser and hosting protection". Hosting: `deployment.md`.

- **Browser:** a Content Security Policy with a nonce per answer, HSTS over `https`, Permissions-Policy, isolation headers, `__Host-` cookies.
- **Requests:** anything that changes something must come from our own origin, sign-in included.
- **Reports:** raw bytes packed with gzip instead of base64 in a server action, never stored. The 10 MB limit stays and now fits the hosting limit.
  The import itself (`src/server/dal/imports.ts`) did not change.
- **Bot check:** Cloudflare Turnstile on four forms, off until the owner approves it. Tested against a stand-in; nothing was sent to Cloudflare.
- **Hosted settings:** refused with a privileged credential, in a preview deployment, or open for registration without the bot check.
- **Local launcher:** `operations.md`, "Local server".
- **Not built, for the owner to decide:** two-factor sign-in; an idle limit on the server; approved legal texts.

## P2K.7: scalable real-time MT5 synchronization (2026-12-26)

Built on `feat/p2k7-realtime-sync`. **The migration is not applied; it awaits owner approval, and the app needs it.** No new dependency, purchase
or deployment. Formulas, trade records, duplicate rules and the read-only MT5 access are unchanged. Design and the reasons against Supabase
Realtime: `mt5-integration.md`, "P2K.7". Rules: `security.md`, "Shared live figures".

- **Live figures on several servers:** the newest picture of each account is one overwritten row in PostgreSQL. No price movement becomes history.
- **Accounts:** each keeps its own row, order, pause and connection. One that goes offline does not touch another.
- **Pages:** hidden pages close their stream, reconnects back off with jitter, and a live message carries only what moved.
- **Connector:** jitter on its live retry, in the source only. The published installer 1.3.0 is unchanged and works with this version.
- **Migration** `20261229000000_shared_live_pictures` (sha256 `d24eab771177ad8daa1c852bbc21c291ed6903769510418ab400500644038231`): additive, rehearsed on two restored
  backups with every existing row identical, no drift and a verified rollback. See `operations.md`.

### Measured (simulated, 2026-12-26)

Synthetic connectors, 8 positions each, a local database and all processes on the owner's PC. This is not production capacity, and no real MT5
terminal, Supabase or Vercel was involved. Each message goes to a random one of four server processes, as a host would do.

| | Before | After |
|---|---|---|
| 50 users watching, message to page, median / p95 | - | 546 / 866 ms |
| 100 users watching, pages without the newest figures at the end | 85 of 100 | 0 of 100 |
| 100 users watching, message to page, median / p95 | 32 % of the messages arrived | 266 / 1,012 ms |
| 200 users, 10 % watching, pages without the newest figures | 17 of 20 | 0 of 20 |
| 500 users, 10 % watching | - | 0 pages behind, 216 / 977 ms |
| One process, 50 users, message to page, median / p95 | 6 / 46 ms | 6 / 13-15 ms |
| One live message to the browser | about 2,265 bytes | about 530-630 bytes |

- **Errors:** no message reached another user, arrived out of order or was repeated in these runs.
- **Database at 500 users:** 8,294 live row writes a minute, 0.8 MB of write-ahead log a minute, about 1 MB of table. With one process, about
  1,286 extra writes a minute for 50 users, which is the price of being ready for a second one.
- **Statements:** storing 8 positions takes 1.2 ms (median), 100 positions 4.3 ms, 500 positions 13 ms. Asking for 100 workspaces takes 8.7 ms.
- **Overload:** in one run 200 connectors all sent every second from a cold start. The PC could not keep up: database calls timed out and 38 % of the
  messages were delivered. An earlier run of the same size was fine. The real limit has to be measured on the host in P2L.

### Estimated monthly infrastructure

Calculated, not billed. Prices as published on 2026-12-26. Per user: one account, connector on for 24 hours on 22 market days, a page open 2 hours a
day, 8 positions moving. Supabase compute sizes are a judgement, not a measurement.

| Users | Connector requests | Data to browsers (before) | Database reads for other processes | Vercel Pro | Supabase Pro with compute | Together |
|---|---|---|---|---|---|---|
| 10 | 5.7 million | 0.9 GB (3.6) | 4 GB | $20 | $25 (Micro) | about $45 |
| 50 | 28 million | 4.5 GB (18) | 18 GB | $34 | $25 (Micro) | about $60 |
| 100 | 57 million | 9 GB (36) | 36 GB | $57 | $30 (Small) | about $90 |
| 500 | 284 million | 45 GB (180) | 180 GB | $239 | $75 (Medium) | about $315 |
| 1,000 | 568 million | 90 GB (360) | 360 GB | $475 | $135 (Large, with egress) | about $610 |

- **Not included:** saved history and page loads, files, email, tax, and the longer function time when the database is far from the server.
- **Requests lead the cost.** Most come from connectors nobody is watching, one every 5 s. One every 15 s would bring 1,000 users from 568 to 336 million, but
  the first live figure after opening a page could take 15 s, and it needs a connector release. Not changed; owner decision.
- **Free plans:** the 10-user figure is already above the 1 million function calls of Vercel Hobby.
- **Supabase Realtime for comparison:** its messages alone would add about $28, $68, $385 and $780 for 50, 100, 500 and 1,000 users, because each is counted for
  the sender and for every receiver. The connector requests above would remain.

### Known limitations

- Another process shows a change up to about 1 second later. The first change after a page opens there can take up to 4.5 s.
- A revoked connection disappears from pages on every process within about 4.5 s, and at once from the process that handled it.
- A database crash empties the live rows. They fill again with the next messages; saved records are not affected.
- While the database does not answer, each process shows only what it receives itself.
- Not tested: a real MT5 terminal, a moving market, a real hosting provider.

## Exact next task

**P2K.7:** the owner decides on migration `20261229000000_shared_live_pictures`. After approval: fresh backup, apply, verify (`operations.md`), merge,
then owner verification with a real MT5 account while the market is open. P2K.8 is not started.

**P2K.6:** owner verification: start with the launcher, sign in, check the charts, a private image and a PDF in both themes, and preview one MT5
report. Decide on Cloudflare Turnstile.

**P2K.5:** owner verification: sign in, open Settings (profile, Security, Privacy and data), save a profile field and reload. Registration stays closed:
`deployment.md`, "Launch gates".

Owner verification of P2K.4 (sign in, open Workspace settings and check the Usage card).

Owner verification of P2K.3 (sign in, edit a record, synchronize one MT5 account, compare its figures). Owner verification of P2K.2 stays pending (import a known MT5
report, use one connection code, watch the connector keep synchronizing). Real-market verification of P2J stays pending:


Owner verification of P2J-R2 together with P2J-R1 and P2J-R1-R: install connector 1.3.0 over 1.2.0, connect with a code, watch the live
figures with the market open (existing ACG Free Trial account; no capture EA there), then a closeout PR. P2J, P2J-R, P2J-R1 and P2J-R2 stay
"ready for owner verification" until owner acceptance.
