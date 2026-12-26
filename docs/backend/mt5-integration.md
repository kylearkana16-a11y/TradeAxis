# MT5 integration

Read-only, always. TradeAxis never places, changes or closes an order and never stores a trading password. No broker is connected in this phase.

## What counts as one trade

One MT5 position can have several deals: opening, adding, partial and final closing. Proposed rule: **one trade per closed position, on the
Asia/Manila day of its final close**.

- `net` = profit + commission + swap + fee over all its deals. MT5 reports costs as negative numbers; the frontend's `commission`, `swap` and
  `fees` are costs above zero, so the sign changes once, in the importer.
- `external_key` = `position:<ticket>`, so a file import and a later synchronization find the same trade.
- A partial close stays in `trade_deals` and is not counted until the position closes. The daily total can therefore differ from the broker's on
  such days, and the page must say so. Counting each closing deal instead would match those days but change win rate, trade count and R. The
  owner decides before P2G.
- Netting accounts can reverse a position (`INOUT` deals). They are refused with a clear message until tested with a real sample.

## Stage A: file import

Extends `src/lib/imports.ts`; the four-step page stays.

| Topic | Plan |
| --- | --- |
| Formats | The current single-table CSV, plus an MT5 history report saved as CSV. That report has several sections (positions, orders, deals) and repeated headers such as two "Time" columns, so it needs its own reader that maps by section and position |
| Net P&L | Mapped directly, or calculated from profit, commission, swap and fee. The preview shows which |
| Added fields | Open and close time, prices, lots, stop, target, commission, swap |
| Currency | Must match the account. No conversion |
| Time zone | The owner confirms the broker's zone (IANA name). Local time → UTC → Asia/Manila day. A time that daylight saving skips or repeats is flagged |
| Deposits, withdrawals | Balance deals become proposed `transfer` entries on a live account. On a prop account, or for a credit or unclear type, the owner classifies them |
| Matching cash | An existing manual entry with the same account, day and amount is shown as a possible duplicate, never merged silently |
| Numbers | Locale formats are detected and shown. An ambiguous number is refused |

Flow: upload → parse on the server → batch with rows and problems → preview → explicit confirmation → one transaction. Nothing reaches `trades`
or the ledger before confirmation. The server parses again; it does not trust rows sent by the browser.

**Idempotent by design:** unique `(account_id, external_key)` on trades and ledger entries, inserted with "on conflict do nothing". The same
file, an overlapping file and two simultaneous confirmations add each record once. A known ticket with different values is reported and the
recorded trade is kept, as today. Tickets are unique per account, not globally.

A file with deal numbers only cannot be matched to positions. It gets `deal:<ticket>` keys, and the server blocks mixing both kinds of key for one
account and period, because a later synchronization would otherwise count those trades twice.

**Corrections:** the source value stays in `recorded_net` and `import_rows.raw`. A correction or removal records old value, new value, reason and
person in `audit_events`. A later import never overwrites it.

### P2I: implemented (2026-12-24)

Owner decision 2026-12-24: build on the documented MT5 deal fields with a column map per file, and verify a real file at the owner's
acceptance. MetaQuotes' help documents saving the history report as HTML or PDF only; it documents no CSV export and its column lists
could not be confirmed. **No layout is treated as verified.** Code: `src/lib/mt5-import.ts` (shared, pure), `src/server/dal/imports.ts`,
`src/server/actions/imports.ts`, `src/components/imports/mt5-import-view.tsx` (personal mode; the demo keeps its browser-only preview).

