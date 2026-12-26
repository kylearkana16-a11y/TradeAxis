# Authentication, authorization and private files

The restricted role, grants, policies and isolation tests exist since P2B.3, authentication since P2C. Private file storage exists since P2H, hardened in P2H-R (see the last section).

## Authentication

**Public deployment policy (permanent owner decision, 2026-12-24).** TradeAxis launches as a public multi-user application on Vercel.
There will be no private beta, invitation-only registration or email allowlist, and each user is never approved manually. The table below
describes the current personal setup, which stays in place during development. P2K.5 built public registration and everything around it
("Public accounts" at the end); it stays closed until P2L. P2L rotates the exposed credentials before public access and opens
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

`getClaims()` checks a token without asking Supabase. Since P2K.5 every database transaction also asks whether the session was ended, so a
session ended in TradeAxis stops at its next request instead of within an hour. The session cookies are httpOnly, so the browser client (`src/lib/supabase/browser.ts`) has no session.

### Email

- Settings are in `supabase/config.toml`; review the printed differences before a push.
- Limit: 10 messages an hour for the project, and one a minute per address.
- Gmail SMTP is on since 2026-12-23, so the branded templates in `supabase/templates/` are live (pushed with `config.toml`); CI tests them.
  The free plan accepts custom templates only with custom SMTP.
- Supabase's own link works only in the browser profile that asked. The branded recovery link carries the one-time token instead
  (`token_hash`) and works in any browser on this computer, because the owner's mail opened elsewhere twice. Anyone who reads that email
  and reaches this server could therefore use the link; until the app has a public address, that means this computer or its network.
  Since P2K.5 a button sits between the link and its use (`/auth/confirm`), so a mail scanner that opens it uses nothing up.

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

Every table in `app` has RLS enabled, no rights for `anon`, and no Data API exposure. Policies use one function in our own migrations:

```sql
-- Reads the verified claims. Does not depend on Supabase's auth schema, so it also works in a shadow database.
app.current_user_id() returns uuid
```

"Access" below is one expression, looked up once per statement (P2K.3; before it, a function ran for every row):

```sql
workspace_id = ANY (ARRAY(SELECT w.id FROM app.workspaces w WHERE w.owner_id = (SELECT app.current_user_id())))
```

| Tables | Select | Insert | Update | Delete |
| --- | --- | --- | --- | --- |
| `user_profiles` | own id | own id | own id | none |
| `workspaces` | owner | owner | owner, same owner after | none |
| All other workspace tables | access | access | access before and after; listed columns only | access, and only where granted |
| `trade_deals`, `import_rows` | access | access | link columns only | none; goes with its account |
| `exchange_rates` (P2G-R) | access | access | `superseded_at` only (column grant), once (guard trigger) | none (no grant) |
| `audit_events` | access | access, actor = current user; `system` only for the connector's own actions | none | none |

Exchange-rate rules (P2G-R): rates, corrections and the reporting currency change only through signed-in server actions in personal mode
(`src/server/actions/currency.ts`); the workspace comes from the verified user, never from the form. A rate correction, a repriced record and a
reporting-currency change each write an audit line (`exchange_rate.corrected`, `ledger_entry.repriced`, `workspace.reporting_currency_changed`).
The guard function `app.exchange_rate_guard` has no execute grant; the trigger runs it. No external rate service is called.

Composite foreign keys also stop a row from pointing at another workspace's parent.

## Database permissions (P2K.3)

Rules for new migrations:

- **UPDATE is granted per column**, only for values the app edits. Never an id, workspace, parent, source, broker key or `created_at`.
- **DELETE is granted only where the app deletes rows itself** (11 tables). Everything else goes with its parent: a foreign key's cascade needs no
  grant.
- **Broker values:** the trigger `trades_source_guard` refuses any change to what an import or synchronization reported. An empty stop, target or
  original risk is filled once. Corrections stay beside the source value (`corrected_net`), and a historical manual trade can still be corrected.
- **Functions** have `search_path = pg_catalog, pg_temp`, name every table with its schema, and are not executable by `PUBLIC`.
- The exact list is `tests/db/grants.ts`. `tests/db/permissions.test.ts` and `isolation.test.ts` compare it with the database, so a new table, column
  or function that is not reviewed fails CI.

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

## MT5 CSV import (P2I)

- Server actions take the user from `requireUser()`; the workspace is found on the server; the account id only selects inside it and a
  foreign or unknown id is answered "does not exist in your workspace"; archived accounts are refused. RLS repeats the check.
- The browser sends the file text; the server parses it again and recomputes every value. Nothing the browser computed is saved. A
  confirmation must match the SHA-256 digest of the reviewed result.
