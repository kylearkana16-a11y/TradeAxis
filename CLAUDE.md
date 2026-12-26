# TradeAxis — Project Instructions

## STRICT TOKEN MODE V2

These rules apply to every future task in this repository.

- One phase, one focused objective.
- Work only within the explicitly authorized scope.
- Zero subagents unless the owner authorizes them.
- No full repository audits unless explicitly requested.
- Use targeted searches and relevant line ranges.
- Never repeatedly read entire files.
- Never repeatedly read all project documentation.
- Read docs/frontend-progress.md when resuming frontend work
  and docs/backend/implementation-plan.md for backend work.
- Inspect only files necessary for the current task.
- Reuse existing components, utilities and services.
- Do not rebuild completed functionality.
- Avoid duplicate tool calls and repeated inspections.
- Keep terminal output concise.
- Suppress verbose successful command output when safe.
- Preserve full relevant error details when debugging.
- Run focused tests for the current phase.
- Run typecheck and build at appropriate checkpoints.
- Do not repeatedly run successful checks without
  relevant code changes.
- Do not run full visual regression during every phase.
- Do not generate unnecessary documentation.
- Do not provide lengthy progress narration.
- Do not explain routine implementation decisions.
- Final reports must not exceed 300 words.
- Never fabricate test results or verification evidence.

## Context Management

- Target 20k–40k context tokens per focused phase
  where practical.
- This is a working target, not a guaranteed hard limit.
- If context grows excessively, stop expanding scope.
- Save a concise checkpoint before context compaction
  or starting a fresh session.
- Continue from the checkpoint instead of reconstructing
  the entire conversation.
- Do not automatically start another phase.
- Stop after completing the authorized phase.

## Design Authority

docs/design/TradeAxis_UI_Preview_V16.html is the approved
visual reference. It supersedes V13 for visual design only.
Existing functionality, routes, filters, state and financial
calculations in this repository remain authoritative.
V13 stays in docs/design for phases not yet modernized.

- Reproduce the V16 visual design faithfully.
- Premium monochromatic dark and light themes. Color is
  reserved for gains, losses and status.
- Compact cards with subtle borders and gradients. No forced
  square aspect ratio or excessive whitespace.
- Bold financial numbers with tabular numerals.
- Recharts area charts: gray gradient fill, thin line,
  crosshair and tooltip. Plot only real data points.
- Inter is served locally. Icons come from Lucide.
- Do not redesign or reinterpret the approved UI.
- Read only the relevant reference sections.
- Preserve typography, colors, spacing and alignment.
- Preserve navigation and component placement.
- Preserve light and dark modes.
- Preserve responsive behavior.
- Use shadcn/ui components with V16-specific styling.
- Do not introduce generic component-library styling.
- Keep the interface clean and minimalistic.
- Metric cards group a short label, a value and at most one
  line of useful context.
- Avoid unnecessary descriptions, badges and decorations.
- Retain essential warnings and data limitations.
- Trader profile stays at the bottom of the sidebar.
- Overview displays one finance section at a time.
- Account choices follow the selected finance type.
- Dedicated account and strategy pages must remain
  full-page views.

## Engineering Standards

- Next.js App Router and TypeScript.
- Tailwind CSS and shadcn/ui.
- Reusable components before new components.
- Server Components by default.
- Client Components only where interaction requires them.
- Separate UI, fixtures, state and future backend services.
- No monolithic HTML implementation.
- No iframe-based application.
- No unnecessary dependencies.
- Do not modify existing test expectations to hide failures.
- Fix root causes, not symptoms.

## Financial Integrity

- Trading P&L and business cash flow remain separate.
- Net prop cash equals received payouts plus received
  refunds minus paid prop expenses.
- Prop ROI equals net prop cash divided by paid expenses
  multiplied by 100.
