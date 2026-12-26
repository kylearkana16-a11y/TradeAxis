# Database setup, backup and recovery

One remote Supabase project is used during personal use: `srrkstlurqsajqsikcwm`. It will hold real records, so it is never treated as disposable.
Destructive work happens only on a local or CI database.

## Settings

Copy `.env.example` to `.env.local` (ignored by Git) and fill in the values from the Supabase dashboard.

| Variable | Used by | Role |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser and server | Public |
| `NEXT_PUBLIC_APP_MODE`, `TRADEAXIS_OWNER_ID`, `APP_URL` | The running app | See `.env.example` |
| `TRADEAXIS_TRUSTED_PROXY` | The running app | Optional. `1` only behind a proxy that writes `X-Forwarded-For` itself. Not needed on localhost or Vercel |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | The running app | Bot check (`security.md`). Empty until the owner approves it |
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

### Local server (P2K.6)

`Downloads\TradeAxis-start-server.cmd` runs `scripts/start-local.mjs` in `Downloads\TradeAxis-release`, a worktree that always holds the last released
`main` with its personal build. The settings stay in one place, `Downloads\TradeAxis\.env.local`.

- **Already running:** it opens the browser and starts nothing.
- **An older TradeAxis is running:** it asks before stopping it, and stops only a Next.js server or an earlier launcher.
- **Another program holds port 3000:** it leaves that alone and says so.
- **Reach:** the server answers on this computer only (127.0.0.1 and ::1), no longer on the home network.
- **After a release:** stop the server, then in that folder `git checkout --detach origin/main`, `npm ci` when `package-lock.json` changed, and build
  with `NEXT_PUBLIC_APP_MODE=personal` and the settings file. Records are in Supabase and are not touched.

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

After applying the P2H migration to the official project, also check (read-only):
`select id, public, file_size_limit from storage.buckets` gives one row `workspace-files | f | 3145728`;
`select policyname from pg_policies where schemaname = 'storage'` gives the three `tradeaxis_files_*` policies;
`select has_schema_privilege('authenticated','app','USAGE')` is false;
`select checksum from app._prisma_migrations where migration_name = '20261224100000_private_file_storage'` is
`d70ead9ea8e1b2a76c1dd2fdc05c44b5d9b831b3440002b051a4d9793b2d5d92` (P2H-R revision; the superseded draft `584924d9…ffa8` must never be
applied); `select tgname from pg_trigger where tgrelid = 'app.files'::regclass and not tgisinternal` includes `files_lifecycle`. If the bucket row is missing, the Storage server had not run its own
migrations: stop and report, do not create the bucket by hand.

After applying the P2J migration (owner approval required): `select checksum from app._prisma_migrations where migration_name =
'20261224200000_mt5_automatic_sync'` is `1c6c6d403033b1570f5ff2a42e1b0c5dca4a725cf3aa0ccb042dd0d8744e2dad`; 27 tables with RLS, 101
policies, 92 table grants and 303 column UPDATE grants to `tradeaxis_app` in `app`; trades, deals and journal unchanged (count and content);
`app.connector_device` and `app.connector_pairing` are `SECURITY DEFINER`, not executable by PUBLIC. Rollback while no connector data
exists: `TradeAxis-backups/rollback-p2j.sql` (rehearsed).

After the P2J-R1 migration (applied 2026-12-25): checksum of `20261225000000_automatic_trade_screenshots` is
`98e1efbd65d5d848f14da179b7f7ccaa2cf69d1f36595eea78a25e49af4332c5`; 29 tables with RLS, 109 policies, 98 table grants and 335 column UPDATE
grants to `tradeaxis_app`, 0 browser grants; the bucket, the 3 `tradeaxis_files_*` policies and `app_storage` unchanged. Rollback while no
capture, consent or pause exists: `TradeAxis-backups/rollback-p2j-r1.sql` (rehearsed).

After the P2K.3 migration (applied 2026-12-26): checksum of `20261226000000_database_hardening` is
`a96a89c461f669b6ec16a4af9530d0270f314dd03dfa911721982212398226ad`; 29 tables with RLS, 109 policies, 69 table grants and 215 column UPDATE
grants to `tradeaxis_app`, 0 browser grants; every function in `app` and `app_storage` has `search_path=pg_catalog, pg_temp`; row counts and content
hashes of all tables unchanged. The released app works before and after it. Recovery: `TradeAxis-backups/rollback-p2k3.sql` (rehearsed; restores
the exact earlier schema and touches no row).

