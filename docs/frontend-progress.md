# Frontend Progress

- **Phase:** P1-P2K, integrated analytics, finances, calendar and reporting. Complete and released to `main` in P1-FR; see the checkpoint list below.
- **Branch:** `feat/shadcn-modernization`, from `main` at `7ddc5ac`, merged through pull request #1.
- **Reference:** `docs/design/TradeAxis_UI_Preview_V16.html` (do not edit). The owner's P1-P2J.2 brief takes precedence on sizes.

## Modernization (P1-P2J)

- `src/app/v16.css` holds the V16 tokens, typography and shell rules, layered over `v13.css`. Every page inherits its colors and font.
- `ui/` holds the shadcn/ui primitives: card, button, badge, input (with textarea, label and checkbox), field, native select, toggle, table,
  dialog, dropdown menu, tooltip and chart. `muted` and `accent` already mean secondary text and chart ink here, so fills use `subtle`.
- `ui/glyph.tsx` shows a Lucide icon for a symbol such as "+" or "›" and keeps the symbol in the accessible name.
- Every page uses `Card`, `PanelHead`, `Metric`/`MetricGrid`, `DataTable`, `Tabs` and `NativeSelect`. The `panel` class stays as a hook only.
- Sizes: sidebar 224px, top bar 56px, page padding 24px, 12px between metrics, 16px between cards, 20px inside cards (16px on mobile),
  metric values 28px/600 (21px on small screens), metric labels 13px.
- All charts are Recharts. `TrendChart` draws every line and area, `CashBarChart` the cash bars; the canvas charts are removed.
  Cash bars use three greys (`--chart-1` to `--chart-3`) and expenses run below zero. Equity is a dashed line.
- `OutcomeBar` on Analytics shows wins, losses and break-evens from the existing trade statistics.
- Dark is the default theme. A saved choice (`tradeaxis.theme`) always wins and is applied before first paint.
- `NativeSelect` applies a choice made before hydration once it mounts; React sends no event for it.
- Browser tests use `open` and `hydrated` from `tests/e2e/hydrated.ts`, which wait for `data-hydrated` on `<html>`, set by the app shell.
- Selects stay native for keyboard and mobile pickers; date fields stay native too.
- Wide tables and the section tabs scroll inside their own container on small screens.

## Owner corrections (P1-P2J.4)

- Overview stacks Accounts above the Trading Calendar, both at full width and 16px apart.
- `calendar/trading-calendar.tsx` is the month view of every trading calendar. `ActivityCalendar` (Overview, Calendar, account) and
  `StrategyCalendar` supply its days and summary. Day buttons speak the exact result.
- Phone cells round daily dollars to whole amounts and say so under the grid; summaries and daily pages stay exact.
- `resultDisplay` (`tradeaxis.calendar-result`) is the saved choice of dollars, realized R or both. Cash flow is always in dollars.
- `lib/finance/r-multiple.ts`: realized R is net P&L divided by the initial risk entered on the trade page. Trades without a risk are left
  out and the coverage is shown. Planned ratios are never added up. Owner risk is stored under `tradeRisks`.
- `ThemeToggle` is a Sun/Moon segmented control and shares its state with Settings.
- `ui/auto-scrollbars.tsx` draws the fading scrollbar for every scrollable area. Native scrolling stays; new panels need no wiring.
  `data-scrollbar="none"` opts a panel out.

## Account actions (P1-P2J.5)

- `accounts/account-actions.tsx` adds View, Edit and Delete to every account listing (Overview, Accounts, Prop Firms).
- Edits (`lib/accounts/edit-account.ts`) change identity, status, stage and size, never balances, records or the prop/live type.
  Corrections to sample accounts are stored under `accountEdits`; owner-added accounts are edited in place.
- Superseded by P1-P2J.6: deletion was first limited to accounts without linked records.
- `ui/alert-dialog.tsx` is the shadcn/ui Alert Dialog. `useReturnFocus` returns focus to the control that opened a dialog.

## Archive and permanent deletion (P1-P2J.6)

- Archive (`setArchived`, stored under `archived`) only dates the account. Every total still counts it. It leaves the active lists and the
  selectors for new work, stays selectable in filters as "(archived)", and is listed and restored on Accounts > Archived.
