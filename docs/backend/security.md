# Authentication, authorization and private files

The restricted role, grants, policies and isolation tests exist since P2B.3, authentication since P2C. Private file storage exists since P2H (see the last section).

## Authentication

**Public deployment policy (permanent owner decision, 2026-12-24).** TradeAxis launches as a public multi-user application on Vercel.
There will be no private beta, invitation-only registration or email allowlist, and each user is never approved manually. The table below
describes the current personal setup, which stays in place during development. P2K adds public registration, email verification, password
recovery for every user, configurable email limits and resend cooldown, automatic individual workspaces, anti-spam and registration abuse
protection, and multi-user isolation tests across every module. P2L rotates the exposed credentials before public access and opens
registration. Plan: `deployment.md`.


| Flow | How it works |
| --- | --- |
| Register | Closed in Supabase itself. `npm run owner:create` creates the one account, without a password. The first recovery link confirms its address and sets the password. Profile and workspace are created on the first verified visit, in one transaction that can safely repeat (`src/server/dal/workspace.ts`) |
| Sign in, sign out | Server Actions through `@supabase/ssr`, with httpOnly cookies. By password, or by an emailed code or link. Sign-out then loads the login page anew, which clears memory. An emailed code replaces the password; it is not a second factor |
| Password recovery | Emailed link → `/auth/recovery` → new password → every session ended → sign in. Works once, for an hour. Needs a recent emailed link or code (`amr` claim), so an open session alone cannot change the password. The answer never reveals whether an email exists |
| Session | `src/proxy.ts` refreshes it and calls `getClaims()`. A new client per request, never a shared one |
| Protected routes | `src/proxy.ts` checks every request, prefetches included; the `(workspace)` layout and every data function call `requireUser()`. Only the owner's id, issuer and role are accepted. Redirects after sign-in are fixed |
| User deletion and email change | Require a recent sign-in |

`getClaims()` verifies the token. `getSession()` on the server does not, so it is never used for a decision. Permanent deletion checks the user
again with `getUser()`, because a token stays valid for a short time after a user is disabled.

A session ended elsewhere can still open pages until its access token expires, at most one hour, because `getClaims()` checks it without
asking Supabase. The session cookies are httpOnly, so the browser client (`src/lib/supabase/browser.ts`) has no session.

### Email

- Settings are in `supabase/config.toml`; review the printed differences before a push.
- Limit: 10 messages an hour for the project, and one a minute per address.
- Gmail SMTP is on since 2026-12-23, so the branded templates in `supabase/templates/` are live (pushed with `config.toml`); CI tests them.
  The free plan accepts custom templates only with custom SMTP.
- Supabase's own link works only in the browser profile that asked. The branded recovery link carries the one-time token instead
  (`token_hash`) and works in any browser on this computer, because the owner's mail opened elsewhere twice. Anyone who reads that email
  and reaches this server could therefore use the link; until the app has a public address, that means this computer or its network.
  Before a public address, put a button between the link and its use: mail scanners open links.

- The page never shows that Supabase refused a message, because it refuses only for a known address. The server log does:
  `auth: recovery message not sent (over_email_send_rate_limit)`. A refused link is logged there too, without its code.
- Supabase checks a link against the account's latest request, even a refused one. A later request from another browser therefore breaks a link.
- Links return to `localhost`, so a personal build redirects 127.0.0.1 there.

### Gmail SMTP

Approved by the owner on 2026-12-21; free. The owner enters the app password in the dashboard and nowhere else.

1. Google account: turn on 2-Step Verification, then create an app password at https://myaccount.google.com/apppasswords. It is shown once.
   The page is missing for accounts with only security keys, Advanced Protection, or an organization that blocks it.
2. https://supabase.com/dashboard/project/srrkstlurqsajqsikcwm/auth/smtp: turn on custom SMTP. Host `smtp.gmail.com`, port `587`
   (STARTTLS), username and sender address = the full Gmail address, sender name `TradeAxis`, password = the app password without spaces.
3. Authentication > Rate Limits: 10 emails an hour. Supabase sets 30 when SMTP is turned on. Keep 60 seconds between messages to one address.
4. `supabase config push --project-ref srrkstlurqsajqsikcwm`. The CLI may apply without waiting for an answer, so review `git diff` first.
5. Changing the Google password revokes the app password. Email then stops until a new one is entered.