- Limits: 1 MB text, 5,000 rows, 500 columns per mapping index, 64-character zone, 200-character file name (path and control characters
  removed), messages cut at 500 characters. Server Action body limit 3 MB.
- Symbols and tickets are allow-listed (letters, digits, `._#-`; tickets digits only), so a cell starting with `=`, `+`, `-` or `@` never
  becomes a record. Report CSV exports keep `src/lib/files.ts` formula neutralization.
- One transaction with the account row locked; unique constraints with ON CONFLICT DO NOTHING make retries and simultaneous confirmations
  safe. The audit line holds counts only, no amounts or tickets. Raw cells stay in `import_rows` (private, RLS), never in logs. Imported files
  are not stored in Storage.

## MT5 connector (P2J)

- **No broker secret.** TradeAxis never asks for or stores a trading, investor or withdrawal password. The connector runs in the owner's
  terminal and contains no trade function (CI checks its source for every MQL5 order and position function, and allows exactly one
  `WebRequest`). No endpoint returns an instruction.
- **Device credential.** Pairing code: 10 characters, about 49 bits, 10 minutes, single use, at most 3 open per workspace, stored as SHA-256.
  Device token: `tax1_` + 32 random bytes, stored as SHA-256 only, sent as `Authorization: Bearer`, revocable at once (Disconnect, Revoke,
  or approving another device for the same account). The CI credential scan also looks for `tax1_` tokens.
- **No service role.** The connector has no user session. The server hashes the presented secret and calls `app.connector_device` /
  `app.connector_pairing` (`SECURITY DEFINER`, ids only, exact 64-hex hash, live rows only); every write then runs as `tradeaxis_app` with the
  workspace owner's claims under RLS (`withConnector`), exactly like a signed-in action.
- **Approval.** A paired device is `pending` and can only send heartbeats until the signed-in owner approves it; the account is detected
  again on the server; Real/Demo is never changed.
- **Replay and order.** `seq` must increase; the same `batchId` returns the earlier ack without writing; an older `seq` is 409. Clock skew
  over 24 hours is refused. Device row locked `FOR UPDATE` per message.
- **Identity.** Login, server or currency differing from the device's → 409, nothing written, Sync failed.
- **Limits.** JSON only (415), 1 MB body (413), 1000 deals / 500 positions / 500 orders; exact decimal strings; tickets digits only;
  symbols allow-listed. Rate limits (in memory, per process): pairing 10 per 10 minutes per address; sync 120 per minute per token; 30
  refused requests per 10 minutes per address. The connector accepts only `http://127.0.0.1`, `http://localhost` or `https://`.
- **Logs.** A failed request logs the error name only; tokens, codes and broker values never reach logs or audit lines.
- **Personal mode only.** The routes answer 404 in demo mode. The proxy lets `/api/connector/` through without a session cookie; the route
  authenticates the device itself.
- Tested (`tests/db/connector.test.ts`, `tests/auth/workspace-zzzzzzz-mt5-sync.spec.ts`): missing, malformed, expired, used and revoked
  credentials; replayed and older messages; account switch; foreign workspace via RLS; function privileges and grants.

## Desktop connector (P2J-R)

- The MT5 Python API exposes trading (`order_send`, `order_check`, close helpers, `login`). `connector-desktop/tradeaxis_connector/readonly.py`
  replaces them with refusals and allow-lists the read functions; `tests/test_connector.py` scans the package for any trade or login call.
  It attaches to a running terminal by path only, never launches, logs in or switches an account, and checks login + server + trade mode
  before and after each read.
- Authorization: the connector keeps a 32-byte verifier; the browser gets only its SHA-256 (challenge). The signed-in owner approves each
  account on `/connector/authorize`, which stores a `pairing` row bound to account, login, server, currency and the challenge (hash,
  10 minutes). `/api/connector/v1/desktop/claim` (rate limited 300 per 10 minutes per address) recomputes the hash from the verifier and the
  terminal identity, re-checks trade mode and the account, and activates once; a wrong verifier only ever gets "waiting".
- Tokens: DPAPI (current Windows user) on the PC, SHA-256 on the server, revocable per account (web, connector) and per PC (connector, via
  `/api/connector/v1/revoke`), revoked after 90 days without use. No Supabase key, no broker password, no listening port in the app.
- Sign-in return: `safeReturn` allows only `/connector/authorize?<safe characters>` (tests/unit/desktop-connector.test.ts).
- Residual: unsigned installer (SmartScreen warning, no publisher identity), no authenticated auto-update yet; anyone with the Windows
  session can use the tokens. Tested in `tests/db/desktop-connector.test.ts` (expired, replayed, wrong verifier, mismatch, cross-workspace,
  revoke) and the signed-in spec `tests/auth/workspace-zzzzzzzz-desktop-connector.spec.ts`.