After the P2K.4 migration (applied 2026-12-26, owner-approved): checksum of `20261227000000_usage_controls` is
`05a205708ddad98b34d542fcd2993123f2c4fd9b69b50748178e51d06f5ef0fa`; 32 tables with RLS, 110 policies, 70 table grants and 215 column UPDATE
grants to `tradeaxis_app`, 0 browser grants; `app.usage_limits` holds one row (104857600 bytes, 8 accounts); the other 29 tables unchanged. Apply it
before starting the P2K.4 app. Recovery: return the app to the earlier version, then `TradeAxis-backups/rollback-p2k4.sql` (rehearsed; restores the
exact earlier schema and touches no existing row).

After the P2K.5 migration (applied 2026-12-26, owner-approved): checksum of `20261228000000_public_onboarding` is
`d217b4188ad36169f19d4429dc1eb8f7c2a0b9ff1866e5941a7b2d18968790a0`; afterwards 35 tables with RLS, 113 policies, 72 table grants and 222 column UPDATE
grants to `tradeaxis_app`, 0 browser grants; every existing row unchanged, and `user_profiles` gains seven columns. The released P2K.4 app works
before and after it; the P2K.5 app needs it. Recovery: return the app to P2K.4, take a backup, then `TradeAxis-backups/rollback-p2k5.sql`
(rehearsed; restores the exact earlier schema, and removes names, consents, session list and deletion records saved since).

After the P2K.7 migration (**not applied; owner approval required**): checksum of `20261229000000_shared_live_pictures` is
`d24eab771177ad8daa1c852bbc21c291ed6903769510418ab400500644038231`; afterwards 38 tables with RLS, 113 policies, 72 table grants and 222 column UPDATE
grants to `tradeaxis_app`, 0 browser grants; every existing row unchanged. Order: fresh backup, migration, then the P2K.7 app. The released P2K.6 app
works before and after it; the P2K.7 app needs it. Recovery: return the app to P2K.6, then `TradeAxis-backups/rollback-p2k7.sql` (rehearsed;
restores the exact earlier schema and removes only live pictures, which the next messages would replace anyway).

Change a workspace's limits (database owner only; the default row has no workspace):

