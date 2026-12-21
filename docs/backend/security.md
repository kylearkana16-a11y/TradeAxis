# Authentication, authorization and private files

The restricted role, grants, policies and isolation tests exist since P2B.3. Authentication (P2C) and file storage (P2E) are still plans.

## Authentication

| Flow | Plan |
| --- | --- |
| Register | Supabase Auth, email and password, confirmation required. Profile and workspace are created on first verified sign-in, in one transaction that can safely repeat |
| Sign in, sign out | Server Actions through `@supabase/ssr`, cookie session. Sign-out replaces the demo flag in real mode |
| Password recovery | Emailed link → callback route → new password; other sessions are ended. The answer never reveals whether an email exists |
| Session | `src/proxy.ts` refreshes it and calls `getClaims()`. A new client per request, never a shared one |
| Protected routes | The `(workspace)` layout and every data function call `requireUser()`. Redirects accept only local paths |
| User deletion and email change | Require a recent sign-in |

`getClaims()` verifies the token. `getSession()` on the server does not, so it is never used for a decision. Permanent deletion checks the user
again with `getUser()`, because a token stays valid for a short time after a user is disabled.

## Two authorization layers

1. **Server.** Each data function takes the user from the verified session, never from input, and includes the workspace in every query. A
   record of another user answers "not found".
2. **Database.** RLS applies the same rule if a query forgets it.

**Prisma bypasses RLS by default** on Supabase: the `postgres` role owns the tables and has BYPASSRLS. So there are two connections:

| Role | Use | Rights |
| --- | --- | --- |
| Migration role | CLI and CI only, direct connection | Owns the schema |
| `tradeaxis_app` | The running app, pooled connection | Not owner, NOBYPASSRLS, only the needed table rights |

Each request runs in a Prisma transaction that first calls `set_config('request.jwt.claims', <verified claims>, true)`. The third argument limits
it to the transaction. A session-level setting could leak to another user through the pooler and is forbidden. Data functions receive only this
transaction client; the bare client is not exported. Without claims every policy denies.

The Supabase secret key also bypasses RLS. It is limited to file cleanup jobs, in one `server-only` module.

## RLS policies

Every table in `app` has RLS enabled, no rights for `anon`, and no Data API exposure. Policies use two functions in our own migrations:

```sql
-- Reads the verified claims. Does not depend on Supabase's auth schema, so it also works in a shadow database.
app.current_user_id() returns uuid
-- SECURITY DEFINER, empty search_path. True when the current user owns the workspace.
app.can_access_workspace(workspace_id uuid) returns boolean
```

| Tables | Select | Insert | Update | Delete |
| --- | --- | --- | --- | --- |
| `user_profiles` | own id | own id | own id | none |
| `workspaces` | owner | owner | owner, same owner after | none |
| All other workspace tables | access | access | access before and after | access |
| `trade_deals`, `import_rows` | access | access | link columns only | access (account deletion) |
| `audit_events` | access | access, actor = current user | none | through the deletion function only |

"Access" is `(select app.can_access_workspace(workspace_id))`. Composite foreign keys also stop a row from pointing at another workspace's parent.

## Isolation tests

Users A and B, each with a full workspace, for **every** table and server function:

- A cannot read, insert into, update, delete or link to B's records, by server function or by SQL as `tradeaxis_app`.
- No claims returns no rows. A pooled connection used by A and then by B shows no trace of A.
- A catalog test fails when a table in `app` has no RLS, no policy or an unexpected grant, so a new table cannot be forgotten.
- A cannot list, read, sign or overwrite B's files.
- The browser bundle contains no secret key, database address or `server-only` module.

## Secrets

Only the Supabase URL and publishable key may use `NEXT_PUBLIC_`. The secret key and database URLs live in the host's settings and an ignored
`.env.local`. `.env.example` holds names only. Database passwords are set outside migrations. Logs exclude claims, tokens, logins and amounts.

## Private file storage

One private bucket, `workspace-files`. Object key: `{workspace_id}/{purpose}/{file_id}`; the user's file name is only metadata.

| Purpose | Types | Limit |
| --- | --- | --- |
| Journal screenshots | PNG, JPEG, WebP, GIF | 3 MB, 8 per trade |
| Strategy images | Same | 2 MB, 4 per strategy |
| Certificates, receipts | Same + PDF | 3 MB |
| Profile photo | Same images | 2 MB |

These are the current frontend limits. The bucket allows 3 MB and these types at most; the server enforces the stricter ones. SVG and HTML are
refused.

1. **Request:** the server checks the parent record, type and size, adds a `pending` file row and returns a signed upload URL (valid 2 hours, no
   overwrite).
2. **Upload:** the browser sends the file straight to Storage, which avoids the host's request size limit.
3. **Finish:** the server reads the object, checks its size and leading bytes (`SIGNATURES` in `files.ts`), stores its SHA-256 and links it. A bad
   file is removed.
4. **Read:** the server checks access and returns a signed URL valid for 60 seconds. URLs are never stored, logged or put in reports.

Storage policies on `storage.objects` allow `authenticated` to select, insert and delete only when the bucket matches and
`app.can_access_workspace` accepts the first folder. There is no update policy. Signing uses the user's session, so these policies apply.

- **Archive** keeps files. **Deletion** marks them `deleting` in the record's transaction; the object is removed after commit and retried on failure.
- **Cleanup job:** removes `pending` files older than 24 hours, retries `deleting`, and reports objects without a row. It deletes such an object
  only after 7 days. Objects are removed through the Storage API, never by SQL.
- Database backups do not contain Storage objects. File backup is a production gate.

Sources: [server-side clients](https://supabase.com/docs/guides/auth/server-side/creating-a-client),
[API keys](https://supabase.com/docs/guides/getting-started/api-keys),
[row level security](https://supabase.com/docs/guides/database/postgres/row-level-security),
[storage permissions](https://supabase.com/docs/guides/storage/security/permissions),
[Prisma and RLS discussion](https://github.com/orgs/supabase/discussions/4051).
