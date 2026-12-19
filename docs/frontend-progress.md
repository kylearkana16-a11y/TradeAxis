# Frontend Progress

- **Phase:** P1-P2H, Profile and Settings. Complete, awaiting owner review. P1-P2D, P1-P2E, P1-P2F and P1-P2G are approved with the deferred issues below.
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
- `certificates/`: Certificates page view, upload form
- `reports/`: Reports page view, report body
- `imports/`: Imports page view, import review
- `settings/`: Settings page view, profile settings
- `strategies/`: strategy list, strategy form, full-page strategy overview, calendar, rules

Checked against V13 in a browser: `layout/`, buttons, native select, page header, panel head, badges, metrics, data table,
chart panel, line charts, cash bar chart, activity calendar, tabs, trade and ledger tables, page filters and form fields. The rest typecheck but have not been rendered yet; check
them against V13 in the phase that first uses them.

## Routes

- Complete: app shell layout, `/` (Overview), `/accounts`, `/accounts/[accountId]` (section in `?tab=`),
  `/accounts/connections`, `/prop-firms`, `/finances`,
  `/calendar`, `/calendar/[date]` (account in `?scope=`), `/journal`, `/journal/[tradeId]`, `/analytics`,
  `/strategies`, `/strategies/[strategyId]` (`?scope=`, `?account=`, `?tab=`, `?date=`), `/certificates`, `/reports`, `/imports`,
  `/settings` (section in `?tab=`), `/signed-out`, not-found page.
- `src/app/(workspace)/[...slug]/page.tsx` shows the not-found page inside the app shell for unknown addresses.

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
- Profile clean-up and photo checks: `src/lib/profile.ts`. File content checks: `matchesType` in `src/lib/files.ts`.
- Demo sign-out: `setDemoSignedOut` in `src/state/ui-store.ts`. A browser-local flag sends every page to `/signed-out` until
  "Return to preview". It is not authentication and protects nothing; saved records stay. Replace it when Supabase Auth is added.
- Certificate validation and filters: `src/lib/certificates.ts`.
- Report figures, masking and CSV: `src/lib/reports.ts`. `src/lib/report-document.ts` wraps the preview's own markup for the
  HTML export and the print window, so all three always match.
- CSV parsing, mapping, row review and duplicate rules: `src/lib/imports.ts`. Imported trades are stored under `trades`, carry a
  `ticket`, start Unassigned and join the fixtures in `useWorkspace`, so every page counts them. `fees` is null when the file has none.
- `unsaved` in the workspace store lists record kinds whose last change did not fit in browser storage.
- Journal search and screenshot checks: `src/lib/journal.ts`. Calendar and daily figures come from `src/lib/finance/activity.ts`.
- View state: `src/state/ui-store.ts`. Records: `src/state/workspace-store.ts`.
- Browser storage adapter: `src/lib/storage/workspace-repository.ts`.
- Link helpers: `src/state/use-open.ts`.

## Validation (2026-12-20)

- Typecheck, ESLint and production build: pass.
- `tests/unit`: 42 of 42 pass. P1-P2H ran these `tests/e2e` files in Chrome: `profile-settings` 6 of 6, `foundation` 4 of 4 and
  `certificates-reports-imports` 9 of 9. Earlier phases: `certificates-reports-imports` 9 of 9, `calendar-journal` 10 of 10,
  `analytics-strategies` 7 of 7, `accounts` 8 of 8, `finances` 6 of 6, `overview` 4 of 4 and `foundation` 4 of 4 pass.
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
- Certificates and Reports compared with V13 in Chrome at 1440x900 and 390x844, light and dark (7 states each, including the upload
  form, saved files, image preview and a strategy report), with the footer and added type filter hidden: 0 differing pixels.
  The Imports four-step card matches apart from its notice text. The added import steps have no V13 reference; checked by eye.
- Settings (all three sections, plus a saved profile with a photo) and the signed-out page compared with V13 in Chrome at 1440x900
  and 390x844, light and dark (5 states each), with the footer hidden: 0 differing pixels. Text, positions and
  sizes match.
- Sidebar and top bar measured against V13 at 1440x900 in light, dark and collapsed dark: positions, sizes, text colors
  and backgrounds match. The open profile menu sits 0.6px higher.
- Not done: full visual regression (P1-P2I). `pixelmatch` and `pngjs` are installed for it but unused.

## Known issues

- The CSS minifier moves a `font` shorthand after `font-variant-*` in the same rule, which resets it. `shell.css` restates
  `tabular-nums` for this reason.
- Realized R always reads N/A: trades carry no initial risk, and it is never estimated.
- Deferred from P1-P2F: a saved strategy reference image cannot be removed, and a strategy cannot be archived. V13 has neither.
- Temporary file storage: certificates, screenshots and imported trades share about 5 MB of browser storage. Files are base64
  encoded, so a 3 MB certificate needs about 4 MB. A change that does not fit lasts for the session only; the page says so.
- Deferred from P1-P2G, MT5 CSV limitations: imports accept net P&L after costs. MT5 statements that list profit, commission and swap separately need a net column first.
- Deferred from P1-P2G, imported trade corrections: imported trades cannot be removed or edited in the preview.
- Deferred from P1-P2G, saved PDF verification: the PDF saved from the report print window has not been checked.
- Deferred from P1-P2E, screenshot storage: browser storage holds about 5 MB in total, so large screenshots may last for the session only. The page says so when it happens.
- "Average win" for the Phase 1 account reads $208.34; V13 shows $208.33. The exact average is $208.335 and V13 loses the
  half cent to floating-point drift.
- The same half-cent drift changes "Average win" or "Average loss" by 1 cent on some strategy views (e.g. SNR, all time: −$75.42;
  V13 shows −$75.41).
- Deferred from P1-P2D: as in V13, a pending payout cannot be marked received. Recording the received payout leaves the pending entry listed; it is
  never counted as received cash.
- Intended differences from V13: "V2"/"V7" removed from footers, "this HTML" reads "this preview", and "Manage
  connections" opens Account Connections directly instead of through Settings.
- Intended differences on Analytics: instrument and strategy filters, advanced statistics, and account, instrument and monthly
  breakdowns are added by owner request, using V13 panels. The cash chart omits clipped label fragments that V13 draws at both ends.
- Intended differences on Certificates: an evidence type filter, an "Open PDF" button, saved notes in the preview, and a check that
  the file content matches its type.
- Intended differences on Settings: a photo change keeps unsaved form text unsaved (V13 saves it too), photo content is checked,
  text fields have length limits, and demo sign-out survives a reload. As in V13, workspace name, currency and timezone are fixed.
- Intended difference on Reports: a login of four digits or fewer is masked completely.
- Intended differences on Imports: V13 shows only the four-step card. Statement choice, mapping, review and confirmation are added
  with V13 panels.
- The strategy calendar reads "1 trade"; V13 shows "1 trades".
- Run Vitest from a path with an uppercase drive letter (`C:\...`). With `c:\...` it reports "failed to find the current
  suite".
- The server commit `db1b2f3` and its foundation docs are not in this clone. Merge them with this branch later.

## Remaining tasks

P1-P2I, as listed in `docs/ROADMAP.md`.

## Exact next task

P1-P2I, Final visual verification, only after owner authorization.
