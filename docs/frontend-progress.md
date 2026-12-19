# Frontend Progress

- **Phase:** P1-P2F, Analytics and Strategies. Complete, awaiting owner review. P1-P2D and P1-P2E are approved with the deferred issues below.
- **Branch:** `feat/v13-frontend`, local only.
- **Reference:** `docs/design/TradeAxis_UI_Preview_V13.html` (do not edit).

## Architecture

Next.js 16 App Router, React 19, TypeScript, Tailwind 4, Radix primitives styled in the shadcn/ui pattern.

- `src/app/v13.css` is the V13 stylesheet, extracted in its original cascade order. Reuse its class names.
- `src/app/shell.css` holds the few adaptations. `globals.css` maps V13 tokens to Tailwind. Preflight is off on purpose.
- Links that look like buttons use `ButtonLink` or the `btn` class.

## Completed components (`src/components`)

- `layout/`: app shell, sidebar, profile menu, top bar, navigation icons
- `ui/`: button, native select, dialogs, form fields, checkbox grid
- `common/`: page header, panels, badges, tabs, metrics, data table, trade, ledger and performance tables, trade statistics, filters
- `charts/`: line, cumulative and cash bar charts, chart panel
- `calendar/`: month grid, activity calendar, Calendar page view, daily overview
- `journal/`: Journal page view, trade details, trade screenshots
- `overview/`: Overview page view
- `accounts/`: account list, account details, performance chart and statistics, strategy assignments, connections, add-connection form
- `prop-firms/`: Prop Firms page view
- `finances/`: Finances page view, financial record form
- `analytics/`: Analytics page view
- `strategies/`: strategy list, strategy form, full-page strategy overview, calendar, rules

Checked against V13 in a browser: `layout/`, buttons, native select, page header, panel head, badges, metrics, data table,
chart panel, line charts, cash bar chart, activity calendar, tabs, trade and ledger tables, page filters and form fields. The rest typecheck but have not been rendered yet; check
them against V13 in the phase that first uses them.

## Routes

- Complete: app shell layout, `/` (Overview), `/accounts`, `/accounts/[accountId]` (section in `?tab=`),
  `/accounts/connections`, `/prop-firms`, `/finances`,
  `/calendar`, `/calendar/[date]` (account in `?scope=`), `/journal`, `/journal/[tradeId]`, `/analytics`,
  `/strategies`, `/strategies/[strategyId]` (`?scope=`, `?account=`, `?tab=`, `?date=`), `/signed-out`, not-found page.
- Partial (title and "not built yet" text only):
  `/reports`, `/certificates`, `/imports`, `/settings`.
- These come from `src/app/(workspace)/[...slug]/page.tsx`. Remove a section's entry there when adding its route.

## Fixtures and state

- Synthetic fixtures: `src/lib/fixtures/`. Types: `src/lib/domain/types.ts`.
- Financial logic: `src/lib/finance/`. `overview.ts` derives every Overview figure from one type, account and period.
  `account.ts` does the same for one account and shapes its performance charts.
- Financial records: `src/lib/finance/records.ts` holds the record types per account type, validates entries and assigns each
  record to one ledger section. Every page derives its totals from the same records, so nothing is counted twice.
- Account setup validation: `src/lib/accounts/manual-account.ts`. It builds an unconnected account and its cash records.
- Analytics filters and breakdowns: `src/lib/finance/analytics.ts`. Strategy attribution: `src/lib/finance/attribution.ts`.
  Win rate, profit factor and expectancy come only from `tradeStats` in `trading.ts`, on every page.
- Strategy name rules and limits: `src/lib/strategies.ts`. Shared image reading: `readImages` in `src/lib/files.ts`.
- Journal search and screenshot checks: `src/lib/journal.ts`. Calendar and daily figures come from `src/lib/finance/activity.ts`.
- View state: `src/state/ui-store.ts`. Records: `src/state/workspace-store.ts`.
- Browser storage adapter: `src/lib/storage/workspace-repository.ts`.
- Link helpers: `src/state/use-open.ts`.

## Validation (2026-12-20)