- Zero paid expenses returns N/A.
- Pending payouts are not received cash.
- Funded allocation is not personal cash.
- Broker deposits are not trading profit.
- Never silently combine different currencies.
- Multi-currency (P2G-R, automated in P2I-R2): keep the original amount
  and currency of every record; convert to the workspace reporting
  currency (default USD, the global display currency) only in
  `src/lib/finance/fx.ts`, once per record, with the saved rate of the
  record's own date (1 original = rate reporting; inverse only from the
  same day's rate; no floats). Rates are fetched automatically on the
  server only (`src/server/fx/provider.ts`: Frankfurter, ECB reference
  rates, free, no key; requests carry currency codes and dates only)
  and saved as ordinary rates, which are the cache. Days without a
  publication use the previous publication, named in the reference;
  today's rate stays provisional and unsaved; on provider failure a
  saved provider rate of the last 7 days is shown as stale. Manual
  rates and corrections remain an audited fallback. A missing rate
  leaves the record unconverted and disclosed, never zero, never 1:1.
  Rates are immutable; a saved record keeps its locked rate. Current
  balances use the latest saved rate. Realized R stays native net ÷
  native risk; returns stay in the account's currency.
- Preserve failed challenge costs and history.
- Strategy assignment does not automatically attribute
  trades to a strategy.
- Unclassified trades remain Unassigned.
- Do not fabricate missing financial values.

## TradeAxis Design and Data Contract

1. Preserve the approved premium shadcn/ui design.
2. No unauthorized UI/UX redesign.
3. Myfxbook is a functionality reference only.
4. One shared financial ledger and one analytics engine (`src/lib/finance`, `src/lib/analytics`).
5. No duplicated formulas across pages. Definitions: docs/analytics/metric-definitions.md.
6. Trading performance is separate from financial cash flow.
7. Capital transfers are neither expenses nor revenue.
8. General expenses do not require a trading account.
9. Pending payouts are excluded from received cash.
10. Daily, weekly and monthly calendar totals reconcile.
11. Planned RR and realized R are separate metrics.
12. Reports derive from the existing data sources.
13. Unknown metrics remain unavailable.
14. Never fabricate broker or production data.
15. Archiving preserves every historical record and total.
16. Permanent deletion requires exact-text confirmation.
17. Follow Strict Token Mode.
18. Use phased local commits and checkpoint documentation.
19. No unauthorized deployment or database change. Push and merge follow the Git and Release Rules.

## Permanent Metric, Scope and Performance Rules

1. Preserve the approved TradeAxis UI/UX.
2. Every metric has valid source inputs, a documented calculation and a supported output scope.
3. Never hardcode computed financial outputs or fabricate missing broker information.
4. All Finances uses the shared portfolio aggregation. Account percentages are never added or averaged.
5. The Performance chart and Monthly Analytics share one scope. All account charts share the analytics engine.
6. Shared calendars reconcile daily, weekly and monthly.
7. Planned RR and realized R stay separate. A missing initial risk is not 0R.
8. Financial cash flow stays separate from trading P&L.
9. Do not duplicate mobile controls unnecessarily. Never hide a financial value to fix overflow.
10. Profile before optimizing, and measure the production build before any performance claim.
11. Validate cache invalidation after every kind of record change.
12. Preserve the archive and hard-delete contracts.
13. No unauthorized database or production change.
14. Profit retention is a trading metric: net P&L / gross winning-trade profit. Financial profit margin is a business metric:
    net financial result / received payouts. Never swap, merge or clamp them. No denominator means N/A.
15. Charts that start below the fold use `defer`. Tell a tap from a click by the event, never by the device.
16. Total realized R is the sum of the valid signed trade values. Never average it or divide a total P&L by one risk.
17. A calendar display shows only its own figures, in days, weekly totals and the monthly summary. A weekly total holds nothing else.
18. Disclose incomplete R coverage once per calendar, in the R displays only, never in every cell.
19. Every monthly chart draws itself without any action. Opening a month is optional.
20. No optimization may keep valid content hidden: never tie its first draw to idle priority.
21. Prefetch a detail page only when the reader is about to open it (`open.intent` in `src/state/use-open.ts`). Never prefetch a whole table or calendar.
22. Open pages through `useOpen`, `useNavigate` or `ButtonLink`, never `router.push`: they show the destination's skeleton (`page-skeleton.tsx`) at once.
    The shell stays. No minimum duration, no figures in a skeleton, and no old page in sight under a new heading.
23. Measure navigation with a slow server and a slow processor too. A fast local server hides both the gain and the cost.

## Security and Backend Boundaries

- Supabase PostgreSQL and Supabase Auth.
- Prisma is the sole migration authority.
- One remote Supabase project during personal use, official and only: srrkstlurqsajqsikcwm
  No separate or paid development project is required. Staging and production may be split later.
