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

## To verify before building

- That ACG and each broker allow chart screenshots from the agent, and which timeframe the chart shows at entry and exit.

- A real history report from each broker used, with private values removed. The report layout described here is from general MT5 knowledge.
- How each broker's server time relates to UTC and daylight saving.
- That each prop firm allows a reporting Expert Advisor and gives an investor password.
- That an Expert Advisor may use `WebRequest` while signed in with the investor password.

Sources: [WebRequest](https://www.mql5.com/en/docs/network/webrequest), [Python integration](https://www.mql5.com/en/docs/python_metatrader5),
[investor password](https://www.metatrader5.com/en/terminal/help/startworking/authorization).