Sources: [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [rate limits](https://supabase.com/docs/guides/auth/rate-limits),
[Google app passwords](https://support.google.com/accounts/answer/185833).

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
| `exchange_rates` (P2G-R) | access | access | `superseded_at` only (column grant), once (guard trigger) | none (no grant) |
| `audit_events` | access | access, actor = current user | none | through the deletion function only |

Exchange-rate rules (P2G-R): rates, corrections and the reporting currency change only through signed-in server actions in personal mode
(`src/server/actions/currency.ts`); the workspace comes from the verified user, never from the form. A rate correction, a repriced record and a
reporting-currency change each write an audit line (`exchange_rate.corrected`, `ledger_entry.repriced`, `workspace.reporting_currency_changed`).
The guard function `app.exchange_rate_guard` has no execute grant; the trigger runs it. No external rate service is called.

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

### Inspecting settings without showing them (P2G-R-S)

- `npm run env:check` is the only way to look at `.env.local`: names, public values, and database user, host, port and database. Never a
  password, key or complete connection string. Never `grep`, `cat`, `cut` or `Select-String` the file itself.
- Redaction is an allowlist (`scripts/redact.mjs`): a value is shown only when its name is in `PUBLIC_NAMES`. The 2026-12-23 filter was a
  blocklist (names ending in `KEY`, `SECRET` or `TOKEN`) and let the database URLs through.
- A raw setting is never passed to `new URL()`: Node's `ERR_INVALID_URL` carries the input, so a malformed `DIRECT_URL` would print its
  password in a crash. `src/server/env.ts`, `prisma/guard.ts` and `scripts/redact.mjs` (`parseSecretUrl`) check with `URL.canParse` first.
- The setup scripts (`db:app-role`, `owner:create`) print errors only through `exitWithRedactedError`, never the raw error object.
- `tests/unit/redaction.test.ts` covers all of this, including the exact shape of the 2026-12-23 filter.

### Incident record: partial credential exposure, 2026-12-23

| | |
| --- | --- |
| What happened | While Claude Code was verifying the P2G-R migration target on this computer, it ran an ad-hoc shell filter over `.env.local`. The filter selected lines containing the project ref and masked only names ending in `KEY`, `SECRET` or `TOKEN`, then cut each line to 80 characters. The database URL lines contain the project ref in their user name, so they were selected, not masked, and the visible 80 characters included part of a database password |
| Credentials affected | Part of two passwords: the `postgres` migration role (`DIRECT_URL`) and the restricted `tradeaxis_app` role (`DATABASE_URL`). No API key, service role key or SMTP credential was in that output. Identified 2026-12-24 by fragment search of the local session transcripts; values not displayed |
| Where it appeared | Only in that one tool output inside the local Claude Code session (its transcript on this computer, and the model provider that processed the session). Reported to the owner the same day |
| Where it did not appear | Verified 2026-12-24 by searching for every 10-character fragment of each secret value: all 1,429 Git objects of the repository (every branch, unreachable objects included), the GitHub repository's 27 pull request and issue texts, comments, review comments and releases, published artifacts (none), the local `artifacts/` and `test-results/` folders. No match. The pattern matches found are placeholders and local test values only (`.env.example`, unit tests). The repository is private. CI holds no secret |
| Owner decision, 2026-12-24 | **Rotation declined.** Keep the existing database credentials, API keys and SMTP credentials and the existing secure environment configuration. Fix the filtering and redaction issue (done in P2G-R-S), verify no exposure in Git or public artifacts (done), document the exposure and the decision (this section). No database record, policy or grant changed; no migration, no deployment |
| Credential rotation | **Not done.** Do not mark it complete |
| Earlier disclosure, 2026-12-21 | Not part of this incident, recorded for an accurate risk picture: during P2B.3 setup the complete `DIRECT_URL` password, the anon key and the service role key were given in the Claude Code chat so they could be written to `.env.local`. They therefore also exist in full in that session's local transcript and were processed by the model provider. The owner declined rotation then as well (implementation plan, P2B.3) |
| Residual risk | Accepted by the owner. Credentials that are still valid exist outside `.env.local`: the `postgres` password and the service role key in full (2026-12-21), part of the `tradeaxis_app` password (2026-12-23), in local transcripts and at the provider. The `postgres` password and the service role key both bypass RLS, so they are the larger risk. Part of a password lowers the remaining guessing effort but is not enough to sign in on its own. Mitigations still in place: the database requires TLS and a pooler user name bound to the project; `tradeaxis_app` has no BYPASSRLS and only the needed table rights; RLS on all 23 tables. The risk ends only on rotation: `npm run db:app-role` for `tradeaxis_app` (then restart the app); the `postgres` password and the secret/service role key in the Supabase dashboard, then update `.env.local`. Local transcripts holding the values can also be deleted by the owner. **Rotation is required in P2L before public access** (owner's public deployment policy, 2026-12-24). Revisit before the app gets a public address, before anyone else gets access to this computer or its transcripts, and at the security review row P2K |

## Private file storage

Built in P2H (migration `20261224100000_private_file_storage`, awaiting owner approval for the official project). One **private** bucket,
`workspace-files`; no public bucket, no public URL, no base64 in database rows, no uploaded file in Git. Object key:
`{workspace_id}/{purpose}/{file_id}`, generated by the server; the user's file name is only metadata (1-255 characters, no slash, backslash
or control character).

| Purpose | Types | Limit |
| --- | --- | --- |
| Journal screenshots (uploaded now, captured from P2J) | PNG, JPEG, WebP, GIF | 3 MB, 8 per trade, categories Entry, Exit, Trade chart, Analysis, Annotated chart, Other |
| Strategy images | Same | 2 MB, 4 per strategy |
| Certificates, receipts and invoices | Same + PDF | 3 MB |
| Profile photo | Same images | 2 MB |

These are the limits approved since P1. The bucket itself allows 3 MB and these five types at most; the database checks the per-purpose size
again (`files_size_check`). Raising a limit (the P2H brief proposed 5 MB) is an owner decision and changes the bucket and the check together.

**Validation by content** (`src/lib/attachments.ts`): the declared type must match the file's leading bytes and its extension; images must
decode their size header (at most 16,384 px per side and 40 megapixels, so a small file cannot expand into a huge bitmap); a PDF must start
with `%PDF-` and end with `%%EOF`. Empty, oversized, executable, HTML, SVG, script and mismatched files are refused. There is **no malware
scanning**; files are stored and served back as the same bytes, never executed, converted or rendered by the server.

1. **Reserve:** the server resolves the workspace from the session (never from the browser), checks the parent record (trade not voided,
   strategy not archived, financial record or certificate exists), the room left (8 or 4 slots, locked rows) and the type and size, adds a
   `pending` row and returns a signed upload URL (Storage gives it 2 hours, no overwrite). A retry with the same client key returns the same
   reservation, so a repeated click never makes a second file.
2. **Upload:** the browser sends the bytes straight to Storage, so the host's request body limit never applies. Nothing says "Saved" yet.
3. **Complete:** the server reads the object back, validates it, stores its SHA-256 and marks it `ready` and linked in one transaction. A file
   that fails validation, or whose record disappeared meanwhile, is removed from Storage and its row deleted; a database fault leaves the
   reservation `pending` for a retry. Only then does the page say "Saved".
4. **Read:** the server checks the file belongs to the signed-in workspace and returns a signed URL valid for **5 minutes** (300 s), batched
   per page. URLs are never stored, logged, put in reports or kept in browser storage; pages request new ones before they expire. Downloads
   use the original file name.

**Storage policies.** `storage.objects` has three policies for `authenticated` (select, insert, delete; no update policy) that call
`app_storage.object_access(bucket, name, operation)`. That SECURITY DEFINER function lives in its own schema, which the Data API does not
expose; `authenticated` gets USAGE on it and nothing in `app` (verified: `has_schema_privilege('authenticated','app','USAGE')` is false). It
allows an insert only into a key the user's own workspace reserved within 3 hours, a read of an existing row of that workspace, and a delete
of a `pending` or `deleting` row. Signing, reading and removing use the **user's own session** on the server, so these policies always
apply; the application never uses the service role key at runtime (CI checks that `src/` does not mention it). `tradeaxis_app` is unchanged.

- **Replacement** (certificate file, receipt, profile photo) stores the new file under a new key first; the old one is retired only after the
  new one is `ready`. A failed replacement keeps the original.
- **Removal and parent deletion** mark files `deleting` in the record's transaction (permanent account delete with its exact-text
  confirmation, financial record delete). Objects are removed through the Storage API after commit and verified; a failure stays `deleting`
  and is retried by the next cleanup. Archive keeps files. Objects are never deleted from `storage.objects` by SQL (Supabase refuses it).
- **Cleanup** (`reconcileFiles`, once per signed-in browser session, plus a purge after every deletion and a stale check on every new
  reservation): reservations older than 3 hours are marked `deleting`; `deleting` rows are removed in batches of 25 and retried on failure. Objects without a row are reported by `scripts/storage-backup.mjs verify`, never deleted automatically.
- **Backups:** database backups do not contain Storage objects. `scripts/storage-backup.mjs` copies them with a checksum manifest
  (operations.md, "Private files").

Sources: [server-side clients](https://supabase.com/docs/guides/auth/server-side/creating-a-client),
[API keys](https://supabase.com/docs/guides/getting-started/api-keys),
[row level security](https://supabase.com/docs/guides/database/postgres/row-level-security),
[storage permissions](https://supabase.com/docs/guides/storage/security/permissions),
[Prisma and RLS discussion](https://github.com/orgs/supabase/discussions/4051).