| Topic | As built |
| --- | --- |
| Supported input | One table of MT5 **deals**, one row per deal (`mt5-deals-csv-v1`): a broker CSV or a report saved as CSV from a spreadsheet. UTF-8 (with or without BOM) or UTF-16 with BOM; comma, semicolon or tab; quoted cells; up to 1 MB and 5,000 deal rows |
| Not supported | Position-only or order-only tables (no deal tickets), HTML/PDF/XLSX files, position reversals (`in/out` deals: the position is refused whole), deal files without a Position ID, Fee or Commission/Swap column |
| Header row | The owner picks the line with the column names (suggested: the first row naming Deal and Position). The table ends at a row with a single filled cell, as a saved report starts its next section; that line is reported |
| Mapping | Required: Time, Deal, Position, Symbol, Type, Direction (in/out/out by), Volume, Price, Commission, Swap, Fee, Profit. Optional: Order, S / L, T / P, Comment. Only unmistakable names are suggested; a repeated name (two Time or Price columns) is left to the owner |
| Settings chosen by the owner | Broker server time zone (an IANA zone, or `MT5/NewYork+7` = New York time + 7 h, UTC+2/UTC+3 on US dates); date order (year.month.day, day.month.year, month/day/year); decimal mark. Never guessed |
| Numbers | Exact text to integers of 10^-8, never floats. Thousands separators only where unambiguous (spaces, apostrophes, or `1,234.56` with point decimals); `1,234` with a point decimal mark is refused as ambiguous; more than 8 decimals refused |
| Time | Server wall time → UTC through the chosen zone; a time skipped or repeated by daylight saving is refused; a future time is refused. Trading day = Asia/Manila day of the final close (existing rule) |
| Deal types | `buy`/`sell` are trade deals. `balance`, `credit`, `charge`, `correction`, `bonus`, commission and agent-commission types, `interest`, `dividend`, `tax` are **balance operations**: listed, kept in `import_rows`, never a trade and never a ledger record. Canceled buy/sell deals are skipped. Anything else is invalid |
| Positions | Deals grouped by Position ID within the destination account. Imported only when closed: opened volume = closed volume, at least one out deal. Partly closed = "Still open", not imported (picked up from a later file that includes the close). Close without its opening, or more closed than opened = "Incomplete" |
| Trade values | `external_key = POSITION:<id>` (upper case, schema check), ticket = position id; direction = first in deal; opened = first in, closed = last out; entry/exit = volume-weighted average of in/out deals, 8 decimals (each deal keeps its exact price in `trade_deals`); lots = opened volume; S/L and T/P from the first in deal when mapped and non-zero; net = Σ(profit + commission + swap + fee) over all deals; commission, swap, fees stored as costs above zero (sign changed once). Amounts with more than 2 decimals are refused, never rounded |
| Never filled in | Initial risk, planned RR, strategy (Unassigned), balance, equity, margin, floating P&L, screenshots |

**Duplicates and reconciliation.** Broker identifiers decide, scoped to the destination account (which is unique per server and login):
a position whose key is already recorded is a duplicate (also when removed; different values keep the recorded trade and are reported);
a deal ticket repeated with identical values is one deal, with different values the position is invalid; a deal ticket already stored
under another trade is invalid. A historical manual trade with the same symbol, side and closing day is only a **candidate**: the owner
chooses "Keep manual trade" (recorded as an `import_rows` row with outcome `possible`, message `POSITION:<id>`, `trade_id` = the manual
trade when unique; that position is a duplicate in later imports) or "Import separately". Nothing merges, links or overwrites silently.

**Transaction.** Preview writes nothing. Confirmation re-parses the file on the server, locks the account row (`FOR UPDATE`), recomputes
the review against the database and compares a SHA-256 digest of everything reviewed (file, mapping, settings, every position and line
outcome); any difference is refused with "changed since the preview". Then, in one transaction: batch (`confirmed`, counts, mapping,
zone), trades (`INSERT … ON CONFLICT DO NOTHING RETURNING`), deals (same), one `import_rows` row per data line, one audit line with counts
only. Outcomes use the existing check set: `imported`, `duplicate`, `invalid`, `possible` (kept manual), `skipped` with a reason prefix
(`open:`, `incomplete:`, `balance:`, `canceled:`). No migration was needed.

**Limits.** No real broker file verified yet (owner acceptance); netting accounts with reversals refused; positions straddling two files
need the opening deal in the same file; `MT5/NewYork+7` assumes the broker follows US daylight-saving dates; import history shows the 50
newest batches.

### P2I-R: native MT5 reports (2026-12-24)

Owner verification found that MT5 saves its history report as HTML and Excel only, while P2I read CSV only. P2I-R reads the report files
**as MT5 saves them** (History tab → right-click → Report → HTML, or Open XML, which MT5 saves as `.xlsx`); no manual conversion. Code:
`src/lib/mt5-report.ts` (shared, pure, no dependency), feeding the unchanged P2I review, duplicate check and confirmation.

**Samples inspected first.** Two real reports of the owner's ACG demo account (HTML and XLSX, saved by MT5 on 2026-12-24) and MT5's own
`ReportHistory.htm` template were read before any parser was written; they are **never committed** (private data, public repository). Tests
use synthetic files with the same layout (`tests/unit/mt5-report-fixture.ts`). On the real files both formats gave 28 closed positions,
total net −220.51, equal to the report's own "Total Net Profit".