- Deletion needs the exact phrase `DELETE <account name>` (`common/confirm-phrase-form.tsx`) and shows the record counts. `deleteAccount`
  counts again from storage and stops when they changed. `cascadeDelete` (`lib/accounts/delete-account.ts`) is the policy: trades with
  journal, risk and tag, financial records, settlements, certificates and the strategy plan go; strategies, other accounts and general
  expenses stay (an expense only loses its link). `deletedAccounts` keeps sample accounts from returning after a reload.

## P1-P2K checkpoints

Metric definitions, data contracts and the integration map: `docs/analytics/`.

| Phase | Commit | Validation |
| --- | --- | --- |
| P1-P2J.6 | `1fffd4d` | Typecheck, lint, 59 unit tests, 18 browser tests (accounts, account actions) |
| P1-P2K.1 | `1b013c1` | Typecheck, lint, 70 unit tests. No page changed |
| P1-P2K.2 | `5efafee` | Typecheck, lint, 78 unit tests, 32 browser tests (finances, account actions, calendar, journal) |
| P1-P2K.3 | `4bb0995` | Typecheck, lint, 84 unit tests, 55 browser tests (overview, account actions, accounts, finances, calendar, reports) |
| P1-P2K.4 | `10ac71a` | Typecheck, lint, 88 unit tests, 44 browser tests (calendar display, calendar and journal, overview, strategies, accounts) |
| P1-P2K.5 | `a6b2409` | Typecheck, lint, 89 unit tests, 29 browser tests (accounts, calendar display, account actions) |
| P1-P2K.6 | `5c6ee08` | Typecheck, lint, 94 unit tests, 29 browser tests (accounts, calendar and journal, analytics) |
| P1-P2K.7 | `956b8b8` | Typecheck, lint, 99 unit tests, 22 browser tests (analytics, strategies, calendar and journal) |
| P1-P2K.8 | `13eae9a` | Typecheck, lint, 108 unit tests, 35 browser tests (goals and forecast, account actions, accounts, analytics) |
| P1-P2K.9 | `141c391` | Typecheck, lint, 113 unit tests, browser tests for monthly analytics, overview, calendar, journal and foundation |
| P1-P2K.10 | `039613d` | Typecheck, lint, 121 unit tests, 32 browser tests (reports, certificates, imports, overview, analytics), PDFs on A4 and Letter |
| P1-P2K.11 | see log | Typecheck, lint, 121 unit tests, production build, all 105 browser tests, 248 views at four sizes in both themes, PDFs on A4 and Letter |
| P1-P2K.12 | `feaa9e2` | Typecheck, lint, 133 unit tests, production build, 55 browser tests (calendar display, overview, monthly, analytics, strategies, journal, accounts) |
| P1-P2K.13 | `e2fd70b` | Typecheck, lint, 136 unit tests, production build, all 116 browser tests (every page at ten sizes in both themes), timings below |
| P1-P2K.14 | `7231399` | Typecheck, lint, 139 unit tests, production build, 86 browser tests in the affected specs, 25 repeats of the chart click and bar tests without retries |
| P1-P2K.15 | `3b7e5be` | Typecheck, lint, 146 unit tests, production build, browser suite 122 of 123 (the one failure, a slow Finances to Overview navigation under two workers, passed on rerun) plus one new test, 112 views at seven sizes in both themes |
| P1-P2K.16 | `1871ac6` | Typecheck, lint, 146 unit tests, production build, all 127 browser tests with one worker, 75 of 75 repeats of the three tests that had failed. With two workers two full runs had one failure each, see below |
| P1-P2K.17 | `ddba645` | Typecheck, lint, 146 unit tests, production build, browser suite 139 of 139 with one worker (12 new). An earlier run had 137: a lost "Strategy saved" notice, fixed, and a wrong new test |
| P1-FR | PR #1 | Release of `ddba645` to `main`. No CI exists, so run locally: typecheck, lint, unit tests, production build, browser suite 139 of 139 with one worker |

### Prefetching and loading states (P1-P2K.17)

- `state/navigation.tsx`: `useNavigate` opens a page and names it as pending in the same event, with React's optimistic state. The value goes in
  the commit that shows the new page. The breadcrumb and the sidebar follow it at once, and `layout/page-skeleton.tsx` shows the destination's
  layout. The old page stays underneath, hidden and inert, so the browser still restores its scroll position on Back.