```sql
insert into app.usage_limits (workspace_id, storage_bytes, connected_accounts) values ('<workspace id>', 209715200, 12)
  on conflict (workspace_id) do update set storage_bytes = excluded.storage_bytes, connected_accounts = excluded.connected_accounts, updated_at = now();
```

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
pg_dump --format=custom --schema=app_storage --file=tradeaxis-app-storage-YYYY-MM-DD.dump "$DIRECT_URL"
pg_dump --format=custom --schema-only --schema=storage --file=tradeaxis-storage-schema-YYYY-MM-DD.dump "$DIRECT_URL"
pg_dump --format=custom --data-only --table=storage.buckets --table=storage.objects --file=tradeaxis-storage-data-YYYY-MM-DD.dump "$DIRECT_URL"
```

- The Storage policies call `app_storage.object_access`, which lives outside the `app` schema. Without the `app_storage` file they cannot
  be restored from a backup (only from the migration). Earlier backups lack this file (found 2026-12-25). Restore it after `app` and
  before the policies.

- `pg_dump` does not know `uselibpqcompat`; leave that parameter out of `DIRECT_URL`.
- `user_profiles.id` is the Supabase user id, so the second file is needed to sign in to restored records.
- The files hold personal records and password hashes. Keep them encrypted, outside this repository, with one copy off this computer.
- Private files are not in a database backup: `app.files` holds only their metadata. Copy the objects too (next section).

### Private files (P2H, P2H-R)

```bash
node scripts/storage-backup.mjs backup  D:/TradeAxis-file-backups/YYYY-MM-DD   # read-only: objects + manifest.json (key, size, SHA-256)
node scripts/storage-backup.mjs verify  D:/TradeAxis-file-backups/YYYY-MM-DD   # read-only: live bucket and rows against the manifest
node scripts/storage-backup.mjs restore D:/TradeAxis-file-backups/YYYY-MM-DD   # uploads only missing objects, never overwrites
```

- Take the database dump and the file backup together; restore the database first, then the files (`restore` refuses an object whose row
  or checksum differs). A remote restore needs `--allow-remote`.
- The tool uses the service role key from `.env.local` (Storage only, owner-run; the app never uses it) and reads the database read-only.
  The folder must be outside the repository; it holds private financial documents. Keys and addresses are never printed.
- `backup` refuses to continue if a stored object's checksum differs from its row. It lists rows that are not `ready` (`pending`,
  `validating`, `rejected`, `failed`, `expired`, `deleting`) and objects without a row; it never deletes anything. Only `ready` files are
  copied: no other state holds validated content.
- Cleanup (P2H-R, security.md "Private file storage"): no scheduled worker. Stale reservations and interrupted validations are expired on
  the next reservation in that workspace, rows in a cleanup state are purged after every failure, cancel and removal and once per signed-in
  browser session. A purge can be repeated safely. After a server restart nothing needs to be done by hand: a `validating` row expires
  when its 5-minute deadline passes and its object, if one was written, is removed on the next purge.
- Rehearsed in CI on every pull request (signed-in acceptance, "Test S"): backup, objects removed, previews report "Preview unavailable",
  restore, verify with 0 problems, previews back.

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
| 2026-12-24, before the P2H migration (rehearsal; superseded by P2H-R, never applied) | `tradeaxis-app-2026-12-24-pre-p2h.dump` (sha256 `e23956eb…7ff5`), `tradeaxis-auth-2026-12-24-pre-p2h.dump` (`5068c890…2cc8`), `tradeaxis-storage-schema-2026-12-24-pre-p2h.dump` (`3d1e9fb5…f59d`, structure only) | Passed on local copy `p2h_restore`: content hashes and counts of all 23 tables identical to the official project (1 workspace, 1 account, 4 trades, 4 journal entries, 1 exchange rate, 16 audit lines, 0 files), 5 migrations, 23 tables with RLS, 87 policies, 81 grants. Storage structure restored beside it; the P2H migration applied with no drift: bucket `workspace-files` private at 3 MB, 3 storage policies, every table hash and the 23 / 87 / 81 counts unchanged. Rollback script (`TradeAxis-backups/rollback-p2h.sql`, valid only while no file exists) rehearsed: schema and data identical to before, then the migration re-applied. No Storage objects existed, so no file backup was needed |
| 2026-12-24, P2H-R revised migration (rehearsal; applied later the same day after the fresh backup below) | Same pre-P2H dumps (`e23956eb…7ff5`, `3d1e9fb5…f59d`; no new official read was needed) | Passed on local copy `p2hr_restore`: before, 5 migrations, 23 tables with RLS, 87 policies, 81 grants, 0 browser grants; 1 workspace, 1 account, 4 trades, 4 journal entries, 1 exchange rate, 16 audit lines, 0 files. The revised migration (`d70ead9e…5d92`) applied with no drift (`prisma migrate diff`: empty); content hash and count of every one of the 23 tables unchanged (new columns excluded from the hash); bucket private at 3 MB, 3 storage policies, 0 public buckets, 0 objects. Rollback script `TradeAxis-backups/rollback-p2h-r.sql` (supersedes `rollback-p2h.sql`; valid only while no file exists) rehearsed: data hashes and the `app` schema dump identical to before (the empty bucket stays by design, policies gone), then the migration re-applied to the same state |
| 2026-12-24, before applying P2H-R to the official project (P2H-R.1, owner-approved) | `tradeaxis-app-2026-12-24-pre-p2h-r-apply.dump` (sha256 `7b1c6891…8c58`), `tradeaxis-auth-2026-12-24-pre-p2h-r-apply.dump` (`c649cfee…1287`), `tradeaxis-storage-schema-2026-12-24-pre-p2h-r-apply.dump` (`f9081c6c…9f44`, structure), `tradeaxis-storage-data-2026-12-24-pre-p2h-r-apply.dump` (`b19695af…f0d7`, buckets and objects metadata: none existed). Files readable only by the owner's Windows account. No Storage objects existed, so no file copy was needed | Passed on local copy `p2hr_apply_restore`: app (all 23 tables) and auth (users, identities, restored beside their real table structure) counts and content hashes identical to the official project (1 workspace, 1 account, 1 firm, 1 connection, 4 trades, 4 journal entries, 1 strategy with 1 account link, 1 exchange rate, 16 audit lines, 0 files; 1 user, 1 identity); 5 migrations, 23 tables with RLS, 87 policies, 81 grants, 0 browser grants. Migration `d70ead9e…5d92` rehearsed: no drift (`prisma migrate diff --from-config-datasource`: empty), every table hash unchanged, bucket private 3 MB, 3 storage policies, 0 public buckets; rollback `rollback-p2h-r.sql` gave identical data and `app` schema, re-apply identical. Then applied to the official project with every hash, the auth hashes and 23 / 87 / 81 unchanged |
| 2026-12-26, before applying P2K.5 to the official project (owner-approved) | `tradeaxis-{app,auth,auth-schema,app-storage,storage-schema,storage-data}-2026-12-26-pre-p2k5-apply.dump`, one snapshot (app sha256 `44ed8a1f…6c2d`, auth `c9a84064…4cfd`, auth-schema `9ab5f35f…0ba7`, new in the set, app-storage `8d6253a8…61a5`, storage-schema `483e4293…8e78`, storage-data `c955fac2…ea79`). 0 Storage objects existed | All six files restored together on a local copy: 32 `app` tables, sign-in users and identities, and the Storage bucket equal the official ones row by row. Migration `d217b418…90a0` rehearsed there and on the 2026-12-25 pre-P2J-R1 backup (53 trades, 107 deals): no drift, every row unchanged, recovery script restores the exact schema, second apply identical. Then applied (10:13 UTC): 35 / 113 / 72 / 222 / 0, all 32 tables identical row by row, schema fingerprint equal to the rehearsed copy; profile, consents, onboarding, session end and isolation checked as the app role with synthetic users in a rolled-back transaction |
| 2026-12-26, before the P2K.5 migration (rehearsal; applied later the same day after the fresh backup above) | `tradeaxis-{app,auth,app-storage,storage-schema,storage-data}-2026-12-26-pre-p2k5.dump`, one snapshot (app sha256 `bdcf8630…3fdb`, auth `af0474a8…3dea`, app-storage `ffd0a0b8…21c7`, storage-schema `5d0fc05d…629a`, storage-data `56e58912…faf5`). 0 Storage objects existed | `app` and `app_storage` restored on a local copy: all 32 tables equal the official ones row by row; the auth and Storage files were not restored. Migration `d217b418…90a0` rehearsed there and on the 2026-12-25 pre-P2J-R1 backup (53 trades, 107 deals): no drift, 35 / 113 / 72 / 222 / 0, every existing row unchanged, recovery script restores the exact schema, second apply identical |
| 2026-12-26, before applying P2K.4 to the official project (owner-approved) | `tradeaxis-{app,auth,app-storage,storage-schema,storage-data}-2026-12-26-pre-p2k4-apply.dump`, one snapshot (app sha256 `ba17c579…2929`, auth `e3b2b0f4…317f`, app-storage `0747cb5b…1f6d`, storage-schema `ac933355…d006`, storage-data `dd830d61…462f`). 0 Storage objects existed | `app` and `app_storage` restored on a local copy: all 29 tables equal the official ones row by row; the auth and Storage files were not restored. Migration `05a20570…f0fa` rehearsed there and on the 2026-12-25 pre-P2J-R1 backup (53 trades, 107 deals): every row unchanged, recovery script restores the exact schema, second apply identical. Then applied: 32 / 110 / 70 / 215 / 0, all 29 tables identical row by row, schema fingerprint equal to the rehearsed copy; rights, isolation, limits and places checked as the app role in rolled-back transactions |
| 2026-12-26, before the P2K.4 migration (rehearsal; applied later the same day after the fresh backup above) | `tradeaxis-{app,auth,app-storage,storage-schema,storage-data}-2026-12-26-pre-p2k4.dump`, one snapshot (app sha256 `4cc7738d…2b46`, auth `b243e275…3e94`, app-storage `fcd27441…cfe3`, storage-schema `8bc2eb85…7445`, storage-data `5f7114df…4def`). 0 Storage objects existed | `app` and `app_storage` restored on a local copy: all 29 tables equal the official ones row by row (0 accounts and trades: the owner deleted the test accounts in the app on 2026-12-25). Migration `05a20570…f0fa` rehearsed: no drift, 32 / 110 / 70 / 215 / 0, every row unchanged, no line of the earlier schema changed; recovery script restores the exact schema; second apply identical. Repeated on the 2026-12-25 pre-P2J-R1 backup (53 trades, 107 deals): same result, and identical figures from the old and new app |
| 2026-12-26, before applying P2K.3 to the official project (owner-approved) | `tradeaxis-{app,auth,app-storage,storage-schema,storage-data}-2026-12-26-pre-p2k3-apply.dump`, one snapshot (app sha256 `ad0da32b…369a`, auth `504ab958…3e98`, app-storage `2daada77…3b54`, storage-schema `d4493559…33a1`, storage-data `2cdfba4f…e009`). 0 Storage objects existed | `app` and `app_storage` restored on a local copy: all 29 tables equal the official ones row by row; the auth and Storage files were read back, not restored. Migration `a96a89c4…26ad` rehearsed: no drift, 29 / 109 / 69 / 215 / 0, rows unchanged, recovery script restores the exact schema. On the 2026-12-25 pre-P2J-R1 backup (53 trades, 107 deals) old and new app gave identical figures before and after. Then applied (05:46 UTC): all 29 tables identical row by row; policies, grants, functions, triggers and indexes equal the rehearsed copy; rights and isolation checked as the app role in a rolled-back transaction |
| 2026-12-26, before the P2K.3 migration (rehearsal; applied later the same day after the fresh backup above) | `tradeaxis-{app,auth,app-storage,storage-schema,storage-data}-2026-12-26-pre-p2k3.dump`, one snapshot (app sha256 `424c0832…8fbc`) | Passed on a local copy: counts and content hashes of all 29 tables equal the official ones, unchanged by the migration; no drift; recovery script restores the exact schema. Repeated on the 2026-12-25 pre-P2J-R1 backup, which holds more records, with identical figures from the old and new app. Local copies deleted |
| 2026-12-25, before applying P2J-R1 to the official project (owner-approved) | `tradeaxis-app-2026-12-25-pre-p2j-r1-apply.dump` (sha256 `cb781253…e51b`), `tradeaxis-auth-…` (`d4bad143…41ed`), `tradeaxis-storage-schema-…` (`90af2e4d…9053`), `tradeaxis-storage-data-…` (`ad656011…66eb`), `tradeaxis-app-storage-…` (`2dce49bf…19cf`, new in the set). The first four come from one exported database snapshot, together with the content hash of every row. Readable only by the owner's Windows account. 0 Storage objects existed, so no file copy was needed | Passed on local copy `p2jr1_apply2_restore` (dropped afterwards): all 31 compared tables (`app`, auth users and identities, Storage buckets and objects) identical to the official snapshot row by row (1 account, 53 trades, 107 deals, 4 journal entries, 757 snapshots, 54 events, 8 open positions, 22 audit lines, 0 ledger entries, 0 files); Storage policies restored identically. Migration `98e1efbd…32c5` rehearsed: no drift, 29 / 109 / 98 / 0, every row unchanged; rollback gave identical data and schema; re-apply identical. Then applied to the official project (06:55 UTC): 29 tables identical row by row; the other 2 (`account_connections`, `connector_devices`, 1 row each) changed only in the live connector's heartbeat columns |
| 2026-12-25, P2J-R1 final corrections, revised migration (rehearsal; applied later the same day after the fresh backup above) | Same pre-P2J-R1 dumps (`274e0b93…4cff`, `6b0c4fc1…7f87`, `c9c64153…3cc0`, `4dced657…b285`; checksums re-verified; no new official read) | Passed on local copy `p2jr1_final_restore` (dropped afterwards): before, 7 migrations, 27 tables with RLS, 101 policies, 92 grants, 0 browser grants. Revised migration `98e1efbd…32c5` applied with no drift (`migrate diff --from-config-datasource`: empty): 29 / 109 / 98, 0 browser grants; every existing table's content hash unchanged (new columns, including `live_*`, excluded); all capture switches off, live figures empty and no device paused on existing rows; new checks present. Updated `rollback-p2j-r1.sql` (also drops `live_*` and the live check) gave an `app` schema dump and data identical to the restore; re-apply identical to the first apply. The migration contains no Storage statement |
| 2026-12-25, before the P2J-R1 migration (rehearsal of the first revision `6233f88e…7556`, superseded) | `tradeaxis-app-2026-12-25-pre-p2j-r1.dump` (sha256 `274e0b93…4cff`), `tradeaxis-auth-2026-12-25-pre-p2j-r1.dump` (`6b0c4fc1…7f87`), `tradeaxis-storage-schema-2026-12-25-pre-p2j-r1.dump` (`c9c64153…3cc0`), `tradeaxis-storage-data-2026-12-25-pre-p2j-r1.dump` (`4dced657…b285`); files readable only by the owner's Windows account | Passed on local copy `p2jr1_apply_restore` (dropped afterwards): 7 migrations, 27 tables with RLS, 101 policies, 92 grants, 0 browser grants; 1 account, 53 trades, 101 deals, 4 journal entries, 272 snapshots, 45 events, 22 audit lines, 0 files, 0 Storage objects; 1 user, 1 identity (counts equal to the official project, read-only check). Migration `6233f88e…7556` applied with no drift (`migrate diff --from-config-datasource`: empty): 29 / 109 / 98, 0 browser grants; every existing table's content hash unchanged (new columns excluded); all capture switches off, no device paused. Rollback `rollback-p2j-r1.sql` gave an `app` schema dump and data identical to the restore; re-apply identical to the first apply. Official Storage (private 3 MB bucket, 3 `tradeaxis_files_*` policies) untouched by the migration |
| 2026-12-24, before the P2J migration (rehearsal; not applied, awaits owner approval) | `tradeaxis-app-2026-12-24-pre-p2j.dump`, `tradeaxis-auth-2026-12-24-pre-p2j.dump`; folder readable only by the owner's Windows account | Passed on local copy `p2j_restore`: 1 account, 40 trades, 57 deals, 4 journal entries, 0 ledger entries, 19 audit lines, 1 connection; 6 migrations, 23 tables with RLS, 87 policies, 81 grants. Migration `1c6c6d40…2dad` applied with no drift (`prisma migrate diff`: empty): 27 / 101 / 92 (303 column UPDATE grants); content fingerprints of trades, deals and journal unchanged (new columns excluded); existing deals `source = 'import'`. Rollback `rollback-p2j.sql` gave an `app` schema and data identical to the restore. Disposable databases dropped afterwards |
| 2026-12-24, before applying P2G-R to the official project | `tradeaxis-app-2026-12-24-pre-p2g-r-apply.dump`, `tradeaxis-auth-2026-12-24-pre-p2g-r-apply.dump` | Passed on local copy `p2gr_apply_restore`: row counts, content hashes of all 22 tables, 4 migrations, 22 tables with RLS, 84 policies and 79 grants identical to the official project. Migration rehearsed with no drift; the official apply then gave the same result (23 / 87 / 81, hashes unchanged) |
| 2026-12-23, before the P2F-R migration | `tradeaxis-app-2026-12-23-pre-p2f-r.dump`, `tradeaxis-auth-2026-12-23-pre-p2f-r.dump` | Passed on local copy `p2fr_restore`: 4 historical manual trades, 4 journal entries, 0 ledger entries, 22 tables with RLS, 3 migrations. The P2F-R migration then applied to the restored copy with no drift; after the official apply, content hashes of trades, journal, strategies, accounts and audit lines matched |

## Synthetic and real records

- A synthetic workspace has `is_test = true` and its own user. The app sets the marker only when it creates the workspace and can never change it.
- Composite foreign keys and row level security stop any link or query between it and a personal workspace.
- Cleanup on the official project removes records of one named test workspace, after listing them. No cleanup selects by date, name or age.
- Demo fixtures are never inserted. No CI job knows an address or password of the official project.

## Automatic screenshots (P2J-R1)

- Held captures: `app.trade_captures` rows with `content` not null (bounded 30 MB / 200 per workspace, expire after 30 days). Published
  rows drop the bytes. Stuck `publishing` rows return to `received` after 10 minutes.
- Expiry: overdue held captures are expired (bytes dropped) on every accepted connector message, state report, authorization and
  publication pass.
- Connector queue: `%LOCALAPPDATA%\TradeAxis\captures` (50 images + 2,000 records per account, 7 days, cleaned at start and after upload); EA files in each terminal's
  `MQL5\Files\TradeAxis\captures` are removed after intake.
- Audit: `capture.received`, `published`, `rejected`, `unavailable`, `withdrawn`, `consent_given` (with `brokerPermissionConfirmed`), `settings_changed`, `consent_revoked`,
  `connector.paused`, `connector.resumed`.

## Desktop connector (P2J-R)

- Build: `powershell -ExecutionPolicy Bypass -File connector-desktop\build\build.ps1` (tests, PyInstaller, Inno Setup) → copies
  `TradeAxisConnectorSetup.exe` and `.sha256` to `public/connector/` (git-ignored; rebuild after each connector change). Never commit it.
- Data on the user's PC: `%LOCALAPPDATA%\TradeAxis Connector` (settings, DPAPI-protected tokens, cursors, `logs\`, secrets redacted).
  Override for tests: `TRADEAXIS_CONNECTOR_HOME`.
- Revoke a lost PC: Accounts → Disconnect/Revoke for each account it reported. Server audit: `connector.desktop_approved`,
  `connector.desktop_claimed`, `connector.desktop_refused`, `connector.revoked_by_device`, `connector.expired`.
- Details and troubleshooting: `desktop-connector.md`.