- Typecheck, ESLint and production build: pass.
- `tests/unit`: 29 of 29 pass. `tests/e2e/analytics-strategies.spec.ts`: 7 of 7 pass. `tests/e2e/calendar-journal.spec.ts`: 10 of 10 pass.
- P1-P2F did not rerun `finances.spec.ts` or `overview.spec.ts`; their counts are from earlier phases. `tests/e2e/finances.spec.ts`: 6 of 6 pass. `tests/e2e/accounts.spec.ts`: 8 of 8 pass. `tests/e2e/overview.spec.ts`: 4 of 4 pass. `tests/e2e/foundation.spec.ts`: 4 of 4 pass in Chrome (navigation, theme, collapse, profile
  menu, mobile navigation, no console errors, no external requests).
- Overview compared with V13 in Chrome at 1440x900 and 390x844, light and dark, both finance types: element positions and
  styles match, with 0 to 26 differing pixels per full page. Text and charts match in all 63 combinations of finance type,
  account, period and calendar mode (Trading P&L, Cash flow, Both).
- Accounts, all account sections and Account Connections compared with V13 in Chrome at 1440x900 and 390x844, light and
  dark (17 states each): page sizes match, with 0 to 34 differing pixels per full page. Text and charts checked in all 60
  combinations of account, period and chart mode; the only difference is the 1-cent one listed below.
- Prop Firms and Finances compared with V13 in Chrome at 1440x900 and 390x844, light and dark (10 states each, including the
  entry form and a saved record): 0 differing pixels with the footer hidden. Text matches in all 108 combinations of period,
  account and ledger section.
- Calendar, daily overview, Journal and trade details compared with V13 in Chrome at 1440x900 and 390x844, light and dark
  (12 states each, including screenshots and the image viewer): 0 differing pixels with the footer hidden, apart from the
  "this preview" wording. Text matches in 264 states (active dates by account scope, every trade, calendar modes and months).
- Analytics and Strategies compared with V13 in Chrome at 1440x900 and 390x844, light and dark (10 states each, including the
  create and edit forms), with the footer removed: 0 differing pixels on every Strategies state. Analytics, compared without its
  added filters and panels, differs by 44 to 51 pixels, all in the cash chart labels described below. Text matches in 134 of 138
  filter states; the other 4 are the 1-cent rounding difference listed below.
- Sidebar and top bar measured against V13 at 1440x900 in light, dark and collapsed dark: positions, sizes, text colors
  and backgrounds match. The open profile menu sits 0.6px higher.
- Not done: full visual regression (P1-P2I). `pixelmatch` and `pngjs` are installed for it but unused.

## Known issues

- The CSS minifier moves a `font` shorthand after `font-variant-*` in the same rule, which resets it. `shell.css` restates
  `tabular-nums` for this reason.
- Links to Reports, including the strategy "Portfolio report" button, lead to a page that is not built yet.
- Realized R always reads N/A: trades carry no initial risk, and it is never estimated.
- As in V13, a strategy cannot be deleted and a saved reference image cannot be removed.
- Deferred from P1-P2E, screenshot storage: browser storage holds about 5 MB in total, so large screenshots may last for the session only. The page says so when it happens.
- "Average win" for the Phase 1 account reads $208.34; V13 shows $208.33. The exact average is $208.335 and V13 loses the
  half cent to floating-point drift.
- The same half-cent drift changes "Average win" or "Average loss" by 1 cent on some strategy views (e.g. SNR, all time: −$75.42;
  V13 shows −$75.41).
- Deferred from P1-P2D: full browser regression after the finance test correction.
- Deferred from P1-P2D: as in V13, a pending payout cannot be marked received. Recording the received payout leaves the pending entry listed; it is
  never counted as received cash.
- Intended differences from V13: "V2"/"V7" removed from footers, "this HTML" reads "this preview", and "Manage
  connections" opens Account Connections directly instead of through Settings.
- Intended differences on Analytics: instrument and strategy filters, advanced statistics, and account, instrument and monthly
  breakdowns are added by owner request, using V13 panels. The cash chart omits clipped label fragments that V13 draws at both ends.
- The strategy calendar reads "1 trade"; V13 shows "1 trades".
- Run Vitest from a path with an uppercase drive letter (`C:\...`). With `c:\...` it reports "failed to find the current
  suite".
- The server commit `db1b2f3` and its foundation docs are not in this clone. Merge them with this branch later.

## Remaining tasks

P1-P2G to P1-P2I, in the order listed in `docs/ROADMAP.md`.

## Exact next task

P1-P2G, Certificates, Reports and Imports, only after owner authorization.