- Prefetching: resting 80 ms on a row, day, month or button, or focusing it, fetches that page (about 2.5 KB and its scripts). One timer serves
  the app, so crossing a table asks for nothing, and a fetched page is not asked for again. The answer holds an id and no records, so a changed
  record cannot be stale.
- Two seconds after loading, the shell asks once for the route of the five detail pages (10 requests, about 8 KB). Without it the first page of a
  kind needs two answers in a row, and a click during a prefetch was slower than before (Strategy 878 against 624 ms).
- Previous and next day or month change the address in place, without the server. Quick clicks add up.
- Timings on the production build, median, pointer resting 250 ms before the click, before > after, in ms. "First" is one opening after loading:

| Opening | First, 400 ms server | Repeated, 400 ms server | Repeated, local server | Repeated, local, 4x slower processor |
| --- | --- | --- | --- | --- |
| Account | 785 > 657 | 555 > 304 | 130 > 145 | 526 > 415 |
| Strategy | 641 > 442 | 519 > 334 | 114 > 97 | 397 > 358 |
| Trade | 493 > 297 | 450 > 235 | 34 > 53 | 102 > 129 |
| Day | 489 > 341 | 450 > 271 | 51 > 43 | 98 > 101 |
| Month | 503 > 332 | 484 > 282 | 71 > 106 | 234 > 335 |
| Accounts (sidebar) | 106 > 110 | 49 > 51 | 50 > 64 | 136 > 202 |
| Overview (sidebar) | 221 > 149 | 112 > 117 | 108 > 124 | 341 > 376 |

- First sign of a detail page: before, only the finished page. Now 6 to 33 ms, and 29 to 107 ms with the 4x slower processor.
- The cost: where nothing has to be fetched, drawing the skeleton takes one or two frames, more on a slow processor. Two choices keep it small. The old
  page is hidden with `visibility`, not opacity, and the pulse starts after half a second: its frames had doubled the time of the new page.
- Requests after loading the Overview: 21 before, 31 now. Heap there 12.3 MB in both; Journal 7.9 against 8.9 MB, Calendar 7.4 against 8.3 MB.
- One calendar day took 7 s at 4x during development, before the route requests were added. Its cause was not found and it did not come back.
- Journal once kept its skeleton for more than 5 s in a repeated test, with the PC at 100% CPU and 700 MB free. 61 further openings on
  the new and the old build all finished: at most 0.6 s (old 1.1 s), and 3.2 s at 4x (old 1.8 s). Cause not proven.

### Navigation stability (P1-P2K.16)

- The K.15 test itself passed 25 of 25 unchanged, but the same failure came back once on another route: Accounts to an account page stayed on
  Accounts for over 5 s, as the second test of a full run with two workers. No application code was changed.
- Cause: Next.js keeps the old page until the server has delivered the new one. With a freshly started server and two browsers loading at once, that
  click took 3.5 s, of which 0.5 s was browser work; with a warm server 0.8 to 1.2 s. That the overloaded computer stretches this past 5 s is
  inferred: no run over 5 s was caught with timings.
- Run the browser suite with the one worker of `playwright.config.ts`. Two workers gave three single failures in three tests (K.15 included) and
  were no faster (10.0 against 9.6 minutes). Five navigation and chart scenarios, one at two processor speeds, also passed 150 of 150 with two workers.
- The test does not go from Finances to Overview directly. It clicks Prop Firms, whose check already passed on the Finances page (same totals), and then
  Overview while the first page was still opening. The check now waits for the Prop Firms heading.
- What the failure shows: the page still answered, but stayed on Finances. Holding back the Overview's data or scripts gives the same picture:
  Next.js keeps the old page until the new one has arrived. The main thread was not blocked.
- Ruled out by measurement: main-thread work (4x slower processor: 1.2 s at most once loaded, 2.3 s for the first visit), memory (heap 16 to 43 MB),
  store changes, timers and scrolling during the navigation, and a rebuild during the K.15 run.
- This computer runs short under browser tests: 0.6 to 0.8 GB of 7.7 GB free, up to 9,700 pages/s. With tracing on and two workers, page loads
  took 6 s and tests reached their 30 s limit, while the same navigation still took 1.0 to 1.5 s.