- Only reviewed, non-destructive migrations reach it. Never reset, truncate, `db push` or drop there.
  The earlier project is retired: never inspect, link or query it.
- Never expose credentials or secrets. Inspect `.env.local` only with `npm run env:check`; never grep, cat, cut or print its lines,
  and never display a complete connection string (P2G-R-S, docs/backend/security.md).
- Never use real financial records as test fixtures.
- No fake production authentication.
- No database or migration changes without authorization.
- No remote Supabase access during frontend-only phases.
- No real broker connections during frontend-only phases.
- No automatic trade execution.
- Synthetic demo data must remain distinguishable
  from production data.

## Backend Rules

Design: docs/backend/. These rules are permanent.

1. Preserve the approved frontend UI/UX. The backend supplies records; it does not redesign pages.
2. One source of financial truth: the shared ledger and the engine in `src/lib`. Never re-implement a metric in SQL or in an endpoint.
3. Authorize every read and write on the server, from the verified session. Browser checks are never enough.
4. Isolate users: a workspace check in the query, and RLS on every table. The app never connects with a role that bypasses RLS.
5. A new table ships with its policies and its User A / User B tests.
6. Keep secrets outside tracked files, logs and browser code.
7. Never fabricate financial or trading records.
8. Keep synthetic and production data separate. Fixtures never reach a real workspace.
9. Preserve precision: exact decimal storage, no floating-point columns (docs/backend/financial-precision.md).
10. Imports and transactions are idempotent through database constraints, not only through a preview. P2I MT5 CSV import: deal table,
    per-file column map, no layout claimed as verified; preview writes nothing; confirmation re-parses on the server and must match the
    reviewed digest (docs/backend/mt5-integration.md "P2I"). P2I-R: native MT5 HTML/XLSX reports read as saved (layout checked
    exactly, deals matched to positions only when unique, report only into its own login/server); real samples are never committed.
    P2I-R2: no destination choice; the server detects the one registered account of the file's login, server and currency inside
    the signed-in workspace, on preview and again on confirmation; missing, ambiguous or mismatched identities block the import
    (never the file name). A report's broker summary is kept as an `import` snapshot only when consistent.
11. Keep an audit history of corrections, imports and deletions.
12. Files stay private (P2H, hardened in P2H-R; docs/backend/security.md "Private file storage"): one private bucket `workspace-files`,
    random server-generated keys `{workspace}/{purpose}/{uuid}` never sent to the browser, Storage policies through
    `app_storage.object_access`, signed URLs of 5 minutes requested per view and never stored or logged, validation by content, no public
    URL, no base64 in rows, no uploaded file in Git. Strict token mode: never give the browser a Storage upload authorization (no signed
    upload URL: Storage checks it only when issued and writes as superuser). The browser sends bytes to `/api/files/{id}`; the server claims
    `validating` with a one-time write token, validates in memory, writes once without upsert, reads back and compares SHA-256, then marks
    `ready`. Only `ready` files are shown or signed. Storage calls use the user's own session; never the service role key at runtime.
    Objects are removed through the Storage API, never by SQL. Say "Saved" only after the server validated, verified and linked the file.
13. Never run destructive or automated tests against the official project: they use a local or CI database (`npm run test:db`).
    Synthetic records there live in a workspace with `is_test`, and cleanup targets only that named workspace.
14. Prisma Migrate is the only migration history.
15. MT5 integration is read-only. No trade function, no trading password.
16. No deployment and no production migration without explicit authorization.
17. Before each migration of the official project: read-only inspection, a backup, a green CI run and the checked address
    (docs/backend/operations.md). Server code reaches the database only through `withUser` in `src/server/db.ts`.
18. `main` on GitHub is the only source of truth. The old Manus server workspace and its commit `db1b2f3` are superseded by the owner:
    never try to recover them.

## Owner Automation Requirements (P2H, P2I, P2J)

Permanent owner requirements, recorded 2026-12-23. P2J was built 2026-12-24 (PR #41; migration applied 2026-12-24; owner guide:
docs/backend/mt5-connector-guide.md). Contract: docs/backend/mt5-integration.md ("Owner automation requirements", "P2J: implemented").

