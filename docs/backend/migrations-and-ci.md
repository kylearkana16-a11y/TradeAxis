# Prisma migrations and CI

CI runs from `.github/workflows/ci.yml`. There is no Prisma schema or migration yet.

## Migration authority

`prisma/migrations` is the only history. Tables, constraints, functions, grants, RLS and storage policies all live there as SQL. No dashboard
edits, no `supabase/migrations`, no `prisma db push` outside a disposable database.

1. Edit `prisma/schema.prisma`, then run `prisma migrate dev --create-only`.
2. Add the parts Prisma cannot express to the same `migration.sql`: checks, functions, grants, RLS. A new table and its policies ship together.
3. Review the SQL, apply it to a disposable database, run the RLS tests, open a pull request.
4. Never edit an applied migration. Fix forward. Use expand, migrate, contract for a change that running code depends on.

Prisma 7 specifics:

- URLs live in `prisma.config.ts`, not the schema. Its `url` is the **direct** connection for the CLI. The app passes the pooled URL to `PrismaPg`.
- Since 7.10 new projects may use `prisma7.config.ts`, which wins when both exist. Keep exactly one.
- The shadow database may lack Supabase's `auth` and `storage` schemas. Migrations therefore do not reference `auth.users`, and storage policies
  run only when `storage.objects` exists. A CI check on a Supabase stack proves that they were really created.
- Roles belong to the whole server: create `tradeaxis_app` only if missing, without a password.
- Do not rely on Prisma to report drift in checks, functions or policies. The catalog test in `security.md` covers them.

## Databases

| Environment | Database | Migrations |
| --- | --- | --- |
| Local | A separate Supabase development project, or PostgreSQL in WSL. The full local stack needs Docker and is heavy for this 8 GB PC | `migrate dev` |
| Test | Disposable Supabase stack on the CI runner, new for each run | `migrate deploy` on empty |
| Preview | Separate project, seeded with synthetic data | `migrate deploy` from CI |
| Production | Approved project `sojvleebwyeuzuskeufw` | `migrate deploy`, started by the owner, after a verified backup |

Before the first production migration, inspect that project read-only for existing tables and a `_prisma_migrations` table. Work from the
superseded commit `db1b2f3` may already have been applied there. If tables or a history exist, stop and report them: the owner decides between
a baseline and a clean start. Never start a second history or drop anything unasked.

Test helpers refuse any database that lacks a marker row created by the test setup, and any address containing the production reference.

## GitHub Actions

| Job | Content | State |
| --- | --- | --- |
| `static` | Typecheck and lint | Active |
| `unit` | Vitest, including reconciliation and import duplicates | Active |
| `build` | Production build | Active |
| `e2e` | Playwright on that build, installed Chrome, three machines with **one worker** each | Active |
| Secret scan, client bundle checks | Before the first secret or server module exists | P2B |
| `database` | Supabase stack, deploy from empty, drift check, catalog and RLS tests | P2B, with the first migration |
| `auth` | Register, sign in, recovery, expiry, A/B isolation through the app | P2C |

- `e2e` reuses the output of `build`. It may be split across separate machines, never into more workers on one. The full suite is the sum of
  the three parts. No retries.
- First run (2026-12-21, run 50796645105): 146 unit tests and 139 browser tests passed, in about 5 minutes.
- Triggers: pull requests to `main`, pushes to `main`, and manual runs. A new commit cancels the older run of the same pull request.
- Every job installs with `npm ci` from `package-lock.json`, on Node 24, with the npm download cache.
- After a browser failure, traces, screenshots and the report are kept for 7 days. All test data is synthetic.
- Permissions: `contents: read`. Actions pinned by commit. The workflow uses no secret, and none may be added to these jobs.
- No deployment job.

**Limit:** GitHub refuses branch protection for this private repository on its current plan, and auto-merge is off. Checks can run but cannot be
required. Until that changes, whoever merges must confirm that every job passed on the exact head commit: `gh pr checks <number>`.
Never merge a failed, cancelled or unfinished run.

Sources: [Prisma 7 upgrade](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7),
[Prisma config](https://docs.prisma.io/docs/orm/v7/reference/prisma-config-reference).