- After loading, the sidebar prefetches every page, about 24 data requests and 19 scripts. A click right after loading took 0.3 to 0.9 s longer.
  Kept: once loaded, the sidebar pages open without the network.
- One of the failures with two workers: a dialog test read the fading scrollbar at 350 ms at the latest, although it allows 600 ms. It now
  looks every 50 ms. The limit and the expected value are unchanged. It still failed 1 of 25 with two
  workers and passed 25 of 25 with one.

### Calculations, calendar and monthly charts (P1-P2K.15)

- Realized R was added up correctly. The odd sample days follow from their records: 7 December has +3R on $83.33 and −1R on $83.33, $83.33 and
  $55, so +$28.34 and 0R. On 15 December the $183 winner has no initial risk, so +$99.67 and −1R. No record was changed.
- One defect: 0.0001R read "0R" in green. `toneOf` now treats a figure that rounds to 0.00 as neutral.
- Each calendar display shows only its own figures, see `docs/analytics/metric-definitions.md`. Cash flow is now one figure, the same as in
  Monthly Analytics. Its parts and pending payouts are on the day page.
- Monthly charts: no closing-month description, visible month list or "Open month" button. Keyboards get the last two while they have the focus.
- The blank chart of the owner's screenshot was not reproduced, on the development server or in production. What set this chart apart was its
  K.14 deferral: during hydration `useDeferredValue` runs at idle priority. In a bare React page kept busy for 4 s it drew after 4.0 s, a timer
  after 0.08 s. In the app both drew in about 0.2 s. The timer replaced it, without a measurable cost in navigation time.

### Metric closeout (P1-P2K.14)

- Profit retention replaces "Profit Margin" on the Performance chart. It is in Monthly Analytics, account and strategy statistics, month details and
  the trading reports. Financial profit margin is in Monthly Analytics and the financial and prop firm reports. Definitions: `docs/analytics/metric-definitions.md`.
- A single prop account now has a financial profit margin from its own payouts. Before, only all and prop finances had one.
- The monthly chart click had two defects. A mouse click counted as a tap where the main pointer is a touch screen. And Recharts replaces the
  bars when it redraws, so a redraw while the button was down lost the click. Both have browser tests. The original miss did not recur in 38
  tries on the old code, so the second cause is the likely one, not a proven one.
- The monthly chart is drawn just after the rest of the page (`defer` on `ChartContainer`). Same warm navigation at 4x, medians in ms:

| Page | Before (ready / longest task) | After |
| --- | --- | --- |
| Overview | 439 / 249 | 191 / 91 |
| Analytics, code not changed | 392 / 234 | 278 / 171 |

- Analytics shows how much the PC itself varied between the runs, so roughly 30% of the Overview gain is not from this change. Both Analytics
  charts are above the fold on a desktop, so they are not deferred.

### Navigation performance (P1-P2K.13)

Median milliseconds from the click, in headless Chrome on the owner's PC. "Response" is the first visible change, "done" the finished page.
Before the change nothing was visible until the page was done. "4x" slows the processor four times, as a rough stand-in for a phone.

| Step | Production before | Production after (response / done) | 4x before | 4x after | Dev server before | Dev server after |
| --- | --- | --- | --- | --- | --- | --- |
| Warm Overview > Accounts | 91 | 14 / 34 | 336 | 157 | 568 | 251 |
| Warm Accounts > Overview | 124 | 12 / 70 | 467 | 372 | 752 | 392 |
| Warm Overview > Analytics | 173 | 12 / 81 | 556 | 364 | 672 | 440 |
| Warm Analytics > Journal | 103 | 13 / 49 | 441 | 247 | 520 | 261 |
| Finance dropdown | 83 | 42 | 291 | 204 | 442 | 198 |
| Account filter | 75 | 39 | 269 | 193 | 296 | 143 |
| Performance chart tab | 76 | 22 | 206 | 114 | 225 | 73 |
| Theme switch | 65 | 32 | 233 | 127 | 201 | 32 |

- Every target is met in production. At 4x, opening Overview and Analytics takes over 300 ms and the finance dropdown just over 200 ms: each
  draws all its charts and the calendar at once. The dev server is slower because React and Next.js run unoptimized there, so judge speed on `npm run build`.