1. A connected MT5 account needs no manual trade entry. P2J syncs read-only: balance, equity, floating P&L, margin, free margin, open positions,
   orders where available, closed trades and deals, entry/exit prices, timestamps, direction, volume, commission, swap, execution costs,
   broker identifiers and source provenance. Floating P&L (clarified 2026-12-23): MT5-reported account and position profit first; never
   equity minus balance unconditionally (credits, swaps, fees per broker semantics); no authoritative or verified value = N/A; keep sync
   time and stale indicators. It creates or updates the trade and journal records and recalculates Overview, Accounts,
   Calendar, Analytics, Strategies and Reports. Trading P&L stays separate from the financial ledger.
2. Risk: keep the original stop loss and take profit when available. Original monetary risk and planned RR only from sufficient inputs.
   Realized R = net P&L / original monetary risk. Never infer an unknown initial risk.
3. Screenshots: P2H stores captured and uploaded trade screenshots privately. P2J evaluates automatic chart capture at entry and exit, only
   after checking ACG and broker compatibility; it keeps account ID, trade/deal ids, symbol, timeframe and capture time; never captures other
   desktop content or credentials; never fabricates a historical screenshot; records capture and upload failures as they happened.
4. Permanent owner decision (P2F-R, 2026-12-23), superseding every earlier manual-entry fallback: "TradeAxis does not support manual trade creation. Trading execution records originate from authorized broker synchronization or supported broker CSV imports. Journal annotations remain editable."
   No route, action or endpoint may create a trade by hand, and none may be added for tests (fixtures go straight into a disposable database).
   Historical manual records keep their ids, journal, strategy, risk, audit history and Manual source; never relabel them as MT5 records or
   delete them without a separately approved cleanup. Only P2I (CSV) and P2J (sync) ingest trades. A historical manual trade that later matches
   CSV or synced data is not duplicated, and its annotations are never silently overwritten.
   Duplicates (clarified 2026-12-23): broker identifiers scoped to account and broker server decide; deals, positions, partial closes and
   multiple executions stay distinct; matching symbol, direction, volume, prices and times is only a candidate; never merge or delete on
   similar details alone; ambiguous matches need owner confirmation; journal annotations and strategy attribution are kept.
5. Broker-sourced financial and execution fields are protected from ordinary edits; corrections only through audited overrides where
   supported. Strategy, journal notes, lessons, improvements, reviews, extra images and supported risk annotations stay editable through one
   Save Journal that writes them in one transaction and never an execution value. A sync never erases journal content.
6. Connection safety: read-only connector; no order placement, change or close; no broker master password in Supabase; no fake Connected
   status; show the real last sync time and offline, stale and failed states.
7. Connector (P2J): never a service-role key in the connector; device tokens hashed and revocable; owner approval before any sync; the
   source audit in tests/unit/connector.test.ts (no trade function, one WebRequest) must never be weakened.
8. Desktop connector (P2J-R, 2026-12-24, primary method; EA = fallback): `connector-desktop/` (Python, PyInstaller + Inno Setup,
   unsigned, per-user install). The MT5 Python API exposes trade functions: `readonly.py` neutralizes them and allow-lists reads, and
   tests/test_connector.py scans for trade calls; never weaken either, never call `login`, never launch or switch a terminal, one worker
   process per terminal, identity checked before and after every read. Authorization = browser approval + single-use PKCE-style claim
   (`/connector/authorize`, `/api/connector/v1/desktop/claim`); tokens DPAPI-protected on the PC. The built installer in
   `public/connector/` is git-ignored. Guide: docs/backend/desktop-connector.md.
9. Automatic screenshots (P2J-R1, migration `20261225000000_automatic_trade_screenshots`, owner-approved and applied 2026-12-25; real
   screenshot acceptance PENDING until a broker-approved account exists, never claim it earlier): optional, consent
   per account, all switches default OFF. Capture-only EA `connector-desktop/mql5/TradeAxisCapture.mq5` (source audit in
   tests/test_capture.py: no trade, network or DLL calls, never weaken). The connector never touches Storage: single-use 120 s ticket,
   bytes held in `trade_captures` (bounded), published by the owner's own session through `storeFile`. Never attach a capture to a
   trade not matched by its synced deal ticket. Never offer, enable or install it on an Alpha Capital Group Free Trial account or
   where MT5 reports Expert Advisors disabled; never bypass a broker restriction; never present a generated chart as an MT5 capture;
   publication only after authorization is re-checked (consent, side, eligibility, active device). Guide: docs/backend/automatic-screenshots.md.

