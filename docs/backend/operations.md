# Database setup, backup and recovery

One remote Supabase project is used during personal use: `srrkstlurqsajqsikcwm`. It will hold real records, so it is never treated as disposable.
Destructive work happens only on a local or CI database.

## Settings

Copy `.env.example` to `.env.local` (ignored by Git) and fill in the values from the Supabase dashboard.

| Variable | Used by | Role |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser and server | Public |
| `NEXT_PUBLIC_APP_MODE`, `TRADEAXIS_OWNER_ID`, `APP_URL` | The running app | See `.env.example` |
| `DATABASE_URL` | The running app (`src/server/env.ts` validates it) | `tradeaxis_app`, transaction pooler, port 6543 |
| `DIRECT_URL` | Prisma CLI only | `postgres`, session pooler, port 5432. A network without IPv6 cannot use the direct address |
| `TEST_DATABASE_URL` | Database tests only | A local server |

The migration creates `tradeaxis_app` without a login. `npm run db:app-role` gives it a random password, sends the server only its SCRAM
verifier and writes `DATABASE_URL` to `.env.local`. Run it again to rotate the password, then restart the app.

`npm run env:check` shows which settings are present without their secret values; use it instead of opening or searching `.env.local`.

The app requires `sslmode=verify-full`: it checks the certificate against Supabase's CA (`src/server/supabase-ca.ts`, valid until 2031-04-26)
and the host name. `DIRECT_URL` for the Prisma CLI only encrypts (`sslmode=require`).

## Personal workspace on this computer

1. `npm run db:app-role`, once.
2. `npm run owner:create` asks for the owner's address. It must belong to a member of the Supabase organization, or no email arrives.
3. `npm run build && npm run start`, open http://localhost:3000, choose "Forgot password?" and follow the emailed link in the same browser profile.
   Ask once, on this computer, and open the newest email. If none arrives, read the server's output for `auth:` lines and wait an hour.
4. The browser suite needs the demo: `NEXT_PUBLIC_APP_MODE=demo npm run build`, then `npm run test:e2e`.

Before the first real record (P2D): make both backup files below, restore them into a local database once, and record the row counts.
Done 2026-12-23 (P2D-R), see the backup log below.

## Local database

`npm run test:db` needs a local PostgreSQL 17 server in `TEST_DATABASE_URL`. It creates an empty database, applies every migration, tests it and
drops only that database. It refuses any server that is not on this computer. CI runs the same tests on Supabase's own PostgreSQL image.

## Migrating the official project

1. Merge nothing that CI has not deployed from empty.
2. Take a backup (below). For the first migration, confirm instead that the project is still empty with the preflight query.
3. `npm run db:status`, and check that the address shows the official project and that the pending list is the expected one.
4. `npm run db:deploy`. Prisma sends each migration as one transaction, so a failed one leaves no partial change.
5. `npm run db:status` again, then the checks in "Verify".

`prisma/guard.ts` refuses every other Prisma command on a remote database, including `migrate reset`, `migrate dev` and `db push`.

If a migration fails: do not reset and do not edit the history table by hand. Read the error, confirm that nothing was applied, correct the
file only if it was never applied anywhere remote, and otherwise add a new migration. `migrate resolve` needs the owner's decision.

## Verify

Read-only, in the SQL editor. Expected after the first migration: 22 tables, 0 without row level security, 0 grants to browser roles, 0 rows.

```sql
select
  (select count(*) from pg_tables where schemaname = 'app' and tablename <> '_prisma_migrations') as tables,
  (select count(*) from pg_tables where schemaname = 'app' and tablename <> '_prisma_migrations' and not rowsecurity) as without_rls,
  (select count(*) from information_schema.role_table_grants where table_schema = 'app' and grantee in ('anon', 'authenticated', 'PUBLIC')) as browser_grants,
  (select count(*) from app.workspaces) as workspaces,
  (select count(*) from auth.users) as users;
```

## Backups

On 2026-12-21 the project listed no backup, and point-in-time recovery was off. Paid options (daily backups, point-in-time recovery) need the
owner's approval. Until then backups are manual: **before the first real record, before every migration, and weekly while in use.**

With the PostgreSQL 17 client tools (`pg_dump` version 17 or newer) and the session connection:

```bash
pg_dump --format=custom --schema=app --file=tradeaxis-app-YYYY-MM-DD.dump "$DIRECT_URL"
pg_dump --format=custom --data-only --table=auth.users --table=auth.identities --file=tradeaxis-auth-YYYY-MM-DD.dump "$DIRECT_URL"
```

- `pg_dump` does not know `uselibpqcompat`; leave that parameter out of `DIRECT_URL`.
- `user_profiles.id` is the Supabase user id, so the second file is needed to sign in to restored records.
- The files hold personal records and password hashes. Keep them encrypted, outside this repository, with one copy off this computer.
- Private files are not in a database backup. They need their own copy from P2E on.

## Recovery

1. Never restore over the official project. Restore into an empty local database first:
   `createdb tradeaxis_restore`, create the role `tradeaxis_app`, then
   `pg_restore --no-owner --exit-on-error --dbname=tradeaxis_restore tradeaxis-app-YYYY-MM-DD.dump`.
2. Compare row counts and the ledger and trade sums per account with the last known values.
3. A few lost or wrong records: copy only those back, in a reviewed transaction.
4. The whole project is lost: the owner decides on the target. Restore the auth file first, then the app file.

CI dumps and restores the migrated schema on every pull request.

### Backup log

Client tools on the owner's computer: PostgreSQL 17.12 binaries (EnterpriseDB zip) in `C:\Users\kaile\tools\pg17\pgsql\bin`, not installed
system-wide. Backup files stay outside the repository, in `C:\Users\kaile\TradeAxis-backups\`; the auth file holds password hashes, so
never copy it anywhere shared. Connect with `PGSSLMODE=verify-full` and `PGSSLROOTCERT` set to the certificate in `src/server/supabase-ca.ts`.

| Date | Files | Restore test (local PostgreSQL 17) |
| --- | --- | --- |
| 2026-12-23, before the P2D-R migration | `tradeaxis-app-2026-12-23-pre-p2d-r.dump`, `tradeaxis-auth-2026-12-23-pre-p2d-r.dump` | Passed: 1 workspace, 1 firm, 1 account, 1 connection, 2 audit lines, 0 trades, 0 ledger entries, 22 tables with RLS, 1 migration. The P2D-R migration then applied to the restored copy |
| 2026-12-24, before the P2G-R migration (rehearsal; the owner later approved and it was applied 2026-12-24) | `tradeaxis-app-2026-12-24-pre-p2g-r.dump`, `tradeaxis-auth-2026-12-24-pre-p2g-r.dump` | Passed on local copy `p2gr_restore`: 1 workspace (USD), 1 account, 4 trades, 4 journal entries, 0 ledger entries, 14 audit lines, 22 tables with RLS, 84 policies, 79 grants, 4 migrations. The P2G-R migration then applied with no drift (23 tables with RLS, 87 policies, 81 grants); trade and account content hashes unchanged, account currency USD. Rollback script rehearsed: restored the exact prior state, then the migration re-applied |
| 2026-12-24, before applying P2G-R to the official project | `tradeaxis-app-2026-12-24-pre-p2g-r-apply.dump`, `tradeaxis-auth-2026-12-24-pre-p2g-r-apply.dump` | Passed on local copy `p2gr_apply_restore`: row counts, content hashes of all 22 tables, 4 migrations, 22 tables with RLS, 84 policies and 79 grants identical to the official project. Migration rehearsed with no drift; the official apply then gave the same result (23 / 87 / 81, hashes unchanged) |
| 2026-12-23, before the P2F-R migration | `tradeaxis-app-2026-12-23-pre-p2f-r.dump`, `tradeaxis-auth-2026-12-23-pre-p2f-r.dump` | Passed on local copy `p2fr_restore`: 4 historical manual trades, 4 journal entries, 0 ledger entries, 22 tables with RLS, 3 migrations. The P2F-R migration then applied to the restored copy with no drift; after the official apply, content hashes of trades, journal, strategies, accounts and audit lines matched |

## Synthetic and real records

- A synthetic workspace has `is_test = true` and its own user. The app sets the marker only when it creates the workspace and can never change it.
- Composite foreign keys and row level security stop any link or query between it and a personal workspace.
- Cleanup on the official project removes records of one named test workspace, after listing them. No cleanup selects by date, name or age.
- Demo fixtures are never inserted. No CI job knows an address or password of the official project.
