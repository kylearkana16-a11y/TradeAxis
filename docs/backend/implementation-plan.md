# Backend plan and progress

- **Phase:** P2B.1-2, CI and read-only preflight. CI complete; database work blocked (see "Migration readiness").
- **Before it:** P2A, architecture and audit. Documentation only. Complete.
- **Frontend baseline:** `31e7cc2a3892341d3d6caca21801587690d3634e` on `main`.
- **Documents:** `architecture.md`, `database-schema.md` (with the entity diagram and data mapping), `financial-precision.md`, `security.md`,
  `migrations-and-ci.md`, `mt5-integration.md`.

## Missing server commit `db1b2f3`: unresolved

Full id: `db1b2f3afb32af254b0e2df06143dbbb3afffca9`. Documented workspace: `/home/ubuntu/tradeaxis`, on a server.

| Checked on 2026-12-21 | Result |
| --- | --- |
| Local branches, reflog, stash, unreachable objects | Absent |
| All GitHub branches and pull requests; fetch by full id | Absent; "not our ref" |
| GitHub push history since the repository was created | No push of it. `main` began at `3612ded` |
| Other repositories of this GitHub account | None |
| Usual folders on this PC, WSL Ubuntu, SSH configuration | No copy, no `/home/ubuntu`, no saved host |

Checked again in P2B.1-2 (2026-12-21): still absent from GitHub, and this PC holds no SSH key or saved host for that server. Access needed: the
server address, a user that can read `/home/ubuntu/tradeaxis`, and an SSH key for it. Or the owner runs the command below.

Its contents are unknown, so nothing here claims to match it. To resolve it, the owner runs this on that server, which adds a branch on GitHub
and changes nothing else:

```bash
cd /home/ubuntu/tradeaxis && git push https://github.com/kylearkana16-a11y/TradeAxis.git db1b2f3afb32af254b0e2df06143dbbb3afffca9:refs/heads/archive/server-foundation
```

or states that it is lost or superseded. If it is recovered:

1. Compare it with `main`. It may have an unrelated history; never merge it over the approved frontend.
2. Read its schema, migrations, roadmap and decisions. Compare them with these documents and record each difference.
3. Bring over reusable parts by pull request. If its migrations were ever applied, they become the baseline.

**Gate:** no migration file is written until this is settled and the Supabase project has been inspected read-only.

## Supabase preflight: blocked, nothing inspected

Checked on 2026-12-21 for the approved project `sojvleebwyeuzuskeufw`:

- The repository has no Supabase configuration, environment file or connection string.
- The Supabase CLI on this PC is signed in, but that account does not list the approved project. The one project it lists has a different
  reference, so it was not opened.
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
| `db1b2f3` recovered, or declared superseded by the owner | Open |
| Approved project inspected read-only | Open |
| Separate development database | Open, owner decision |
| `database` CI job on a disposable Supabase stack | Comes with the first migration |

## Sequence

| Phase | Scope | Finished when |
| --- | --- | --- |
| P2B.1-2 | CI and read-only preflight | CI done; preflight blocked on access |
| P2B | Reconciliation decision, exact dependencies, Prisma schema, first migration, RLS, isolation tests. Disposable databases only | Deploys from empty; every table passes the A/B tests |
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
| `db1b2f3` | Recover it, or declare it superseded | P2B |
| Access to Supabase project `sojvleebwyeuzuskeufw` | Any option in "Supabase preflight" | P2B |
| Development database | A separate Supabase project | P2B |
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

Settle `db1b2f3` and give access to the approved Supabase project, then rerun the read-only preflight. The Prisma schema follows only after both,
and only after owner authorization.
