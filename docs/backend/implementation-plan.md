# Backend plan and progress

- **Phase:** P2B.2R, old server commit superseded. Complete; the Supabase preflight is still blocked (see "Migration readiness").
- **Before it:** P2B.1-2, CI. Complete. P2A, architecture and audit. Documentation only. Complete.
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
- **What remains:** its migrations may once have been applied to the approved Supabase project. Only the preflight below can show that.

## Supabase preflight: blocked, nothing inspected

Checked on 2026-12-21 for the approved project `sojvleebwyeuzuskeufw`:

- The repository has no Supabase configuration, environment file or connection string.
- The Supabase CLI on this PC is signed in, but that account does not list the approved project. The one project it lists has a different
  reference, so it was not opened.
- Checked again in P2B.2R, same result. The project address answers (HTTP 401 without a key), which says nothing about its contents.
- No query was sent to any database. Whether the approved project is empty, and what it contains, is unknown.

| To compare with `database-schema.md` | Existing |
| --- | --- |
| 23 proposed tables, columns, types, constraints, indexes, foreign keys | Unknown |
| RLS, policies, roles, grants, functions | Unknown |
| Storage buckets | Unknown |
| Migration history (`_prisma_migrations`, `supabase_migrations`) and record counts | Unknown |

Access needed, one of these:

1. The owner adds this PC's Supabase account to the project's organization, with a read-only role if the plan offers it.
2. The owner runs `supabase login` on this PC with the account that owns the project.
3. A database user that can only read the catalogs. Its connection string goes in an untracked `.env` file, never in chat, Git or GitHub.

The inspection then reads metadata and counts only, in a read-only transaction.

## Migration readiness: not ready

| Prerequisite | State |
| --- | --- |
| CI validates every pull request | Done |
| `db1b2f3` settled | Done, superseded by the owner |
| Approved project inspected read-only | Open |
| Isolated development database, as described below | Open, not available |
| `database` CI job on a disposable Supabase stack | Comes with the first migration |

### Development database requirements

- A separate Supabase project, never a schema or branch inside `sojvleebwyeuzuskeufw`. Same PostgreSQL major version and region as that project;
  both are read during the preflight.
- Synthetic data only. It holds no copy of real records and may be reset at any time.
- Supabase Auth and Storage enabled, because plain PostgreSQL cannot test the sessions, storage policies or pooler.
- Two connections: direct for Prisma Migrate, pooled for the app as `tradeaxis_app` (`security.md`). Prisma also needs a shadow database.
- Its own credentials, in an untracked `.env` file. The marker row and the production-address refusal of `migrations-and-ci.md` apply.
- The owner creates it, since a project can add cost. CI needs none: it starts a disposable stack for each run.

## Sequence

| Phase | Scope | Finished when |
| --- | --- | --- |
| P2B.1-2 | CI and read-only preflight | CI done; preflight blocked on access |
| P2B.2R | Old server commit superseded | Done |
| P2B | Read-only preflight, exact dependencies, Prisma schema, first migration, RLS, isolation tests. Disposable databases only | Deploys from empty; every table passes the A/B tests |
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
| Access to Supabase project `sojvleebwyeuzuskeufw` | Any option in "Supabase preflight" | P2B |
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

The owner gives access to the approved Supabase project and creates the development project. Then run the read-only preflight. The Prisma schema
follows only after both, and only after owner authorization.
