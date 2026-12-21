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

## To verify before building

- A real history report from each broker used, with private values removed. The report layout described here is from general MT5 knowledge.
- How each broker's server time relates to UTC and daylight saving.
- That each prop firm allows a reporting Expert Advisor and gives an investor password.
- That an Expert Advisor may use `WebRequest` while signed in with the investor password.

Sources: [WebRequest](https://www.mql5.com/en/docs/network/webrequest), [Python integration](https://www.mql5.com/en/docs/python_metatrader5),
[investor password](https://www.metatrader5.com/en/terminal/help/startworking/authorization).
