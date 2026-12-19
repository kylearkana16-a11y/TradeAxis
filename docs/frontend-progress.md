# Frontend Progress

- **Phase:** P1-P2A, frontend foundation. Complete, awaiting owner review.
- **Branch:** `feat/v13-frontend`, local only.
- **Reference:** `docs/design/TradeAxis_UI_Preview_V13.html` (do not edit).

## Architecture

Next.js 16 App Router, React 19, TypeScript, Tailwind 4, Radix primitives styled in the shadcn/ui pattern.

- `src/app/v13.css` is the V13 stylesheet, extracted in its original cascade order. Reuse its class names.
- `src/app/shell.css` holds the few adaptations. `globals.css` maps V13 tokens to Tailwind. Preflight is off on purpose.
- Links that look like buttons use `ButtonLink` or the `btn` class.

## Completed components (`src/components`)

- `layout/`: app shell, sidebar, profile menu, top bar, navigation icons
- `ui/`: button, native select, dialogs, form fields
- `common/`: page header, panels, badges, tabs, metrics, data table, trade and ledger tables, filters
- `charts/`: line, cumulative and cash bar charts, chart panel
- `calendar/`: month grid, activity calendar

Only the `layout/` components, `PageHeader` and the buttons have been seen in a browser. The rest typecheck but have not
been rendered yet; check them against V13 in the phase that first uses them.

## Routes

- Complete: app shell layout, `/signed-out`, not-found page.
- Partial (title and "not built yet" text only): `/`, `/accounts`, `/prop-firms`, `/finances`, `/calendar`, `/journal`,
  `/analytics`, `/strategies`, `/reports`, `/certificates`, `/imports`, `/settings`.
- All except `/` come from `src/app/(workspace)/[...slug]/page.tsx`. Remove a section's entry there when adding its route.

## Fixtures and state

- Synthetic fixtures: `src/lib/fixtures/`. Types: `src/lib/domain/types.ts`.
- Financial logic: `src/lib/finance/`.
- View state: `src/state/ui-store.ts`. Records: `src/state/workspace-store.ts`.
- Browser storage adapter: `src/lib/storage/workspace-repository.ts`.
- Link helpers: `src/state/use-open.ts` targets detail routes that do not exist yet
  (`/accounts/[accountId]`, `/calendar/[date]`, `/journal/[tradeId]`, `/strategies/[strategyId]`).

## Validation (2026-12-19)

- Typecheck, ESLint and production build: pass.
- `tests/unit`: 4 of 4 pass. `tests/e2e/foundation.spec.ts`: 4 of 4 pass in Chrome (navigation, theme, collapse, profile
  menu, mobile navigation, no console errors, no external requests).
- Sidebar and top bar measured against V13 at 1440x900 in light, dark and collapsed dark: positions, sizes, text colors
  and backgrounds match. The open profile menu sits 0.6px higher.
- Not done: full visual regression (P1-P2I). `pixelmatch` and `pngjs` are installed for it but unused.

## Known issues

- Run Vitest from a path with an uppercase drive letter (`C:\...`). With `c:\...` it reports "failed to find the current
  suite".
- The server commit `db1b2f3` and its foundation docs are not in this clone. Merge them with this branch later.

## Remaining tasks

P1-P2B to P1-P2I, in the order listed in `docs/ROADMAP.md`.

## Exact next task

P1-P2B, only after owner authorization: build the Overview in `src/app/(workspace)/page.tsx`.

- Reference: the final Overview is the later `axis-overview-clean` version in the HTML; search for that term.
- Reuse: `common/metrics.tsx`, `common/filters.tsx`, `charts/*`, `calendar/activity-calendar.tsx`,
  `common/trade-table.tsx`, and `overviewType` / `overviewAccount` in `ui-store.ts`.