## Native MT5 report import (P2I-R)

- The browser sends the report's own bytes (at most 10 MB, packed with gzip, to `/api/imports`, see "Browser and hosting protection"); the server checks the type from
  the content (zip signature for `.xlsx`, a table for HTML, the Office spreadsheet namespace for `.xml`), reads it again and recomputes every
  value. The extension alone is never trusted.
- Files are read as text only. No HTML is rendered: script, style, iframe, object and comment content is dropped before reading cells,
  markup inside a cell is removed, images and links are never loaded. Formulas are never evaluated (only cached values are read); a workbook
  with `vbaProject.bin` or any `.bin` part is refused; encrypted workbooks are refused.
- XML: a `<!DOCTYPE` or `<!ENTITY` declaration is refused, so no entity is expanded (no XXE, no billion laughs); only character references and
  the five standard entities are decoded.
- Zip: own reader over the central directory (no new dependency) with the platform `DecompressionStream`; at most 1,000 parts; only the
  needed parts are unpacked; each part is limited to 64 MB and to its declared size while unpacking (a part that grows past it is stopped),
  96 MB in total; zip64 refused. At most 60,000 grid rows and 256 columns are read.
- A report is imported only into the account with the same login, server and currency. The account holder's name is not stored.

## Private file storage

Built in P2H and hardened in P2H-R (migration `20261224100000_private_file_storage`, revised, sha256 `d70ead9e…5d92`; owner-approved and **applied to the
official project 2026-12-24** (P2H-R.1). One **private** bucket, `workspace-files`; no public bucket, no public URL, no base64 in
database rows, no uploaded file in Git. Object key: `{workspace_id}/{purpose}/{random uuid}`, generated by the server, never the file id and
never sent to the browser; the user's file name is only metadata (1-255 characters, no slash, backslash or control character).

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

### P2H-R: the upload validation race (defect, root cause, fix)

**Defect (found in review of PR #33 at `569c179`, before any official apply).** P2H gave the browser a signed upload URL, then read the
object back on "complete", validated it and marked it `ready`. Between that read and `ready`, and after it, the stored bytes could change:
the insert policy allowed any `pending` row, a `pending` object could be deleted by its owner and uploaded again, and an upload URL from
earlier stayed usable. The bytes that were validated were therefore not guaranteed to be the bytes later downloaded, and an object could be
restored after deletion and left behind as an orphan.

**Root cause (Supabase Storage v1.62.5, the version of the pinned CLI 2.109.1, read from its source).** (1) A signed upload token is checked
only when it is issued; `uploadSignedObject` verifies the token's signature and then writes as Storage's own superuser, so the policies are
not consulted again and the token stays valid for 2 hours whatever the database says. (2) Every upload checks the insert policy once, at
the start of the request, and commits with an unconditional superuser upsert, so two uploads that both passed the start check end
last-writer-wins, even without `x-upsert`. Policies alone therefore cannot stop a token that already exists. The reproduction runs on real
Storage in CI (`tests/auth/storage-policies.spec.ts`, first test, on a scratch bucket): a token minted while a policy allowed it still uploads
after the policy is dropped, and the same token, replayed after the object is deleted, puts an object back.

**Fix: strict token mode ("Option A", taken to be this server-validated write design; the term is not defined elsewhere in the repository).**
No Storage upload authorization of any kind ever reaches the browser.

1. **Reserve** (server action): the server resolves the workspace from the session (never from the browser), checks the parent record
   (trade not voided, strategy not archived, financial record or certificate exists), the room left (8 or 4 slots, locked rows) and the type
   and size, and adds a `pending` row at a random key. It returns only the file id. A retry with the same client key returns the same
   reservation. Storage refuses every write to a `pending` key.
2. **Send** (`POST /api/files/{id}`, same-origin only, signed-in, at most 3 MB + 1 byte read): the browser sends the bytes to the TradeAxis
   server. One conditional update moves the row `pending` → `validating`, stores the SHA-256 of a fresh 32-byte write token and sets
   `upload_deadline` to now + 300 s. A concurrent or replayed request loses that update and writes nothing.
3. **Validate in memory**: refused content ends `rejected` and is never written.
4. **Write once**: the server writes exactly the validated bytes, with the user's own session, to the random key: plain upload, `x-upsert:
   false`, `cache-control: no-store`, the content type the bytes proved, and header `x-tradeaxis-write-token`. Storage's policy accepts it
   only while the row is `validating`, before the deadline, through the operation `storage.object.upload`, without upsert and with the token
   whose hash the row holds. An existing object makes Storage refuse, so nothing is ever replaced.
5. **Verify**: the server reads the object back with the token and compares SHA-256 with the validated bytes. A mismatch ends `failed`.
6. **Ready**: one transaction, conditional on `status = 'validating'` and the same token hash, sets `ready`, the checksum, size, dimensions
   and `validated_at`, clears the token and links the file to its record. Only then does the page say "Saved". A deletion of the parent
   record during validation (account or financial record) marks the file `deleting` and wins that condition: the file never becomes
   `ready` and is cleaned up instead.

The browser can cancel a reservation only while it is `pending`; once validation started, cancel and removal are refused and the server
finishes the file (DB test "C, D"). The write
token exists only in the server's memory for one request; the row holds its hash; it is never logged or returned. The host's request body
limit applies to step 2 (Vercel: 4.5 MB per request, above the 3 MB cap).

**Lifecycle** (enforced by trigger `app.files_lifecycle`, so no code path can skip a step): `pending` → `validating` | `expired` |
`deleting`; `validating` → `ready` | `rejected` | `failed` | `expired` | `deleting`; `ready`, `rejected`, `failed`, `expired` → `deleting`.
A row starts `pending` and unvalidated; id, bucket, key, purpose, type, name, source, uploader and target never change (the workspace is held
by row level security and the key check); checksum, size, dimensions and `validated_at` change only when leaving `validating`; a token is
issued once. Checks: token present exactly while `validating`, deadline required while `validating`, `ready` requires checksum and
`validated_at`, failure reason (`content`, `write`, `verify`, `record`, `interrupted`, `abandoned`) only on cleanup states.

**Reads.** Only `ready` files appear in any page, preview, download or signed address (`fileAddresses` selects `ready` only; a certificate
reserved with its first file stays invisible until that file is `ready`). The server checks the file belongs to the signed-in workspace and
returns a signed URL valid for **5 minutes** (300 s), batched per page. URLs are never stored, logged, put in reports or kept in browser
storage; pages request new ones before they expire. Downloads use the original file name; the stored content type is the proven one.

**Storage policies.** `storage.objects` has three policies for `authenticated` (select, insert, delete; **no update policy**) that call
`app_storage.object_access(bucket, name, operation)`. That SECURITY DEFINER function lives in its own schema, which the Data API does not
expose; `authenticated` gets USAGE on it and nothing in `app`. It reads the verified user from the JWT claims, the operation from
`storage.operation` and the token from `request.headers`, and finds the row only through a workspace the user owns:

| Row state | insert | select (by operation) | delete |
| --- | --- | --- | --- |
| `pending` | no | nothing | no |
| `validating` | token + before deadline + `storage.object.upload` + no upsert | with the token: the server's own upload and read-back only | no |
| `ready` | no | download, signed read addresses, existence checks | no (the server unlinks first) |
| `rejected`, `failed`, `expired`, `deleting` | no | existence checks and the reads a delete makes; never content or a signed address | yes |

Signed upload addresses (`storage.object.sign_upload_url`), resumable (TUS) and S3 uploads, copy, move and `PUT` updates are refused in
every state because their operations are not listed. Signing, reading, writing and removing use the **user's own session** on the server, so
these policies always apply; the application never uses the service role key at runtime (CI checks that `src/` does not mention it).
`tradeaxis_app` is unchanged.

**Limitations (documented, not hidden).**
- Raw access to a `validating` object without a privileged key: the owner's own session can read it only with the write token, which never
  leaves the server, so in practice nobody but the server reads it. A restricted design cannot hide the object from Storage's superuser, and
  the owner's session is needed for the server's write; no legacy service role key was added to the app.
- Storage's commit is last-writer-wins (root cause 2). P2H-R makes it unreachable rather than fixing Storage: exactly one writer exists per
  file (the server, once, with a token nobody else has), and the read-back proves the stored bytes before `ready`.
- A write that times out may still be committed by Storage later. The row keeps its deadline (`failed`, reason `write`), and the purge
  waits for the deadline before it declares the object gone, so a late commit is found and removed.

- **Replacement** (certificate file, receipt, profile photo) stores the new file under a new key first; the old one is retired only after the
  new one is `ready`. A failed replacement keeps the original (CI test E/J, DB test R).
- **Removal and parent deletion** mark files `deleting` in the record's transaction (permanent account delete with its exact-text
  confirmation, financial record delete). Objects are removed through the Storage API after commit and verified; a failure stays `deleting`
  and is retried by the next cleanup. Archive keeps files. Objects are never deleted from `storage.objects` by SQL (Supabase refuses it).
- **Cleanup** covers interrupted uploads, refused content, failed writes, verifications and links, abandoned reservations, validations cut
  off by a server restart or a closed browser, failed replacements, failed deletions and late commits. It runs: on every new reservation
  (stale rows of the workspace: `pending` older than 60 minutes and `validating` past its deadline become `expired`), after every failure,
  cancel and removal (purge), and once per signed-in browser session (`reconcileFiles`). The purge handles rows in `rejected`, `failed`,
  `expired` and `deleting`, 25 at a time with `SKIP LOCKED`: it removes the exact object key, confirms it is gone, and drops the row only
  when the object is gone and the write deadline has passed. Repeating it is harmless (idempotent). Objects without any row are reported by
  `scripts/storage-backup.mjs verify`, never deleted automatically. **No scheduled worker exists**: a workspace whose owner never returns
  keeps its stale rows (and at most the objects of interrupted writes) until the next visit. This is acceptable for the single-owner app;
  a scheduled cleanup is a P2K item before public access.
- **Backups:** database backups do not contain Storage objects. `scripts/storage-backup.mjs` copies them with a checksum manifest
  (operations.md, "Private files").

Sources: [server-side clients](https://supabase.com/docs/guides/auth/server-side/creating-a-client),
[API keys](https://supabase.com/docs/guides/getting-started/api-keys),
[row level security](https://supabase.com/docs/guides/database/postgres/row-level-security),
[storage permissions](https://supabase.com/docs/guides/storage/security/permissions),
[Prisma and RLS discussion](https://github.com/orgs/supabase/discussions/4051).

## Connection codes (P2J-R2)

A signed-in owner selects saved accounts and gets one code that TradeAxis Connector exchanges for one device token per account. It pairs a
PC; it is not multi-factor authentication and replaces no sign-in.

- **Code:** 12 characters from a 31-letter alphabet (about 59 bits) from the system's secure random source. 10 minutes, one use.
- **Stored:** one `connector_devices` row per selected account in state `pairing`, holding `sha256("connect:v1:" + slot + ":" + code)`.
  The code itself is never stored, logged or audited; the page keeps it in memory only.
- **Selection is the authorization.** The rows are created under the owner's session and RLS, only for active MT5 accounts of that workspace
  with a login and server. The connector cannot add an account or see any other.
- **Replaced and cancelled:** a new code, or Cancel, revokes every unused row of the previous one.
- **Redeemed atomically:** all rows are claimed in one transaction with a conditional update, so two simultaneous requests cannot both win.
  An account's earlier connector is revoked only when the new code is used.
- **Guessing:** limits per client address, never one limit shared by all users; wrong, expired, replaced and used codes get the same answer.
  The limits are held in the server's memory, so hosting with several processes needs a shared store (P2K.4).
- **First contact:** the first message must come from the authorized login, server and currency, with the account's Real/Demo type and a clock
  that agrees with the owner's time zone choice. Otherwise nothing is saved and the reason is shown on both sides.
- **Token:** as before: shown once, SHA-256 on the server, DPAPI on the PC, revocable per account and per PC, idle expiry 90 days.

Tested in `tests/db/connect-code.test.ts`, `tests/unit/connect-code.test.ts`, `connector-desktop/tests/test_connect_code.py` and the signed-in browser suite.

## Bounded work (P2K.2)

Rules for new code:

- **Request bodies** in route handlers are read only through `readBody` or `readJson`, with the smallest limit that fits the endpoint.
- **Untrusted files** are parsed with `src/lib/markup.ts` or another single pass. No pattern may search the rest of the file again for every tag.
- **Order of checks:** format, rate limit, then body, then database.
- **Limits** are counted per user, device or client address. A limit shared by everybody lets one sender lock out the others.
- **Client address:** `clientKey` only. It trusts a forwarding header only on Vercel or with `TRADEAXIS_TRUSTED_PROXY=1`.
- **Transactions** contain database work only: no parsing and no call to another service.
- **In-memory state** has a maximum size and removes what nobody uses.

Tested in `tests/unit/resource-limits.test.ts`, `tests/db/abuse.test.ts` and `connector-desktop/tests/test_api.py`.

## Usage controls (P2K.4)

In force since 2026-12-26 (owner-approved migration).

**Limits** (`RULES` in `src/server/rate-limit.ts`), counted by all server processes together in `app.take_rate`, one atomic statement:

| What | Counted per | Limit |
|---|---|---|
| Failed sign-in | address and email / address / email | 10 and 60 in 10 minutes / 100 an hour |
| Emailed code, wrong attempts | address and email / address / email | 10 and 60 in 10 minutes / 30 an hour |
| Emailed code or recovery message | address / email | 20 / 10 an hour |
| Emailed link | address | 30 in 10 minutes |
| Bot checks sent to Cloudflare (P2K.6; off) | address | 120 in 10 minutes |
| Password change | user | 10 in 10 minutes |
| Registration, sending it again included (P2K.5; closed until P2L) | address / email | 5 / 3 an hour |
| Any emailed message while registration is open (P2K.5) | email | 1 a minute |
| Profile, consents, sessions, guide / data export (P2K.5) | user | 60 in 10 minutes / 5 an hour |
| Connection code, pairing | address | 10 in 10 minutes |
| Desktop approval polling | address | 300 in 10 minutes |
| Refused connector tokens | address | 30 in 10 minutes |
| Connector: saved messages / live / screenshots | device | 120 / 600 / 60 a minute |
| Create codes, approve or synchronize | user | 30 in 10 minutes |
| File reservations / uploads / view addresses | user | 240 / 240 / 1,000 in 10 minutes |
| Report import steps | user | 120 in 10 minutes |
| Exchange-rate requests | user | 20 in 10 minutes |
| Full page loads / synchronized records / one account's live view | user | 180 / 120 / 600 a minute |
| Opening the live stream | user | 60 a minute |
| Live streams open at a time (P2K.7) | workspace | 20 |

- **Change a limit** without a new build: `TRADEAXIS_RATE_LIMITS`, for example `{"reserve": 100}`. An invalid value is ignored.
- **Answers:** route handlers send 429 with `Retry-After`. Server Actions cannot set a status; they answer `code: "limited"` with `retryAfter`.
- **No blocking of others:** accepted connectors count per device, never per address. Everything after sign-in counts per user.
- **Privacy:** keys are keyed hashes. No address, email or token is stored.
- **Database not answering:** the same limits hold per process, so nobody is locked out.

**Quotas** are decided in the database, under one lock per workspace, so simultaneous requests cannot pass together:

- **Storage:** stored files, unfinished uploads and screenshots waiting to be saved all count. Space is freed only after the object is
  confirmed gone. A file larger than its reservation is refused, as is a 21st unfinished upload.
- **Connected accounts:** checked when a connector becomes active or changes account, never during synchronization. Pause and reconnect keep the place.
- **Nothing existing is removed.** A workspace over a limit keeps everything; only new files or connections are refused.
- **At a time:** 1 import and 2 uploads per user; a place expires if the server stops.
- The app role can read `app.usage_limits` and cannot change it. It cannot read the counters at all.

Tested in `tests/db/usage.test.ts` and `tests/unit/usage.test.ts`.

## Automatic screenshots (P2J-R1)

Design: `automatic-screenshots.md`. No Storage policy, bucket or grant changes; the connector never receives Storage authorization or a
service-role key. Controls: device token + per-account link + recorded consent + synced-deal match before a ticket; ticket single-use,
120 s, stored as SHA-256; 3 MB cap read with a bounded body; SHA-256 and PNG validation on the server; write-once bytes and fixed
identity enforced by a trigger; unique (account, deal, side); per-workspace hold limits (30 MB, 200, 30 days); RLS on the new tables;
publication only under the owner's session via `storeFile`; audit lines. Tested in tests/db/captures.test.ts (wrong account, wrong
deal, revoked device and consent, paused, replay, checksum and content mismatch, oversize, malformed PNG, duplicates, expiry, limits).

Residual risks: a compromised PC with a valid device token can upload a real-looking but altered PNG for a real deal of its own
account (the server cannot prove pixels came from MT5); held bytes sit in the database (not Storage) for up to 30 days and count
against database size (capacity test in P2K); publication waits for the owner's session; capture happens on the user's own PC and shows whatever the chart shows (indicators, objects); some brokers
or prop firms restrict EAs, which the consent card states. Not verified yet with a real MT5 capture.

P2J-R1 final corrections (2026-12-25):
- **Broker gating.** Capture is refused on Alpha Capital Group Free Trial accounts, on non-MT5 accounts, and where MT5 reports Expert
  Advisors disabled (`not_permitted`). Consent includes the owner's broker-permission confirmation. The connector installs the EA only
  after TradeAxis has switched capture on.
- **Workspace-wide atomic quota.** An advisory transaction lock makes it hold across terminals.
- **Durable expiry.** Overdue bytes are dropped on every accepted connector message.
- **Authorization re-checked before and after the Storage write.** If consent, the side switch, eligibility or the device was revoked
  during the write, the capture is withdrawn and the file unlinked and purged.
- **Unreadable until published (release verification, 2026-12-25).** The written file is `ready` before the second check. Journal reads and
  read addresses therefore show an automatic screenshot only when its capture is `published` (`onlyPublished` in `files.ts`; fails closed).
  An interrupted publication gets the same authorization check before it is finished.
- **Device revocation.** Revoke and Disconnect withdraw the device's held captures.
- **No silent burst loss.** Overflow and late captures are recorded as `unavailable` (`queue_full`, `busy`).

Background publication (without the owner's session) was evaluated and not built: it needs an unrestricted or long-lived credential
(service-role key, stored refresh token, or S3 keys).

## Public accounts (P2K.5)

Built 2026-12-26. Migration `20261228000000_public_onboarding` applied the same day with owner approval. Closed until P2L.

**Two switches, both closed.** Supabase refuses sign-ups (`enable_signup = false`), and the app needs `TRADEAXIS_REGISTRATION=open`. The app
refuses to start open on a hosted project unless `APP_URL` is public, visitors' addresses come from a trusted proxy (Vercel or
`TRADEAXIS_TRUSTED_PROXY=1`), and every legal text in `src/lib/consent.ts` is marked approved. All are drafts now. While closed, only
`TRADEAXIS_OWNER_ID` is accepted, as before.

| Risk | What happens |
| --- | --- |
| Registering somebody else's address | The form takes an address only. The password is chosen behind the emailed link, so nobody can set one for a mailbox they cannot read |
| Finding out who has an account | Same answer for every address on registration, recovery and codes. Messages are sent after the answer, so its time says nothing |
| Mail scanners and replay | Opening a link shows a button; only the button uses the one-time token, which works once and for an hour. A new link replaces the old one |
| Being signed in to a stranger's account | After registering, the user signs in with the address and password. A sign-in link works only in the browser that asked for it (httpOnly cookie) |
| Mass registration and mail flooding | The limits above, one message a minute per address, and a hidden field that only programs fill in. Cloudflare Turnstile is built and off ("Browser and hosting protection") |
| Weak passwords | 12 to 72 characters; common ones, runs, repeats and the user's own address are refused |
| Stolen session | Settings, Security lists sessions and ends them. A changed or reset password ends all of them |
| Open redirect | Sign-in returns only to fixed pages or the connector's authorization page |

- **Sessions:** `app.user_sessions` keeps an id, the browser's name ("Chrome on Windows") and two times; no address. `app.session_ended` is asked
  in the same statement that sets the user, before any record is read.
- **Consents:** one line per answer in `app.user_consents` with document, version and the database's time. The app can add lines, never change
  or delete one. Terms, privacy and data processing are required before anything loads; MT5 synchronization is asked before the first
  connection, screenshots per account, marketing is optional. Withdrawing the MT5 consent disconnects every connector.
- **Data collected:** names, username, country, time zone, currency and "how did you hear" are all optional. Date of birth is not asked, because
  nothing needs it. No device location is requested.
- **Export:** `/api/account/export`, one JSON file of the user's own records, without token hashes or storage addresses.
- **Deletion:** password, typed phrase, then connectors are revoked, private files removed through the Storage API, and all records, the profile
  and the sign-in deleted in one transaction (`app.delete_account`). If a file cannot be removed, nothing else is deleted and it can be
  repeated. One line stays in `app.account_deletions`: a hash of the user id, three counts and the time. Backups made earlier still hold the
  data until they are deleted; the retention period is an open legal question. The owner's account of a personal installation cannot be
  deleted this way.
- **Profile time zone** is a preference. Trading days still follow Asia/Manila, so no figure changes.

### Two-factor readiness

TOTP is switched on in `supabase/config.toml`, and the verified session already says whether a second factor was passed (`secondFactor`, from
the token's `aal`). Not built yet: enrolment, the question at sign-in, recovery codes, and asking for it before a password change, export or
deletion. Settings says it is not available.

### Known limits

- The check against leaked passwords is a paid Supabase option and is not used.
- The first password also sends the "password changed" message, which uses up one of the hourly messages.
- Signing out everywhere is up to the user. After 30 days without a visit the browser drops its session (P2K.6). An idle limit on the server
  itself is a paid Supabase option and is not used.

## Shared live figures (P2K.7)

Built 2026-12-26; in force once its migration is applied (owner approval required).

- **Private stream only.** `GET /api/live` needs the signed-in session and uses its own workspace; there is no channel name to guess or join. No key,
  token or broker password reaches the browser.
- **Every write proves the device again.** `app.live_put` takes the token's hash, finds the device itself and compares workspace, account and connection. A
  revoked or unknown token writes nothing.
- **Every question proves the reader again.** `app.live_poll` returns a workspace only for its owner and names ended sessions, whose streams close within 5 s.
- **Revocation** (disconnect, archive, delete, account deletion) blanks the shared picture in the same transaction through a trigger and tells every process.
- **Replay and order.** A picture older than the stored one, or the same one again, is ignored.
- **No direct access.** The three tables have row level security without a policy, and no role has a grant. The functions are `SECURITY DEFINER` with a fixed
  `search_path`, executable by `tradeaxis_app` only.
- **Bounded.** 20 open streams per workspace over all processes, 2,000 per process, one question at a time per process, sizes checked before storing.
- **Read-only.** Nothing travels from TradeAxis to MT5 except the existing pause, resume and synchronize requests. No order can be sent.

Tested in `tests/db/live-shared.test.ts`, `tests/unit/live-wire.test.ts` and, with two server processes, `tests/auth/workspace-zzzzzzzz-desktop-connector.spec.ts`.

## Browser and hosting protection (P2K.6)

Built 2026-12-26. No migration, no new package, nothing bought.

**Headers** (`src/lib/security-headers.ts`). The Content Security Policy is set per answer in `src/proxy.ts`, the others in `next.config.ts`:

| Header | Value and reason |
| --- | --- |
| Content-Security-Policy | Scripts run only with the nonce of that very answer; no inline handlers, plugins, `<base>` or foreign frames; data goes to this site only; images also from the project's Storage. API answers allow nothing |
| Strict-Transport-Security | One year, only when `APP_URL` is `https`. No subdomains and no preload until the domain is chosen |
| X-Frame-Options, `frame-ancestors 'none'` | The app cannot be framed (clickjacking) |
| Permissions-Policy | Camera, microphone, location, payment and similar are off |
| Cross-Origin-Opener-Policy and Resource-Policy | `same-origin` |
| X-Content-Type-Options, Referrer-Policy | `nosniff`, `same-origin` |

- **Inline styles stay allowed.** Charts, menus and the report window need them. They run no code, and the policy leaves them nowhere to send data.
- **The demo build** keeps inline scripts, because its pages are built in advance and cannot carry a nonce. It has no sign-in and no private record.
- **`strict-dynamic`:** a script that already runs may load further ones, as the framework does for its own files. The policy stops injected markup, not code that is already running.
- **New code** never adds an inline script without the nonce (`x-nonce` in `src/app/layout.tsx`), a foreign script or `dangerouslySetInnerHTML`.

**Requests from other sites.** Every request that changes something must name our own origin (`src/server/origin.ts`), or the proxy answers 403,
sign-in included. The comparison uses `APP_URL`, never the Host header. A read of `/api` that another site started is refused as well. Connector
routes use no cookie and are exempt.

**Session cookies:** httpOnly, SameSite=Lax. Over `https` also Secure and named `__Host-`, so no other site under the domain can set them.

**Reports** go to `POST /api/imports/preview` and `/confirm` (`src/lib/import-transfer.ts`, `src/server/import-run.ts`) as raw bytes packed with gzip. The
session, origin and limits come first. Unpacking stops at 10 MB plus settings. The file stays in memory for that request, so there is no
temporary copy to protect or clean up. Staged upload was evaluated and not built: the private bucket takes only images and PDFs up to 3 MB, so
it would need a migration and looser Storage rules.

**Bot check:** Cloudflare Turnstile on registration, sign-in, emailed codes and recovery (`src/server/turnstile.ts`). Off, and the owner decides whether
to use it. With both keys set, the server verifies every token with Cloudflare, including the form and host it was made for. Missing, used,
expired or foreign tokens are refused, and so is everything while Cloudflare does not answer. The limits of P2K.4 still apply after it.
On the Supabase project it stays off while registration is closed, and registration cannot open there without it. A visitor's browser
contacts Cloudflare once this is on, which the Privacy Policy must say.

**Hosted settings:** a hosted build fails without `https`, or with `SUPABASE_SERVICE_ROLE_KEY` or `DIRECT_URL` set. The running app accepts the project only
in the production deployment, so a preview never reaches it. The project's publishable key is in no browser file either; CI checks both.

Tested in `tests/unit/browser-security.test.ts`, `turnstile.test.ts`, `import-transfer.test.ts`, `tests/auth/auth.spec.ts` and
`tests/auth-public/bot-check.spec.ts`. Every browser suite also fails when a page breaks the policy (`tests/e2e/hydrated.ts`).