10. Connection codes (P2J-R2, no migration): the main way to authorize TradeAxis Connector. Code = 12 characters, 10 minutes, one use, up to
   20 owner-selected accounts, stored only as SHA-256 per account row; a new code ends the previous one. One answer for wrong, expired,
   replaced and used codes; never log a code. The connector sends an account's first synchronization only after the owner clicks
   Sync This Account, and compares login, server and currency before and after every read. Screenshot settings exist only in the web app.
   Security: docs/backend/security.md, "Connection codes".
11. Motion and direction (P2J-R2): durations and rules only in `src/app/motion.css`, components in `src/components/ui/motion.tsx`; move
   opacity, transform and colours only, everything off under reduced motion, never delay or fake a result. Trading direction is always
   `SideBadge` (BUY green, SELL red, word and arrow, independent of P&L). Live figures come from `state/live-store.ts` alone: no second
   poll. Overview's Live MT5 Data stays directly below the Trading Calendar and never adds Real and Demo.
12. Live figures on several servers (P2K.7; `docs/backend/mt5-integration.md`): one overwritten, unlogged row per account, reached only through
   `app.live_*` and `src/server/live-shared.ts`. Never store a price movement as history, never keep live state in one process only, and never
   give the browser a Supabase key or channel for it.

## Personal Authentication Rules

Flows and reasons: docs/backend/security.md. These rules are permanent.

1. Personal use only until P2L (see Public Deployment Policy): one owner account on the one official project. Registration and anonymous sign-in stay off in Supabase itself
   (`supabase/config.toml`), and the server accepts only `TRADEAXIS_OWNER_ID`. Never use `shouldCreateUser: true`.
   P2K.5 built public registration behind `TRADEAXIS_REGISTRATION=open`. Never set it, or `enable_signup`, for the official project before P2L, and
   never mark a legal text approved (`src/lib/consent.ts`) without the owner. Rules: security.md, "Public accounts".
2. Email goes out through the owner's Gmail (custom SMTP set by the owner in the dashboard 2026-12-23, 10 messages an hour), with the
   branded templates in `supabase/config.toml`. Never ask for, print or store the app password; never add `[auth.email.smtp]` to the
   config. Do not send test messages without need.
3. Google OAuth and Resend are deferred. Public registration and onboarding are built (P2K.5) and opened in P2L. No purchase or subscription without the owner.
4. `NEXT_PUBLIC_APP_MODE=personal` is fixed at build time. Anything else is the demo. Run the browser suite on a demo build.
5. The app connects only as `tradeaxis_app` with `sslmode=verify-full`. `DIRECT_URL` is for authorized migrations and `npm run db:app-role`.
6. Every page, action and data function takes the user from `requireUser()` or `verifiedViewer()`, never from input and never from
   `getSession()`. RLS stays the second check.
7. A new password needs a recent emailed link or code, or the current password (Settings, Security). Answers never reveal whether an address has an account.
8. A personal workspace starts empty. No synthetic record, no fixture and no private record in browser storage.
   Saved records come only from the server (`src/server/dal/`); a failed or unfinished read is shown as such, never as an empty workspace,
   and never falls back to sample records. A form never claims to save what has no table yet.
12. A demo account's money is virtual: it holds no account-specific ledger entry. A real cost of testing is a general expense, which may
    link the demo account and stays a real expense.
9. Signing out loads the login page anew, so nothing private stays in memory. Never replace that with a client navigation.
10. Leave `appendPkceFlowIdToRedirects` off: Supabase checks a link against the account's latest request, even a refused one, so the shared
    verifier is the right one and a verifier per link fails (tested in CI).
    Never say that a message was sent or delivered: Supabase's answer proves neither. The real cause goes to the server log only.
11. Sign-in and registration tests (`npm run test:auth`, `npm run test:auth:public`) use a disposable local stack only, never the official project.

## Public Deployment Policy (permanent owner decision, 2026-12-24)

Full plan: `docs/backend/deployment.md`.

1. TradeAxis launches as a public multi-user application on Vercel. No separate private beta, no invitation-only registration and no email
   allowlist. Public registration never requires the owner to approve each user. Every new user gets their own workspace automatically.
