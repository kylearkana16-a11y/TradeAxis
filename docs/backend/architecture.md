# Backend architecture

Status: approved design (P2A). The database (P2B.3) and sign-in (P2C) are built. In personal mode the pages start empty and keep new records
in memory only; saving them is P2D. Sequence, blockers and owner decisions: `implementation-plan.md`.

## Principles

1. The approved UI, the finance functions (`src/lib/finance`) and the analytics engine (`src/lib/analytics`) stay as they are. The backend
   supplies the records they already accept.
2. One calculation engine. SQL stores, filters and checks records. It never re-implements a metric.
3. Every read and write is authorized on the server, then checked again by RLS.
4. Demo records and real records never share a workspace, a store or a session. They share the one remote project (owner decision, 2026-12-21).

## Request flow

```mermaid
flowchart LR
  UI[Existing pages] --> Store[workspace-store]
  Store -->|demo| Demo[Fixtures + browser storage]
  Store -->|real| Actions[Server Actions]
  Page[Server Component layout] --> DAL
  Actions --> DAL["Data access layer<br/>requireUser + validation"]
  DAL -->|transaction with user claims| PG[(PostgreSQL + RLS)]
  DAL -->|user session| Files[(Private Storage)]
  EA[Read-only MT5 connector, P2J] -->|device token| Ingest["/api/connector/v1/pair, /sync"] -->|withConnector: owner claims| DAL
```

| Layer | Planned location | Responsibility |
| --- | --- | --- |
| Session refresh | `src/proxy.ts` (Next 16 name for middleware) | Refresh cookies, redirect signed-out visitors. Never the only check |
| Data access | `src/server/dal/*`, marked `server-only` | `requireUser()`, workspace check, queries, DTO mapping |
| Mutations | `src/server/actions/*` | Validate with the existing builders, write with an audit event in one transaction |
| Engine | `src/lib/**` | Unchanged and pure. Usable on both sides |
| Connector (P2J) | `src/app/api/connector/v1/*`, `src/server/dal/connector.ts`, `src/lib/connector/*` | Device-authenticated ingestion; deals go through the P2I position builder, so synced and imported trades are built by the same code |

Existing validators to reuse on the server: `buildManualAccount`, `buildAccountEdit`, `buildFinancialRecord`, `buildGeneralRecord`,
`buildSettlement`, `parseTradeRisk`, `strategyNameError`, `cleanProfile`, `reviewImport`, `newTrades`. Action input is untrusted even when
typed, so each action first checks its shape.

## Replacing browser persistence

`WorkspaceRepository` is the intended boundary, but it cannot simply be swapped. What the audit found:

| Finding | Consequence |
| --- | --- |
| `load` and `save` are synchronous; `commit` updates memory first | Real mode needs asynchronous mutations with pending, error and conflict results |
| `workspace-store.ts` imports the fixtures directly and merges them into every workspace | Fixtures move behind a demo source, loaded only in demo mode |
| `accountEdits`, `archived`, `deletedAccounts`, `cashEdits`, `deletedCash` are overlays on the fixtures | Real mode does not need them: rows are edited or deleted directly |
| `DEMO_TODAY` is used in 19 files besides `dates.ts` | "Today" becomes a value supplied by the source: frozen in demo, the current Asia/Manila day in real mode |
| Images, receipts, certificates and photos are data URLs, and `isImageData` / `isEvidenceData` accept only those | Done in P2H: personal records carry `fileId`; `PrivateImage`/`EvidenceImage` request a 5-minute signed URL on display (`src/state/files.ts`). Demo mode keeps data URLs |
| Imported trades use the ticket as `id`, which pages show and put in addresses | Rows use UUIDs. The shown reference stays the ticket, through one display helper |
| `latest()` rereads storage to respect another tab | A workspace revision replaces it (below) |

Plan: a `WorkspaceSource` supplies the initial records, the clock and the mutations. `demoSource` wraps today's code, so the existing tests
keep passing. `serverSource` starts from records loaded by the workspace layout. `merge()` and every page keep the same `Workspace` shape.

Stays in the browser: theme, sidebar, calendar display, finance section, temporary filters, unsaved forms.

### Demo separation

- Demo mode has no session and no database access. Real mode never loads `src/lib/fixtures`; a build test checks that no fixture id is in its code.
- Browser preview records are not migrated automatically. They mix sample and typed data and cannot be told apart reliably.
- Local and preview databases may be seeded with synthetic data. No seed command exists for production.
- Existing `source` values "Synthetic" and "Manual preview" are demo-only and are not valid in the database.

## Analytics, aggregation and caching

- The server returns scoped records and the engine calculates, as now. This keeps All Finances, returns, R coverage, retention, margin,
  calendars, goals and reports on one implementation.
- The gain and balance of any period depend on earlier records, so a date filter may never be applied to those inputs before the engine.
- Per request, reads are deduplicated with React `cache()`. Financial data is never put in a shared or time-based cache.
- Each mutation raises `workspaces.revision` in its transaction and returns the new records. A write based on an older revision is refused and
  the page reloads the records, which preserves today's "changed" result on account deletion.
- If a real workspace is measured as slow, run the same engine on the server and cache its result by workspace, revision, scope and day. A
  revision key cannot serve stale totals. No materialized views or SQL totals before that evidence exists.

## Dependencies

Checked against the npm registry on 2026-12-21. Installed today: Next 16.5.3, React 19.3, TypeScript 6.0. There is no backend package.

| Package | Version | Note |
| --- | --- | --- |
| `prisma`, `@prisma/client`, `@prisma/adapter-pg` | 7.10.1, exact | npm `latest` for the `prisma` CLI is 8.0.0-rc.45 while the client is 7.10.1. An unpinned install mixes them |
| `@supabase/supabase-js`, `@supabase/ssr` | 2.120.1, 0.12.7 | Need Node 22 or newer |
| `server-only` | current | Build-time guard |

- `engines.node` must rise from `>=20.9` to `^22.12 || >=24`, to satisfy both.
- Not needed: a validation library (validators exist), a state library, an ORM extension for RLS, a separate decimal library (Prisma includes one).
- Zustand is not used. The store is the local `src/state/create-store.ts`.

## Automatic screenshots (P2J-R1)

MT5 EA (capture only) → `MQL5\Files\TradeAxis\captures` → connector queue → `POST /captures` (ticket) → `PUT /captures/<id>` (bytes held
in `trade_captures`) → owner's session publishes via `storeFile` into the private `workspace-files` bucket → Journal. See `automatic-screenshots.md`.

## Desktop connector (P2J-R)

Windows app in `connector-desktop/` (Python, packaged): UI process with a supervisor and one worker process per MT5 terminal. Workers read
the terminal through the official MetaTrader5 Python package behind a read-only allow-list and post P2J sync messages over HTTP(S) to
TradeAxis. Server side: `/connector/authorize` (owner approval), `/api/connector/v1/desktop/claim`, `/sync`, `/revoke`, all through
`src/server/dal/connector.ts` under RLS (`withConnector`). No new table. See `desktop-connector.md`.