- Causes fixed: the page being left was drawn again on each click, each component merged the records itself, formatters were created per call,
  and nothing marked the pressed link.
- Scripts, raw numbers and screenshots: `artifacts/p1-p2k12-13/` (local, ignored by Git).

### Where P1-P2K lives

- `charts/monthly-chart.tsx` is the one monthly chart. A click opens a month; on touch the first tap selects it and the second opens it. The
  Month list and the button beside it do the same from the keyboard.
- `useUi("key", ...)` draws a component again only when one of the named values changes. Never subscribe to the whole store.
- `useWorkspace` and `getWorkspace` share one merged workspace, rebuilt only when its records change.
- Number and date formatters are created once, in `lib/format.ts` and `lib/dates.ts`.
- `lib/analytics/` holds the trading calculations and `lib/finance/summary.ts` the cash totals. Pages only format their results.
- `lib/report-builder.ts` makes every report except Portfolio Performance as one table model for the page, HTML, PDF and CSV.
- `charts/category-bar-chart.tsx` is the one category bar chart. Recharts draws tick labels in a layer of their own, so style
  `.recharts-xAxis-tick-labels`, not the axis.
- Unavailable without a broker or an approved model: historical equity and margin, open positions, pending orders and exposure, MAE and MFE,
  risk of ruin, financial profit margin of live trading. They read unavailable with their reason and are never estimated.

## Architecture

Next.js 16 App Router, React 19, TypeScript, Tailwind 4, Radix primitives styled in the shadcn/ui pattern.

- `src/app/v13.css` is the V13 stylesheet, extracted in its original cascade order. Reuse its class names.
- `src/app/shell.css` holds the few adaptations. `globals.css` maps V13 tokens to Tailwind. Preflight is off on purpose.
- Links that look like buttons use `ButtonLink` or the `btn` class.

## Completed components (`src/components`)

- `layout/`: app shell, sidebar, profile menu, top bar, navigation icons
- `ui/`: see Modernization
- `common/`: page header, panels, badges, tabs, metrics, data table, trade, ledger and performance tables, trade statistics, filters
- `charts/`: trend, cumulative USD and cash bar charts, outcome bar, chart panel
- `calendar/`: trading calendar, activity calendar, Calendar page view, daily overview
- `journal/`: Journal page view, trade details, trade screenshots
- `overview/`: Overview page view
- `accounts/`: account list, row actions, edit form, delete dialog, account details, performance chart and statistics, strategy assignments, connections, add-connection form
- `prop-firms/`: Prop Firms page view
- `finances/`: Finances page view, financial record form, payout settlement form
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
- Payout settlement: `src/lib/finance/settlement.ts`. Settlements are stored beside the cash records, keyed by the pending payout's id, and
  applied once in `useWorkspace`, so every page sees one received payout dated on receipt, with `pendingSince`. The pending entry is never
  edited. A received payout already in the ledger (same account and amount) is linked instead of counted again.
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
- `tests/unit`: 58 of 58 pass. `tests/e2e`, full suite in Chrome on the final build: 77 of 77 pass (P1-P2J.5).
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
- P1-P2I: Finances (ledger, pending section without its added action column, entry form), account finances, strategy edit form and strategy
  rules compared with V13 at 1440x900 and 390x844, light and dark (24 comparisons): 0 differing pixels in 23, 3 in the other (account
  finances, desktop, dark). Unchanged pages rely on the results above.
- P1-P2I control audit: 427 button clicks across 23 routes, no dead controls, no placeholder text and no console errors. The final browser
  tests open every route in both themes at 1440, 768 and 390 px and follow every internal link.
- P1-P2I saved PDF: the report's print window saved as PDF by Chrome's print engine, on Letter and A4, with all 48 trades and two
  certificates. All text present, table headers repeat, no row is split or clipped, logins are masked. Fixed: the monthly bars printed blank.
  Chrome's own "Save as PDF" dialog was not operated; its margin and header settings can change the page count.
- Final screenshots and PDFs: `artifacts/p1-p2i/` (local, ignored by Git).

