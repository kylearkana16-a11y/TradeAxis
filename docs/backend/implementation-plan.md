# Backend plan and progress

- **Phase:** P2A, architecture and audit. Documentation only. Complete.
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

## Sequence

| Phase | Scope | Finished when |
| --- | --- | --- |
| P2B | Reconciliation decision, CI, exact dependencies, Prisma schema, first migration, RLS, isolation tests. Disposable databases only | Deploys from empty; every table passes the A/B tests |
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

P2B, only after owner authorization. Start with the `db1b2f3` decision and CI; both can proceed before any migration.