2. During development, keep the existing phase sequence, the personal authentication settings below, the official Supabase project and the
   owner's Gmail SMTP credentials. Do not deploy early and do not start a later phase early.
3. P2K builds and tests public readiness without deploying it: registration, email verification, password recovery, configurable email
   limits and resend cooldown, automatic individual workspaces, anti-spam and registration abuse protection, multi-user isolation across all
   modules, and automated security and regression tests.
4. P2L deploys, and only with owner authorization. First rotate the exposed credentials before public access. Then configure production
   environment variables, Supabase production authentication URLs and Vercel, enable public email registration, set the approved SMTP rate
   limits, verify real email delivery, registration, login, password recovery, MT5 sync and workspace isolation, and run production
   acceptance tests.
5. No paid service without the owner's approval.
6. Public testing access (permanent owner decision, 2026-12-26): during P2L every registered tester gets every implemented function free, at
   the planned Pro level, up to the 8-account limit. The P2K.4 limits and all security rules stay on. Never add a payment, checkout, card
   request, feature lock, automatic charge or trial expiry. Free, Essential and Pro prices are provisional and belong to Phase 3 (on hold):
   `docs/ROADMAP.md`, "Public testing access and future pricing".
7. Profile and ranking visibility is private by default (permanent owner decision, 2026-12-26). Public profiles and leaderboards belong to
   Phase 3 (on hold).
8. Never open registration before every line of `docs/backend/deployment.md`, "Launch gates", is verified.
9. Browser and hosting protection (P2K.6; `docs/backend/security.md`): never loosen the policy in `src/lib/security-headers.ts` to silence a browser
   error, and add no inline script without the nonce. Every new route under `/api` checks who asks first; one that changes something is reached only
   from our own origin (`src/server/origin.ts`). Files go through a route with `readBody`, never through a server action. Never set the Turnstile keys
   for the official project without the owner, and never put `DIRECT_URL` or the service role key at the hosting provider.

## Temporary Public Repository (owner decision, 2026-12-24)

1. The GitHub repository is temporarily public during development, so that GitHub-hosted CI runs without a paid plan. Return it to private
   after development, subject to final owner approval.
2. Before going public a security preflight found no credential, backup, or user or financial record in any branch, commit, pull request,
   CI log or artifact. The owner accepted that commit author metadata shows personal email addresses. Never commit a secret: the repository
   is readable by anyone.
3. Actions: only GitHub-owned actions, workflow token read-only, approval required for every external contributor's pull request, no
   repository secrets. CI uses only the disposable database on the runner. Never expose production credentials to a pull request workflow.
   Secret scanning and push protection are on. Dependabot alerts and security updates are on (2026-12-24).
4. Phase 3 remains on hold. Local-first MT5 synchronization remains approved.

## Future Brand (owner decision, 2026-12-26)

TraderBuddies is the approved future brand, gotraderbuddies.com the proposed domain. Do not rename anything until the owner approves a
rebranding phase (`docs/ROADMAP.md`, "Future brand").
5. This change authorizes no production deployment, database change, migration, registration change, paid service or new phase.

## Git and Release Rules

- Verify repository and Git status before editing.
- Preserve existing owner changes.
- Never discard unrelated work.
- Never use git reset --hard or git clean -fd.
- Stage only explicitly reviewed files.
- Commit verified phase changes locally.
- Update roadmap and progress status after every phase.
- A validated phase that the owner authorized is pushed and merged
  through a GitHub pull request without asking again.
- Merge only when every check passed on the head commit. Branch protection on `main` (2026-12-24) requires a pull request and all 8
  CI checks, up to date with `main`, for administrators too; still verify the run (`.github/workflows/ci.yml`) with `gh pr checks`.
  Never merge a failed, cancelled or unfinished run, and never weaken the protection to get a merge through.
- CI holds no secret, never deploys and touches only its own disposable database. Keep one Playwright worker and no retries.
- Never push directly to main, force push or bypass a check.
- Never deploy without owner approval.
- A completed phase requires a clean working tree.
- If unfinished or unrelated changes prevent a clean
  working tree, report BLOCKED rather than discarding them.

## Final Report Format

Report only:
- Phase
- Completed work
- Changed files
- Validation results
- Remaining issues
- Commit SHA
- Git status
- Exact final status

Maximum 300 words.
Do not include unsolicited recommendations.
Stop after the final report.
