# Prisma migrations and CI

This repository has no Prisma schema, migration or workflow today.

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

Before the first production migration, inspect that project read-only for existing tables and a `_prisma_migrations` table. Work from the missing
server commit may already have been applied there. If so, baseline from it instead of starting a second history.

Test helpers refuse any database that lacks a marker row created by the test setup, and any address containing the production reference.

## GitHub Actions

| Job | Content | From |
| --- | --- | --- |
| `static` | `npm ci`, typecheck, lint, secret scan | P2B |
| `unit` | Vitest, including reconciliation and import duplicates | P2B |
| `build` | Production build, client bundle checks | P2B |
| `e2e` | Playwright on that build, **one worker**, installed Chrome, traces kept on failure | P2B |
| `database` | Supabase stack, deploy from empty, drift check, catalog and RLS tests | P2B, with the first migration |
| `auth` | Register, sign in, recovery, expiry, A/B isolation through the app | P2C |

- Jobs run in parallel; `e2e` reuses the output of `build`. It may be split across separate machines, never into more workers on one.
- Triggers: pull requests and `main`. Permissions: `contents: read`. Actions pinned by commit. No production secret exists in GitHub.
- No deployment job.

**Limit:** GitHub refuses branch protection for this private repository on its current plan, and auto-merge is off. Checks can run but cannot be
required. Until that changes, whoever merges must confirm that every job passed on the exact head commit.

Sources: [Prisma 7 upgrade](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7),
[Prisma config](https://docs.prisma.io/docs/orm/v7/reference/prisma-config-reference).