| Topic | Observed in the real reports → as built |
| --- | --- |
| Encoding | HTML: UTF-16 LE with BOM. XLSX: a zip whose XML parts are UTF-16 LE with BOM. Both decoded; UTF-8 also accepted |
| Layout | Header lines `Name:`, `Account:` (`<login> (<currency>, <server>, <demo/real>, <Hedge/Netting>)`), `Company:`, `Date:`; then sections titled **Positions**, **Orders**, **Deals**, then summary and Results. Each section = title row, column-name row, data rows; a table ends at an empty row, a section title or the totals row (first cell empty) |
| Positions columns | `Time, Position, Symbol, Type, Volume, Price, S / L, T / P, Time, Price, Commission, Swap, Profit` (open, then close time/price) |
| Deals columns | `Time, Deal, Symbol, Type, Direction, Volume, Price, Order, Commission, Fee, Swap, Profit, Balance, Comment`. **No position column.** HTML also has a hidden `Cost` column; hidden cells (`class="hidden"`) are skipped on every row, as a browser shows them |
| Numbers | HTML writes thousands with a space (`50 000.00`); XLSX stores numbers as exact text in `<v>` (`0.93610`), times and volumes as strings. Both read exactly (10^-8 integers) |
| Checked exactly | Title `Trade History Report`, the Account line, both column lists. Anything else (another language, a Strategy Tester report, a missing section) is refused with the reason; MT5 must be in English when saving |
| Account | Hedging accounts only; a netting report, or one that does not say, is refused. The report's login, server (compared without case/punctuation) and currency must equal the destination account's, else nothing is imported |
| Settings | Only the broker server time zone (the report does not state it). Date order and decimal mark are fixed by the format |

**Deal → position.** An opening deal belongs to the position whose id equals its order ticket (MT5 gives a position the ticket of its opening
order; true for every position in the samples). A closing deal (`out`, `out by`) is assigned to a row of the Positions table: same symbol,
opposite type, time within the position's open-close interval, and per position Σ volume = position volume, latest deal time = close time, and
(when its opening deals are in the file) Σ profit, commission and swap = the row's values to the cent. Identical closing deals (same symbol,
side, second, volume, price and amounts) are one group, so assignments differing only by swapping them count once. Exactly one solution →
used; none or several → every position in that overlapping group is **invalid** with the reason; search limited to 200,000 steps. Matched
deals are cross-checked with the Positions row (opening time, opening and closing price within one unit of the printed digit). Trade values
then come from the deals exactly as in P2I (`POSITION:<id>`, partial closes = one trade with all deals, weighted prices, fee included).

**Identical closes.** When two positions close in the same second with identical deals (15 of 28 closing deals in the real sample), the trade
values are exact either way, but the report does not say which ticket belongs to which position: those deals are not stored in
`trade_deals` (the preview says so), all others are. A position is never imported twice because its key decides.

**Open XML `.xml`.** MT5's "Open XML" saves `.xlsx`. A `.xml` file is read only if it is an XML Spreadsheet 2003 workbook holding the
same report layout (verified with synthetic files only; no real `.xml` report exists to inspect). Anything else is refused.

**Formats and limits.** `mt5-report-html-v1`, `mt5-report-xlsx-v1`, `mt5-report-xml-v1` in `import_batches.format`; the batch mapping
stores the report's login, server, currency, mode, company and date, never the holder's name. Reports up to 10 MB, 5,000 rows per table;
CSV unchanged (1 MB). Cross-format duplicates: the same position from CSV, HTML, XLSX or XML has the same key and is added once (DB and
signed-in tests). No migration.

**Limits.** Netting accounts; reports in another language; positions opened before the report period are "Incomplete" (P2I rule); a
partial close of a position still open at the end of the report is listed as still open.

### P2I-R2: automatic account detection (2026-12-24)

The destination dropdown is gone: a file is matched to the one registered account of its MT5 login and broker server (server compared
without spaces, case or punctuation), and its currency must equal the account's. The browser shows the account it found; the server
detects it again, from the file, on preview and on confirmation, inside the signed-in workspace only. No match offers "Create account";
two matches, an archived account, another server or another currency block the import with what is missing. The file name is never
used. A CSV names its account only through an MT5 `Account:` line above its table. A native report's account summary is saved as an
`import` snapshot (balance, equity, margin, free margin, margin level) only when equity = balance + floating P/L and credit is 0.

## Stage B: automated synchronization

