# Prisma migrations and CI

CI runs from `.github/workflows/ci.yml`. Commands, backup and recovery: `operations.md`.

## Migration authority

`prisma/migrations` is the only history. Tables, constraints, functions, grants, RLS and storage policies all live there as SQL. No dashboard
edits, no `supabase/migrations`, no `prisma db push` outside a disposable database.

1. Edit `prisma/schema.prisma`, then run `prisma migrate dev --create-only`.
2. Add the parts Prisma cannot express to the same `migration.sql`: checks, functions, grants, RLS. A new table and its policies ship together.
3. Review the SQL, apply it to a disposable database, run the RLS tests, open a pull request.
4. Never edit an applied migration. Fix forward. Use expand, migrate, contract for a change that running code depends on.

Prisma 7 specifics:

- URLs live in `prisma.config.ts`, not the schema. Its `url` is the **direct** connection for the CLI. The app passes the pooled URL to `PrismaPg`.
- The history table is `app._prisma_migrations`, set by `prisma/guard.ts`. In `public` the Supabase Data API could expose it.
- `migrate diff --from-empty` prints nothing, without an error, when no `DIRECT_URL` is set.
- Since 7.10 new projects may use `prisma7.config.ts`, which wins when both exist. Keep exactly one.
- The shadow database may lack Supabase's `auth` and `storage` schemas. Migrations therefore do not reference `auth.users`, and storage policies
  run only when `storage.objects` exists. A CI check on a Supabase stack proves that they were really created.
- Roles belong to the whole server: create `tradeaxis_app` only if missing, without a password.
- Do not rely on Prisma to report drift in checks, functions or policies. The catalog test in `security.md` covers them.
- A pending remote migration ships with its rehearsal: back up the official project, restore into a local PostgreSQL 17 database, deploy,
  confirm `migrate diff --from-config-datasource` prints an empty migration, compare row counts and content hashes, rehearse the rollback
  when there is one, and only then ask the owner to approve the remote apply (P2G-R: `20261224000000_multi_currency`, approved and applied 2026-12-24).

## Databases

| Environment | Database | Migrations |
| --- | --- | --- |
| Local | A disposable PostgreSQL 17 server on this PC. The full Supabase stack needs Docker and is heavy for 8 GB | `migrate dev` |
| Test | Disposable Supabase PostgreSQL on the CI runner, new for each run | `migrate deploy` on empty |
| Official | `srrkstlurqsajqsikcwm`, the only remote project: development, testing and personal use | Reviewed, additive `migrate deploy` with owner authorization, after a backup |

The owner decided on 2026-12-21 to use one remote project. Separate staging and production projects stay possible later: only the settings change.

Before the first production migration, inspect that project read-only again for existing tables and a `_prisma_migrations` table. On 2026-12-21
it had neither (`implementation-plan.md`). If tables or a history exist, stop and report them: the owner decides between
a baseline and a clean start. Never start a second history or drop anything unasked.

Database tests refuse every server that is not local, and create and drop a database of their own.

## GitHub Actions

| Job | Content | State |
| --- | --- | --- |
| `static` | Typecheck and lint | Active |
| `unit` | Vitest, including reconciliation and import duplicates | Active |
| `build` | Production build | Active |
| `e2e` | Playwright on that build, installed Chrome, three machines with **one worker** each | Active |
| Secret scan, client bundle checks | In `static` and `build` | Active |
| `database` | Supabase's PostgreSQL image, deploy from empty, drift, catalog, RLS and rule tests, dump and restore | Active |
| `auth` | Register, sign in, recovery, expiry, A/B isolation through the app | P2C |

- `e2e` reuses the output of `build`. It may be split across separate machines, never into more workers on one. The full suite is the sum of
  the three parts. No retries.
- First run (2026-12-21, run 50796645105): 146 unit tests and 139 browser tests passed, in about 5 minutes.
- Triggers: pull requests to `main`, pushes to `main`, and manual runs. A new commit cancels the older run of the same pull request.
- `auth` builds personal mode and tests sign-in, recovery and codes against Supabase's own Auth server and mail catcher on the runner.
- Every job installs with `npm ci` from `package-lock.json`, on Node 24, with the npm download cache.
- After a browser failure, traces, screenshots and the report are kept for 7 days. All test data is synthetic.
- Permissions: `contents: read`. Actions pinned by commit. The workflow uses no secret, and none may be added to these jobs.
- No deployment job.

**Branch protection (since 2026-12-24, repository temporarily public):** `main` requires a pull request and all 8 checks above (bound to the
GitHub Actions app), up to date with `main`, for administrators too; no force push, no deletion. Auto-merge stays off. Still confirm every
job on the exact head commit with `gh pr checks <number>` before merging. Never merge a failed, cancelled or unfinished run. Dependabot alerts
and security updates are on; their pull requests run the same read-only workflow.

Sources: [Prisma 7 upgrade](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7),
[Prisma config](https://docs.prisma.io/docs/orm/v7/reference/prisma-config-reference).
