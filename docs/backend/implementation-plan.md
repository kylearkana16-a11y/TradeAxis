# Backend plan and progress

- **Phase:** P2B.2R-FIX, official Supabase project corrected and verified. Two checks stay open (see "Supabase preflight").
- **Before it:** P2B.2R, old server commit superseded. Complete. P2B.1-2, CI. Complete. P2A, architecture and audit. Documentation only. Complete.
- **Frontend baseline:** `31e7cc2a3892341d3d6caca21801587690d3634e` on `main`.
- **Documents:** `architecture.md`, `database-schema.md` (with the entity diagram and data mapping), `financial-precision.md`, `security.md`,
  `migrations-and-ci.md`, `mt5-integration.md`.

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

Compared with `database-schema.md`: 0 of the 23 proposed tables exist, and nothing found conflicts with them. The first migration can start
clean, without a baseline.

Still open, because the API does not show it:

- Policies on `storage.objects`, custom roles and grants. No app table exists, so no app-table policy can exist.
- Schemas with a name other than those above, and the number of Auth users.

The CLI needs a direct database connection for these. Without a database password it creates a temporary login role on the server, so it was
not used in a read-only phase. The owner can instead run this in the project's SQL editor; it only reads:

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

## Migration readiness: not ready

| Prerequisite | State |
| --- | --- |
| CI validates every pull request | Done |
| `db1b2f3` settled | Done, superseded by the owner |
| Official project inspected read-only | Mostly done; storage policies, roles and other schema names open |
| Isolated development database, as described below | Open, not available |
| `database` CI job on a disposable Supabase stack | Comes with the first migration |

### Development database requirements

- A separate Supabase project, never a schema or branch inside `srrkstlurqsajqsikcwm`. PostgreSQL 17 in eu-west-1, like that project.
- Synthetic data only. It holds no copy of real records and may be reset at any time.
- Supabase Auth and Storage enabled, because plain PostgreSQL cannot test the sessions, storage policies or pooler.
- Two connections: direct for Prisma Migrate, pooled for the app as `tradeaxis_app` (`security.md`). Prisma also needs a shadow database.
- Its own credentials, in an untracked `.env` file. The marker row and the production-address refusal of `migrations-and-ci.md` apply.
- Recommended: a project named `TradeAxis Dev` on the free plan, if the organization still has a free slot. The CLI account could not read the plan.
- The owner creates it, since a project can add cost. No paid project without owner approval. CI needs none: it starts a disposable stack for each run.

## Sequence

| Phase | Scope | Finished when |
| --- | --- | --- |
| P2B.1-2 | CI and read-only preflight | CI done; preflight continued in P2B.2R-FIX |
| P2B.2R | Old server commit superseded | Done |
| P2B.2R-FIX | Official project corrected and inspected | Done, except the open checks above |
| P2B | Rest of the read-only preflight, exact dependencies, Prisma schema, first migration, RLS, isolation tests. Disposable databases only | Deploys from empty; every table passes the A/B tests |
| P2C | Authentication, protected routes, demo and real mode, `today` from the source | All existing browser tests pass in demo mode; real mode starts empty |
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
| Open preflight checks | Run the query in "Supabase preflight" and share the result | P2B |
| Development database | A separate Supabase project that meets the requirements above | P2B |
| Enforced checks | A GitHub plan with branch protection for private repositories | P2B |
| Registration | Invitation only until production is approved | P2C |
| Rounding rule (`financial-precision.md`) | Half away from zero everywhere | P2D |
| Archiving strategies (`docs/strategy-lifecycle.md`) | Archive; delete only when never used | P2D |
| Audit detail after permanent deletion | Keep ids and counts only | P2D |
| Partly closed positions (`mt5-integration.md`) | One trade per closed position | P2G |
| Currency conversion | Off until a rate source is approved | Later |

## Verified and not verified

- Verified: the repository audit, npm versions, rounding results on Node 24, and the GitHub plan limits.
- From documentation and search summaries, not tested here: Supabase session, storage and RLS behavior, and Prisma 7 configuration.
- To test first in P2B: `set_config` with Prisma transactions through the Supabase pooler, storage policies calling `app` functions, and
  Prisma's drift check with the hand-written SQL.

## Exact next task

The owner runs the preflight query and creates the development project. The Prisma schema
follows only after both, and only after owner authorization.