| Method | Assessment |
| --- | --- |
| Reporting Expert Advisor in the owner's terminal, sending HTTPS with `WebRequest` | **Recommended.** No password leaves the PC. The terminal must run, and the owner must allow the address in its options |
| Official Python package beside a running terminal | Fallback. Same data, but needs a Windows host and Python |
| Third-party cloud bridge | Not recommended: it needs the account password at another company |
| Broker server API | Only brokers and firms have access |

Read-only is enforced three ways: the agent contains no trade function, which CI checks in its source; the terminal signs in with the **investor
password**, which MT5 itself limits to viewing; and TradeAxis has no endpoint that returns an instruction.

| Topic | Plan |
| --- | --- |
| Identity | One random token per connection, shown once, stored as a hash, revocable. It can write to one account only |
| Messages | Batch id, time, account login and server, which must match the connection. Old or repeated batches are refused |
| Closed trades | Deals from the cursor minus an overlap of 7 days, inserted by deal ticket; positions are then rebuilt |
| Open positions, pending orders | Full replacement list with one observed time. Shown apart; never in realized P&L |
| Balance, equity, margin | A snapshot on each sync and on a fixed interval. Missing periods stay missing |
| Time | The agent sends raw server time, UTC and their offset. Old deals use the broker's zone, not today's offset |
| Reconnection | Exponential delay with jitter, then a resend from the last confirmed cursor |
| Status | Never connected, current, delayed, error or revoked, always with the last success time. Old data is labeled, not hidden |
| Order of events | Rows are keyed by ticket, so repeated or late messages change nothing |

Tables added then: `open_positions` and `pending_orders`, keyed by (account, ticket).

### P2J: implemented (2026-12-24, migration awaiting owner approval)

Built as the recommended method: a reporting Expert Advisor in the owner's own terminal posting JSON with `WebRequest` to the owner's local
TradeAxis (`http://127.0.0.1:3000`, or any `https://` address later). No paid API, VPS, cloud bridge or broker password. Install and
troubleshooting: `mt5-connector-guide.md`. Code: `public/connector/TradeAxisConnector.mq5` (no `#include`, no trade call, one
`WebRequest`), `src/lib/connector/protocol.ts` (message contract and validation), `src/lib/connector/state.ts` (the eight states),
`src/server/dal/connector.ts`, `src/app/api/connector/v1/{pair,sync}`, `src/components/accounts/{mt5-connect,live-broker}.tsx`.

**MQL5 facts used** (checked in the MQL5 reference before building): `WebRequest` works only in Expert Advisors and scripts, only for URLs
the owner lists in Tools → Options → Expert Advisors, and blocks the terminal thread, so the connector sends from a timer, never from a
tick; entry deals carry the order's SL/TP at execution (`DEAL_SL`, `DEAL_TP`) and the deal reason (`DEAL_REASON`: client, mobile, web,
expert, sl, tp, so, rollover, vmargin, split, corporate action); `OrderCalcProfit` is a calculation only and returns money in the account
currency; `ACCOUNT_PROFIT` is MT5's floating P&L; `ACCOUNT_TRADE_MODE` and `ACCOUNT_MARGIN_MODE` give demo/contest/real and
netting/hedging; `OnTradeTransaction` also fires for trades placed by hand in the terminal or on mobile; `ChartScreenShot` captures one
chart into `MQL5\Files`.