- P1-P2J.2: all 21 page states opened in Chrome at 1440, 768 and 390 px in light, and 1440 and 390 px in dark, with no page overflow or
  clipped text. The V13 pixel comparisons above describe the earlier design. Screenshots: `artifacts/p1-p2j2/` (local, ignored by Git).
- P1-P2J.3: 21 page states opened in Chrome at 1920x1080, 1440x900, 768x1024 and 390x844, light and dark (168 captures), plus forms,
  mobile navigation and the profile menu. No page overflow, console errors, text under 4.5:1 contrast, unnamed controls or money without
  tabular numerals. The first 60 Tab stops on Overview show a focus ring. Screenshots: `artifacts/p1-p2j3/` (local, ignored by Git).
- P1-P2J.3: the intermittent "portfolio report links" test was an app defect. React marks elements 240 to 450 ms before hydration commits, and
  a select changed in that window showed the choice but ignored it. Fixed in `NativeSelect`. The new browser test fails without the fix;
  with it, that test and the report test passed 25 of 25 repeats each.
- P1-P2J.4 and P1-P2J.5: Overview, Calendar (dollars, R, both), account, strategy and trade pages, account lists, edit and delete dialogs
  captured at 1440x900 and 390x844, light and dark. Browser tests check equal, unclipped calendar cells at 1440, 768 and 390 px, scrollbar
  fading and dragging, and the deletion safeguards. Screenshots: `artifacts/p1-p2j4/` and `artifacts/p1-p2j5/` (local, ignored by Git).

## Known issues

- A page opens only when its data and scripts have arrived; its skeleton shows until then (P1-P2K.17). A click without a rest on the link, such as
  a tap, still waits for one server answer, and for two in the first seconds after loading.
- Browser Back and Forward show no skeleton. Pages visited since loading come from memory; after a reload they can wait for the server.
- Button clicks made before hydration commits (under half a second after load here) are still ignored, as on any server-rendered React page.
- Calendar amounts are 10.5px on phones, so that they fit seven columns. Open lists of native selects keep the system scrollbar.
- The CSS minifier moves a `font` shorthand after `font-variant-*` in the same rule, which resets it. `shell.css` restates
  `tabular-nums` for this reason.
- Realized R covers only trades with an initial risk. A few sample trades have none on purpose, so partial coverage stays visible.
- Strategies cannot be archived or deleted; V13 has neither. Recommendation: `docs/strategy-lifecycle.md`.
- A settlement cannot be undone or edited in the preview.
- Temporary file storage: certificates, screenshots and imported trades share about 5 MB of browser storage. Files are base64
  encoded, so a 3 MB certificate needs about 4 MB. A change that does not fit lasts for the session only; the page says so.
- Deferred from P1-P2G, MT5 CSV limitations: imports accept net P&L after costs. MT5 statements that list profit, commission and swap separately need a net column first.
- Deferred from P1-P2G, imported trade corrections: imported trades cannot be removed or edited in the preview.
- Deferred from P1-P2E, screenshot storage: browser storage holds about 5 MB in total, so large screenshots may last for the session only. The page says so when it happens.
- "Average win" for the Phase 1 account reads $208.34; V13 shows $208.33. The exact average is $208.335 and V13 loses the
  half cent to floating-point drift.
- The same half-cent drift changes "Average win" or "Average loss" by 1 cent on some strategy views (e.g. SNR, all time: −$75.42;
  V13 shows −$75.41).
- Intended differences from V13: "V2"/"V7" removed from footers, "this HTML" reads "this preview", and "Manage
  connections" opens Account Connections directly instead of through Settings.
- Intended differences on Finances: pending payouts have a "Mark received" action and form, settled payouts show their pending date, and
  entering a received payout that matches a pending one asks for confirmation.
- Intended difference on Strategies: the edit form lists saved reference images with a remove button. Removal applies on save.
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

## Frontend readiness

The owner approved the frontend for release (P1-FR). It is a browser-only preview on synthetic data, not a production release. Deferred to the backend:

- Permanent private file storage.
- MT5 CSV compatibility.
- Imported trade correction and audit history.
- Financial rounding policy (the 1-cent differences above).
- Repository reconciliation with `db1b2f3`.
- Production authentication and persistence.

## Exact next task

None authorized. The frontend is released. Backend work starts only when the owner authorizes it; its requirements are in
`docs/analytics/data-contracts.md`.
