# Frontend Progress

- **Phase:** P1-P2B, Overview. Complete, awaiting owner review.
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
- `overview/`: Overview page view

Checked against V13 in a browser: `layout/`, buttons, native select, page header, panel head, badges, metrics, data table,
chart panel, cumulative chart and the compact activity calendar. The rest typecheck but have not been rendered yet; check
them against V13 in the phase that first uses them.

## Routes

- Complete: app shell layout, `/` (Overview), `/signed-out`, not-found page.
- Partial (title and "not built yet" text only): `/accounts`, `/prop-firms`, `/finances`, `/calendar`, `/journal`,
  `/analytics`, `/strategies`, `/reports`, `/certificates`, `/imports`, `/settings`.
- These come from `src/app/(workspace)/[...slug]/page.tsx`. Remove a section's entry there when adding its route.

## Fixtures and state

- Synthetic fixtures: `src/lib/fixtures/`. Types: `src/lib/domain/types.ts`.
- Financial logic: `src/lib/finance/`. `overview.ts` derives every Overview figure from one type, account and period.
- View state: `src/state/ui-store.ts`. Records: `src/state/workspace-store.ts`.
- Browser storage adapter: `src/lib/storage/workspace-repository.ts`.
- Link helpers: `src/state/use-open.ts` targets detail routes that do not exist yet
  (`/accounts/[accountId]`, `/calendar/[date]`, `/journal/[tradeId]`, `/strategies/[strategyId]`).

## Validation (2026-12-19)

- Typecheck, ESLint and production build: pass.
- `tests/unit`: 7 of 7 pass. `tests/e2e/overview.spec.ts`: 4 of 4 pass. `tests/e2e/foundation.spec.ts`: 4 of 4 pass in Chrome (navigation, theme, collapse, profile
  menu, mobile navigation, no console errors, no external requests).
- Overview compared with V13 in Chrome at 1440x900 and 390x844, light and dark, both finance types: element positions and
  styles match, with 0 to 26 differing pixels per full page. Text and charts match in all 63 combinations of finance type,
  account, period and calendar mode (Trading P&L, Cash flow, Both).
- Sidebar and top bar measured against V13 at 1440x900 in light, dark and collapsed dark: positions, sizes, text colors
  and backgrounds match. The open profile menu sits 0.6px higher.
- Not done: full visual regression (P1-P2I). `pixelmatch` and `pngjs` are installed for it but unused.

## Known issues

- The CSS minifier moves a `font` shorthand after `font-variant-*` in the same rule, which resets it. `shell.css` restates
  `tabular-nums` for this reason.
- Overview links to accounts, calendar days, Finances and Reports lead to pages that are not built yet.
- Run Vitest from a path with an uppercase drive letter (`C:\...`). With `c:\...` it reports "failed to find the current
  suite".
- The server commit `db1b2f3` and its foundation docs are not in this clone. Merge them with this branch later.

## Remaining tasks

P1-P2C to P1-P2I, in the order listed in `docs/ROADMAP.md`.

## Exact next task

P1-P2C, Accounts and Account Connections, only after owner authorization.