| Topic | As built |
| --- | --- |
| Pairing | Owner creates a code in TradeAxis (10 characters, 31-letter alphabet, 10 minutes, single use, SHA-256 hashed, at most 3 open). The connector posts it with the terminal's identity; the server returns a device token (`tax1_` + 32 random bytes, hashed at rest, shown to the connector once). The device stays **pending**, and sends heartbeats only, until the owner approves it and confirms the broker zone |
| Account detection | Login + server (compared without case or punctuation) + currency against registered accounts, re-checked on the server at approval and on every message. No account is created and the Real/Demo classification is never changed; a different MT5 trade mode only shows a warning. One active device per account: approving a new one revokes the old |
| Messages | `seq` (strictly increasing), `batchId` (a repeat returns the earlier ack), terminal identity and state, account figures, full open position and pending order lists, deals since the cursor. Limits: 1 MB, 1000 deals, 500 positions, 500 orders; exact decimal strings only; times as broker wall time `YYYY.MM.DD HH:MM:SS`, converted with the owner-confirmed zone |
| Identity guard | Login, server or currency differing from the device's → 409, **Sync failed** with the reason, nothing written. The connector also stops on its own when the terminal switches accounts (one state file and token per login and server) |
| Closed trades | Deals inserted once by ticket (`trade_deals`, `source = 'sync'`), then the P2I position builder (`reviewDeals`) rebuilds the positions touched: one trade per closed position, `POSITION:<id>`, partial closes = one trade with all deals; netting reversals (`in/out`) refused as in P2I. Deals arriving out of order or twice change nothing |
| Open positions, orders | Full replacement per message in `open_positions` / `pending_orders` (ticket, symbol, side, volume, prices, SL/TP, MT5 profit and swap, observed time); unchanged rows are not rewritten. Never realized P&L, never in the ledger |
| Account figures | `account_snapshots` (`source = 'sync'`): balance, equity, credit, floating P&L = `ACCOUNT_PROFIT`, margin, free margin, margin level. Written when they change, or every 15 minutes |
| Balance history | Deposits, withdrawals, credits, charges, corrections and bonuses are stored as broker deals and listed under the account ("Broker balance operations"); never a ledger record |
| Risk | The connector sends, per opening deal, `OrderCalcProfit` between entry price and the entry SL (and TP) for the deal volume, only when MT5 can compute it reliably (profit currency = account currency, or the deal is under 2 minutes old so today's rate is the entry rate). Trade `original_risk` = Σ over opening deals; `original_reward` likewise. A later SL/TP change never replaces them. Missing = N/A |
| Events | `trading_events`, unique (account, event key): position opened, TP executed, SL executed, stop out (from `DEAL_REASON`), partial close, full close, connection lost/restored, sync stale. Stored only; no notification center |
| Candidates | A synced position whose symbol, side and closing day match a historical manual trade is not linked: the owner chooses **Same trade** (the manual trade, its values, journal and strategy are kept; the synced deals are linked to it as broker evidence; audited) or **Separate trades** (a synced trade is created) |
| Sync now | Sets a flag; the next heartbeat (at most 60 s) answers with `syncRequested`, and the connector re-sends the last 7 days |
| Reconnect | Exponential backoff with jitter, 15 s doubling to 10 minutes; resend from the confirmed cursor minus an overlap (1 hour after an event, 7 days in a full sync) |

**Latency and load (documented contract).** Heartbeat every 60 s (15–600); trade events batched 2 s, then one request; Offline after 3
minutes without a message. Heartbeats write the device row once (sequence number, kept for replay protection) and refresh the last-seen
time at most every 50 s; no sync run is created for a heartbeat. Measured server-side figures: `implementation-plan.md` (P2J).

**Screenshots (decision recorded).** Chart capture is possible locally (`ChartScreenShot`, one chart, never the desktop) and is built as
an opt-in, local-only option (`CaptureCharts`, off by default). Automatic **upload** is not built: the P2H-R contract issues no storage
authorization to a client and requires a signed-in session, and the connector has neither; a runtime service-role key is forbidden. Manual
upload stays. Owner decision needed before a capture upload endpoint is designed.

**Limits.** Synthetic tests only so far; real-terminal checks are listed below. Netting reversals refused (as P2I). Positions opened before
the backfill start are complete only if their opening deals are still in MT5's history. Risk is N/A for opening orders without SL, and for
old deals in another profit currency. Rate limits are in-memory (one local server process).

### P2J-R2: connection codes, one terminal for several accounts, Overview (2026-12-26)

- `POST /api/connector/v1/connect` `{ v, code }` → `{ accounts: [{ id, label, environment, login, server, currency, token }], refused }`, or
  `410` for any code that does not work. The browser approval (`desktop/claim`) and the Expert Advisor pairing stay available.
- **One terminal, several accounts:** MT5 is signed in to one account at a time. The connector notices the owner's own switch, synchronizes
  only the account that is open, and reports the others as Waiting for MT5. It never switches, and never sends one account's data under
  another's token: login, server and currency are compared before and after every read.
- **Several terminals:** one worker process per terminal, as before.
- **Inactive accounts** keep their last data with its time and are shown as Offline, Paused or Stale, never as live.
- **Overview** shows one account at a time from the existing live store, below the trading calendar. The choice follows the page's Real/Demo and account
  filters. No second poll and no extra database write; totals count every position, not the visible page.

### P2J-R1-R: near-real-time live figures (2026-12-25)

**Confirmed cause of "frozen" prices.** Two delays added up; MT5 and the connector's own reading were not among them (a read takes milliseconds).

1. The page asked for new data every 15 s, through several database reads.
2. One `/sync` message took 5.8 s (median, 8 open positions) to store. The database is 234 ms away per round trip, and each changed position
   cost one. The connector waited for that answer before it read MT5 again. The earlier "p50 63 ms" was measured with a local database.

**Three separate mechanisms**

| What | Where | How often |
|---|---|---|
| Live picture: figures, positions and orders of one message | `POST /api/connector/v1/live`, server memory (`src/server/live-hub.ts`), pushed by `GET /api/live` | every 1 s while something is open and a page is visible; 2 s flat or low-resource; 5 s with no page open; an unchanged account is confirmed every 5 s (10 s flat) |
| Saved picture and account snapshots | `/sync`, database | moving prices every 31 s; a new, changed or closed position, order or deal at once; at most one floating-only snapshot per 30 s, as before |
| Deals and trades | `/sync`, database, insert-only | when MT5 lists a new deal (looked for every 2 s, and at once when a position changes) |

- No tick is written to the database. TP and SL hits are recorded only from the broker deal's own reason, never from a price or a missing position.
- The live endpoint checks the same device token and account identity as `/sync`. An accepted device is checked in the database again every
  30 s, and at the next message after a revoke, disconnect, archive, delete or edit. The stream belongs to the signed-in owner's workspace,
  ends after 5 minutes to check the session again, and is closed while the tab is hidden.
- Live figures continue while a slow `/sync` is under way: the request waits on a helper thread, and MT5 is read only from the worker's own thread.
- When the server announces new deals, open pages load accounts and trades once. Without a stream they refresh every 15 s, as before.
- **States.** Live: a message within 20 s from a terminal connected to its broker. Stale: none for 20 s, or MT5 has no broker connection.
  Offline: none for 3 minutes. Paused: as reported by the connector. If prices have not changed for a minute the page says since when.
- An older connector keeps working: its state reads Connected, at its former cadence. A newer connector on an older TradeAxis gets 404 and
  uses the former cadence.

**Measured** on the owner's PC with the production build, the real connector worker, a synthetic MT5 whose prices move about twice a second, 8 open
positions, a local database behind a 234 ms round trip and a signed-in browser, 55-60 s each:

| | Before | After, 1 account | After, 4 accounts |
|---|---|---|---|
| MT5 change to screen, median / p95 | 13.2 s / 14.4 s | 0.31 s / 0.58 s | 0.35 s / 0.59 s |
| How far the screen lags MT5, median / p95 | 19.1 s / 30.0 s | 0.30 s / 0.90 s | 0.33 s / 0.85 s |
| Closed position leaves the list | 23.9 s | 0.1 s | 1.1 s |
| Closed trade in the trade list | 19.6 s | 13.9 s | 15.2 s |
| Database writes per minute (all accounts) | 165 | 79 | 245 |
| Connector CPU of one core / memory, per terminal | 0.2 % / 24 MB | 0.5 % / 20 MB | 0.4-0.6 % / 21 MB |

The simulation also changes a stop level about every 10 s, which is saved at once; an account whose prices only move saves about twice a minute.

**Limits.** A closed trade still needs about 14 s to appear in Journal, nearly all of it database distance (about 30 round trips for the save, then
the reload). Live pictures lived in one server process; P2K.7 below shares them.

### P2K.7: live figures on several server processes (2026-12-26)

Built; the migration awaits owner approval. The three mechanisms of P2J-R1-R stay. Only the place of the live picture changes: beside the memory
of one process there is one row per account in PostgreSQL (`app.live_pictures`), which every process can read.

1. A connector message reaches any server process. That process checks the device and shows the picture to its own pages at once.
2. It writes the picture to the shared row when something changed and another process has a page of that workspace open; otherwise every 4.5 s.
3. A process with open pages asks once for all of them: every second while another process feeds one of them, otherwise every 5 s. Without pages it does not ask.
4. The page gets the change over the existing private stream (`GET /api/live`): only the prices and figures that moved, or the whole picture when
   positions or orders changed (`src/lib/connector/live-wire.ts`).

- **Never history.** The row is overwritten and unlogged. `/sync` alone saves snapshots, deals and trades, unchanged.
- **Order.** Each picture has the connector's own time. An older or repeated one is ignored in memory and in the database. If a computer's clock was set back, its
  messages are accepted again after 60 s of silence.
- **Accounts** are independent: own row, order, pause, resume and disconnect.
- **States.** Connected, Synchronizing, Paused, Stale, Offline and Sync failed come from the same rules on every process, with the time of the last message.
- **Failures.** If the database does not answer, a process continues with what it receives itself and asks again after a growing, slightly random
  pause of up to about 30 s. Pages and connectors reconnect the same way. After a restart the pictures come back from the shared row.
- **Safety refresh.** With a stream, saved records are read again every 60 s at most without an announcement; without one every 15 s, as before.

**Why not Supabase Realtime.** It was evaluated first, from Supabase's documentation of 2026-12-26; it was not load-tested.

| Requirement | Supabase Realtime | Shared row and our own stream |
|---|---|---|
| No price movement stored | A message sent from the database is kept in `realtime.messages` for 3 days | One overwritten row |
| Revoked access ends quickly | Access is decided when the page joins and kept until the token is renewed | Checked again at every question, at most 5 s apart |
| No key or token in browser code | The page needs the project key and the session token | Same-origin session cookie, unreadable to scripts |
| Connector without privileged key | It has no Supabase session; only a database insert or the service role could send | Existing device token |
| Cost | $2.50 per million messages, sender and receivers counted; connection limits per plan | No extra service |

It can be reconsidered if polling the database becomes the limit; only `src/server/live-shared.ts` would change.

### P2J-R1: automatic screenshots, Paused, broker precision (2026-12-25)

Optional capture-only EA for entry/exit chart images, a genuine Paused state and `symbol_info().digits` for price display. See
`automatic-screenshots.md`. Migration applied 2026-12-25; real screenshot acceptance pending (no broker-approved account).

### P2J-R: desktop connector (2026-12-24, primary method)

The TradeAxis Connector for Windows replaces the EA as the recommended method; the EA and the native report import stay as fallbacks.
It reads running, signed-in terminals through the official `MetaTrader5` Python package (which can trade: TradeAxis blocks those
functions) and posts the same P2J messages to `/api/connector/v1/sync`, one worker process and one device token per terminal/account.
Entry SL/TP come from the opening order (`history_orders_get`); the broker offset comes from the freshest tick and may be N/A (`offsetMinutes:
null`). Details: `desktop-connector.md`.

## Owner automation requirements

Recorded 2026-12-23 as permanent requirements for P2H, P2I and P2J (summary in `CLAUDE.md`). They extend Stage A and Stage B above.

**Permanent owner decision (P2F-R, 2026-12-23).** "TradeAxis does not support manual trade creation. Trading execution records originate from authorized broker synchronization or supported broker CSV imports. Journal annotations remain editable." This supersedes every
earlier proposal that kept manual trade creation as a fallback, including the "manual entry" rule below as first recorded. Trades saved by hand
before P2F-R keep their ids, journal, strategy, risk, audit history and Manual source; they are never relabelled as MT5 records, and only an
explicitly approved cleanup may remove them. P2I (CSV) and P2J (sync) are the only approved ingestion paths: each validates ownership, account
identity, source provenance and broker identifiers, and follows the duplicate rules below. No other trade endpoint may be added.

**Synchronized data (P2J).** Once a connection is live the owner records no trade by hand. The agent sends, read-only:

| Data | Lands in |
| --- | --- |
| Balance, equity, floating P&L, margin, free margin | `account_snapshots` (floating P&L follows the rule below) |
| Open positions, orders where the terminal exposes them | `open_positions`, `pending_orders`; never realized P&L |
| Closed trades and deals: entry and exit prices, timestamps, direction, volume, commission, swap, other execution costs | `trade_deals`, then the rebuilt `trades` row |
| Broker identifiers (login, server, deal, order and position tickets) and source provenance (connection, sync run, observed time) | `trade_deals`, `trades.external_key`, `sync_runs`, `audit_events` |

A sync creates or updates the trade and its journal record, then the shared engine recalculates Overview, Accounts, Calendar, Analytics,
Strategies and Reports. No figure is computed in the agent or in SQL. Trading P&L never enters the financial ledger; balance deals follow the
Stage A classification rules.

**Risk.** Keep the original stop loss and take profit from the opening deal or order when the terminal reports them; a later modification never
replaces the original. Original monetary risk and planned RR are calculated only when entry, original stop, volume and the symbol's contract
value are all known. Realized R = net P&L / original monetary risk. Otherwise R stays unavailable: an unknown initial risk is never inferred and is
never 0R.

**Screenshots.**

- P2H (built): private storage (`security.md`) for manually uploaded trade screenshots, and the storage contract for captured ones. No
  capture is implemented; `source = 'mt5_capture'` rows exist only once P2J is approved and built.
- P2H-R (2026-12-24): uploads follow the strict server-validated lifecycle (`security.md`, "P2H-R"); no Storage upload authorization is
  ever issued to a client, and that rule binds the P2J agent too.
- **Capture ingestion contract (for P2J).** A capture goes through the same reserve → send to the server → validate, write once, verify →
  `ready` steps as an upload, so it gets the same validation, checksum, private random key and 8-image limit (captures and uploads share the trade's slots). The row has `source =
  'mt5_capture'`, purpose `journal`, no `uploaded_by`, and must carry `captured_at`, `capture_account_id` (an account of the same workspace,
  enforced by trigger) and `capture_side` (`entry`, `exit` or `other`); `capture_symbol`, `capture_timeframe`, `capture_deal_ticket` and
  `capture_position_id` are kept when known. The client key is deterministic, `mt5:<account id>:<deal ticket>:<side>`, so a resent capture
  is the same file, never a second one. The journal shows it as "Automatic MT5 capture" next to "Manual upload". The P2J agent will need
  its own narrow credential and endpoint (not the owner's session and not the service role key): designed and approved in P2J.
- A failed capture is recorded in P2J's own sync tables with its stage and reason (`sync_runs`); a file row exists only for a stored,
  validated image.
- P2J: evaluate, then build if compatible, automatic chart capture at trade entry and exit. First verify that ACG and each broker allow the
  agent and a chart capture.
- Each capture keeps account id, trade and deal identifiers, symbol, timeframe and capture time.
- Only the chart is captured: never other desktop content, windows or credentials.
- No historical screenshot is ever generated or back-filled. A missing capture stays missing.
- A failed capture or upload is recorded with its stage and reason, never shown as success.

**Floating P&L (owner clarification 2026-12-23).**

- Use the profit values MT5 itself reports: the account profit and each open position's profit.
- Never calculate floating P&L as equity minus balance unconditionally. Credits, swaps, fees and other adjustments are treated as the
  broker defines them, so equity minus balance is at most a derived value, used only once verified for that broker.
- With neither an authoritative nor a verified derived value, the figure shows N/A, never 0 and never an estimate.
- Each value keeps its synchronization time, and stale data is marked as stale.

**Duplicates (owner clarification 2026-12-23).** Manual trade entry is cancelled (P2F-R, above). Historical manual records may still meet
imported or synchronized trades. Duplicate matching works in this order:

1. Authoritative broker identifiers (deal, order and position tickets) decide a match, always scoped to the same account login and broker server.
2. Individual deals, positions, partial closes and multiple executions stay distinct: one position with several deals is not one duplicate.
3. Matching symbol, direction, volume, prices and timestamps (for example a manual trade with no ticket) is only a candidate match.
4. A candidate or ambiguous match is shown for the owner to confirm. Nothing is merged, linked or deleted automatically on similar trading details.
5. A confirmed link keeps the existing journal annotations and strategy attribution, and is recorded in `audit_events`. Nothing merges or
   overwrites silently.

**Editability.**

| Field | Rule |
| --- | --- |
| Broker-sourced financial and execution values (prices, times, volume, direction, P&L, costs, tickets) | Protected from ordinary edits; changed only through an audited correction or override where supported, with the source value kept |
| Strategy assignment, journal notes, lessons learned, improvements, trade reviews, extra images, supported risk annotations | Always editable, through one Save Journal (P2F-R) that never writes an execution value |

A sync of an existing trade updates only broker-sourced fields and never erases or replaces journal content.

**Connection safety.** The connector is read-only and has no order placement, modification or closing. No broker master password is stored in
Supabase (the agent uses the investor password locally, and the server holds only the hashed connection token). Connected is shown only after a
real successful sync. The page shows the actual last synchronization time and the offline, stale and failed states.

## To verify at the owner's first real test (ACG Free Trial 50K demo, no trades placed by TradeAxis)

- That ACG allows the connector and `WebRequest` to `http://127.0.0.1:3000` (or `http://localhost:3000`).
- The broker zone the connector suggests against the ACG server clock.
- Backfill of the existing history equals the imported P2I trades (same keys, no duplicates).
- Connector CPU and memory in the terminal; chart capture on ACG charts, if the owner enables it.

- A real history report from each broker used, with private values removed. P2I-R verified the layout on one broker (ACG demo, 2026-12-24).
- How each broker's server time relates to UTC and daylight saving.
- That each prop firm allows a reporting Expert Advisor and gives an investor password.
- That an Expert Advisor may use `WebRequest` while signed in with the investor password.

Sources: [WebRequest](https://www.mql5.com/en/docs/network/webrequest), [Python integration](https://www.mql5.com/en/docs/python_metatrader5),
[investor password](https://www.metatrader5.com/en/terminal/help/startworking/authorization).
