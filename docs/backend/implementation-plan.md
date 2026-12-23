# Backend plan and progress

- **Phase:** P2C, private authentication. Built and tested against a disposable stack; the owner's real sign-in and email receipt are recorded below.
- **Before it:** P2B.3, database foundation: Prisma schema, first migration, security, tests and CI. Complete: applied to the official project on 2026-12-21.
- **Earlier:** P2B.2R-FIX, official Supabase project corrected and verified. Complete. P2B.2R, old server commit superseded. Complete. P2B.1-2, CI. Complete. P2A, architecture and audit. Documentation only. Complete.
- **Frontend baseline:** `31e7cc2a3892341d3d6caca21801587690d3634e` on `main`.
- **Documents:** `architecture.md`, `database-schema.md` (with the entity diagram and data mapping), `financial-precision.md`, `security.md`,
  `migrations-and-ci.md`, `operations.md`, `mt5-integration.md`.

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
| Login for `tradeaxis_app` | Done, 2026-12-21. Verified through the transaction pooler: no superuser, no BYPASSRLS, no schema changes, no memberships, certificate and host name checked |
| Registration | Closed on the official project, 2026-12-21; a test registration was refused |
| Owner account and real email | Verified 2026-12-23: Gmail delivery, recovery, password, sign-in, persistence and sign-out (owner's 10 tests; Auth records below) |

## Sequence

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

## Exact next task

P2D, only after the owner authorizes it. Then P2D, after owner authorization.
