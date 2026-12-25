# Automatic trade screenshots (P2J-R1)

Optional, consent-based capture of the MT5 chart when a trade opens (entry) and closes (exit). Synchronization never depends on it.
Every switch starts OFF.

## Why an EA

The MetaTrader 5 Python package (what the connector uses) has no chart-capture function. MQL5 has `ChartScreenShot`, which saves a
chart to the terminal's own `MQL5\Files` folder, and `OnTradeTransaction`, which reports every new deal (`TRADE_TRANSACTION_DEAL_ADD`),
manual trades included. So capture needs a small Expert Advisor running inside the terminal. It is
`connector-desktop/mql5/TradeAxisCapture.mq5`, and it is capture-only: it has no `OrderSend`, `CTrade`, `WebRequest`, sockets, DLL imports
or common-folder access (`tests/test_capture.py` checks the source). MT5's "Algo Trading" switch only governs trading by EAs, so the EA
works with it off.

## Broker compatibility (P2J-R1 final corrections, 2026-12-25)

Automatic capture is an **optional feature for eligible, broker-approved accounts**. Synchronization, Live MT5 Data and manual screenshot
upload never depend on it.

What the broker says (read 2026-12-25):
- Alpha Capital Group's blog "Can you use an EA on a prop firm" (2026-10-16) states that Expert Advisors are not enabled on Free Trial
  accounts. The help article "Can I use an Expert Advisor (EA)?" (help.alphacapitalgroup.uk, article 6934236) does not mention Free
  Trial accounts.
- The help article also says every EA must be pre-approved: email the EX5 file (and the MQ5 source where available) to ACG support. EAs
  are MT5-only. They are not available on cTrader, DXtrade, TradeLocker, Swap-Free, Alpha Direct or Alpha 99 accounts. On Qualified
  accounts they are not permitted in the Focused Trader Group.
- Neither page addresses capture-only EAs, scripts, indicators, read-only Python access or screen capture.

Non-EA capture mechanisms were investigated. None is both supported and documented as compliant:
- The MetaTrader 5 Python package (what the connector uses) has no chart-capture function. Its API covers account, symbols, rates, ticks,
  orders, positions and history only.
- MT5's own "Save as Picture" is manual. It stays available through the journal's manual upload.
- Windows window capture of the terminal (PrintWindow/BitBlt on a chart's window) is possible in principle. MetaQuotes does not support it,
  and no broker documents it. It can capture only a chart that the owner has open and visible, so it could show the wrong symbol or
  timeframe, or a stale chart. It cannot switch charts without driving the terminal's UI. It was not built.
- A chart drawn by TradeAxis from MT5 price data would not be an MT5 screenshot. It is not offered, and nothing generated is ever presented
  as captured.

So the EA design stays, gated as follows:
- **Never on an Alpha Capital Group Free Trial.** This is enforced by the server. An account whose prop firm, provider or MT5 company
  matches "Alpha Capital" and whose stage is Free Trial cannot switch capture on.
  - If its switches were already on, every connector answer turns them off and every ticket is refused (`403 not_permitted`).
  - TradeAxis Connector keeps **Install** disabled until TradeAxis has switched capture on, so the component is never installed for that
    account.
- **Never where MT5 reports Expert Advisors disabled** for the account (`ACCOUNT_TRADE_EXPERT = false`). The connector reports
  `not_permitted`, keeps the control file off, discards anything queued, and the server refuses.
- **MT5 only.**
- **Owner confirmation.** On any other account, consent includes the owner's confirmation that the broker permits TradeAxisCapture on
  that account and approved it where approval is required. It is recorded in the audit as `brokerPermissionConfirmed`.
- **Disclosure.** The consent card and the connector's screenshot component dialog list the unsupported accounts and point to manual upload.

Nothing bypasses a broker restriction. The owner's ACG Free Trial terminal has no TradeAxisCapture files, and no saved chart profile
attaches any TradeAxis EA (checked 2026-12-25).

## Flow

1. The connector writes `MQL5\Files\TradeAxis\control.txt` in the terminal's own data folder: the authorized login, the entry and
   exit switches, and an expiry 120 s ahead. It rewrites the file on every cycle while capture is allowed and the account is not
   paused, and writes `off` on pause, revoke or exit. The EA captures nothing unless the file names its own login and has not expired.
2. When a deal is added, the EA classifies it by `DEAL_ENTRY` (IN = entry; OUT, OUT_BY and INOUT = exit). It captures the deal's symbol
   chart: the open chart for that symbol if there is one, otherwise a temporary chart that it closes again. It waits for the series to
   synchronize, saves `captures\<deal>-<side>.png` (1280×720, M15 by default) and writes a manifest with the capture time. Only the
   chart is captured; nothing else on screen is.
   If the chart cannot be captured in 10 s, it writes an `unavailable` manifest (`chart_unavailable`, `capture_failed`, `timeout`) instead of an image.
   **Bursts** (EA 1.10): at most 64 executions wait for an image at once, and they are captured one at a time.
   - Each further execution keeps only its deal ticket, in a second bounded list of up to 4,096 tickets. It then gets an
     `unavailable: queue_full` manifest, written from the timer, up to 50 per tick and with no chart work.
   - An execution not captured within 60 s of its deal gets `unavailable: busy`. A chart taken that late would not show the moment of the
     execution.
   - Executions beyond even the 4,096-ticket list are counted in the heartbeat (`lost=`) and never silently forgotten.
   - The trade itself is never affected: deals come from synchronization, not from the EA.
3. The connector asks the server for a ticket (`POST /api/connector/v1/captures`, sending the account, deal, position, order, symbol,
   side, times, size and SHA-256). The server answers with a single-use ticket only if:
   - the device token is valid;
   - the account is linked to this device and not paused;
   - consent is recorded;
   - the side is switched on;
   - the deal is already synchronized as a `trade_deals` row of the same account, with a matching side, entry, position, symbol and order.
   If the deal is not synchronized yet, the answer is `not_synced`, and the connector retries later for up to 7 days. The server never guesses a trade.
4. The connector sends the bytes once (`PUT /api/connector/v1/captures/<id>` with header `X-TradeAxis-Upload-Ticket`). The server checks:
   - the ticket (only its SHA-256 is stored; it is valid for 120 s and is used up on first use);
   - the size (3 MB at most);
   - the SHA-256;
   - that the bytes are a real PNG (the P2H `inspectFile` rules).
   It then holds the bytes in `trade_captures.content`.
5. Publication happens in the owner's own session, up to 3 held captures per request, through the unchanged P2H-R path (`storeFile`:
   write once, read back, SHA-256, ready). It links them to the trade and drops the held bytes. It runs:
   - when any page of TradeAxis loads (workspace layout);
   - when the Journal loads;
   - on every 15-second refresh of Live MT5 Data while an account page is open.

   Authorization is checked **twice**: when the file is reserved, and again under the capture's row lock after the Storage write returns.
   Each check requires consent, this side's switch, eligibility, and the uploading device still being the account's active connector.
   If any of these ended meanwhile, the capture becomes `withdrawn` (reason `consent` or `device`), its journal link is removed and its
   object is purged. Nothing is published after authorization is revoked. Until the second check has passed, the file has no read address
   and is not listed in the journal. A publication interrupted by a server stop is checked again before it is finished.

   The 8-images-per-trade limit applies; a full trade marks the capture `limit`.

### Background publication: not supported safely, so publication stays session-based

Publishing without the owner present would need a Storage write by the server, using one of:
- the service-role key at runtime;
- a stored copy of the owner's refresh token;
- Storage S3 access keys.

Each is an unrestricted or long-lived credential, which P2H-R forbids. So publication stays session-based (above).

The limitation:
- A capture can wait in Pending publication until TradeAxis is next opened in a browser.
- The wait is bounded by the hold limits (30 MB, 200 captures and 30 days per workspace).
- Expiry and cleanup do not depend on the owner: every accepted connector message also expires overdue captures and drops their bytes.

## Security design: no Storage permission change

The connector has no Supabase user session. Strict P2H-R rules say that Storage is written only with the owner's own session and that
nobody receives a Storage upload authorization. Two designs were possible. The first is a server-side upload with a privileged key; it was
rejected because it needs a service-role key at runtime. The second is chosen: quarantine in the database, then publish under the
owner's session. That gives:

- No storage policy, bucket or grant change. No service-role key, signed upload URL or public access.
- The connector only ever holds its own device token and a 120-second single-use ticket bound to one capture row.
- The row identity (workspace, account, deal, side, symbol, SHA-256) is fixed once it is created. The trigger
  `app.trade_captures_lifecycle` allows only forward states. The bytes can be written only once, on authorized → received, so no one can
  overwrite, replay or win a last-writer race.
- `(account_id, deal_ticket, side)` is unique, so a duplicate event or a retry reuses the same row. A capture already received
  answers `used`.
- Bounds: 30 MB and 200 held captures per workspace (`queue_full`), 30 days before expiry. Interrupted uploads can be re-ticketed
  until then.
- **Atomic quota.** Authorizations of one workspace serialize on a transaction-scoped advisory lock before the count and byte totals are
  read. Two terminals or devices can never exceed the limit together. A DB test fires 8 concurrent requests from 2 terminals at a limit of 3
  and checks that exactly 3 are authorized.
- **Token expiry.** A ticket is valid for 120 s and is used up on first use. The conditional update re-checks the ticket's hash and expiry
  in the same statement that stores the bytes.
- **Durable expiry.** Overdue captures become `expired` with their bytes dropped. This happens on every accepted connector message, every
  state report, every authorization and every publication pass, so it does not wait for the owner.
- **Consent revoked during upload.** The upload re-checks consent inside its transaction. Revocation withdraws `authorized`, `received`
  and `publishing` captures and drops their bytes. A publication already writing finds its capture withdrawn and removes the file.
- **Device revoked during upload.** The token stops working at once (`401`). Revoke and Disconnect withdraw that device's held captures
  (`device`), and publication refuses any capture whose device is no longer the account's active connector.
- RLS (`app.can_access_workspace`) applies on both new tables, and the browser roles have no grants.
- Every state change is audited: `capture.received`, `published`, `rejected`, `unavailable`, `consent_given`, `settings_changed`
  and `consent_revoked`, plus `connector.paused` and `connector.resumed`.

Residual risks are documented in `security.md` ("Automatic screenshots").

## Consent and settings

These live in Account Details > Connection > Automatic screenshots. The card explains:
- what is captured: one chart image of the traded symbol;
- which account is authorized;
- when capture happens: at each new execution while the connector is running;
- where images are stored: the private P2H storage;
- how to stop: switch off or revoke;
- broker rules: some prop firms restrict EAs or screen capture, so check before you enable it.

Turning capture on requires ticking "I allow …" once, which records `capture_consent_at`. **Revoke consent** clears all switches,
withdraws held captures that are not yet published and stops future tickets (`403 consent`). Published images stay until the user deletes them.

## Journal

Published captures are ordinary private files: `source = 'mt5_capture'`, category Entry or Exit, `uploaded_by` null. The trade's
screenshot panel labels them *Automatic*. Their caption shows the capture time to the second (UTC), the deal ticket and the timeframe.
The broker execution time is kept separately. Unavailable captures show *Screenshot unavailable* with the reason. Preview, download,
delete, manual uploads, categories and journal notes keep working unchanged.

Partial closes are separate deals, so each exit deal gets its own exit image. Nothing merges by symbol, volume or time.

## Multiple terminals

Each account run has its own control file inside its own terminal's data folder (`terminal_info().data_path`), its own queue
(`%LOCALAPPDATA%\TradeAxis\captures\<hash>`: at most 50 waiting images and 2,000 waiting records, kept 7 days) and its own status. The EA ignores deals when the control file
names another login. The server rejects tickets whose deal belongs to another account (`identity`). Capture errors are caught per
account, so synchronization and the other accounts continue.

## Capture states

Every capture is in one of six owner-facing states (`captureStage` in `src/lib/connector/capture.ts`):

| State | Where | Server status |
| --- | --- | --- |
| Captured | On the PC: the connector holds the image and has no ticket yet | — |
| Pending upload | A ticket is issued; the bytes have not arrived | `authorized` |
| Pending publication | Validated bytes wait for the owner's session | `received`, `publishing` |
| Published | A private journal file | `published` |
| Unavailable | MT5 could not capture it, with the reason: `chart_unavailable`, `capture_failed`, `timeout`, `queue_full` or `busy` | `unavailable` |
| Failed | No image was published; the reason is kept | `rejected`, `expired`, `withdrawn`, `limit`, `failed` |

The journal shows a note for every capture of a trade that is not published (pending, unavailable or failed). The consent card shows
per-state counts for the account.

## Component statuses

The connector shows a status for the optional component on each account:
- Disabled
- Not installed
- Ready
- Capturing
- Uploading
- Saved
- Unavailable
- Failed
- Not permitted by the broker (`not_permitted`: MT5 reports Expert Advisors disabled for the account)

It reports the component state to the server (`POST /state`), and the web shows it on the consent card.

## Setup (user)

1. In TradeAxis, open Account Details > Connection, switch on Automatic screenshots and give consent.
2. In TradeAxis Connector, open the account's **More > Install the screenshot component…** and click **Install capture component**. This copies the EA into that terminal's
   `MQL5\Experts\TradeAxis`.
3. In MT5, drag **TradeAxis\TradeAxisCapture** from the Navigator onto any one chart and click OK. One instance per terminal is enough.

To stop capture, switch it off in TradeAxis or remove the EA from the chart.

## Resources and storage

**Real measurement: BLOCKED.** The only MT5 account on the owner's PC is the Alpha Capital Group Free Trial, where EAs are not enabled.
TradeAxisCapture must not be attached to it. No other approved demo environment exists. No account was purchased or opened, and no trade
was placed.

The following are therefore not yet measured:
- image size;
- capture latency;
- upload latency;
- CPU and RAM;
- database staging use;
- Storage use.

No synthetic figure is substituted. They will be measured on the first broker-approved account the owner provides (for example a broker
demo that permits EAs). Procedure:
1. Attach the EA.
2. The owner places one or more trades by hand.
3. Read the PNG sizes in `MQL5\Files\TradeAxis\captures`.
4. Read capture and upload times from the connector log.
5. Read CPU and RAM in Task Manager.
6. Read held bytes with `SELECT sum(byte_size) FROM app.trade_captures WHERE status IN ('received','publishing')`.
7. Read Storage use from `files.byte_size` where `source = 'mt5_capture'`.

The capture is event-driven: no recording, at most 2 images per closed trade, plus one per partial exit. The EA's timer is 250 ms, and it
does work only while a job is queued.

**Projected** storage, assuming a 1280×720 PNG chart of about 100 KB (flat chart colors compress well; this is not yet measured) and
2 images per trade:

| Trades | Projected | Worst case (3 MB cap × 2) |
| --- | --- | --- |
| 100 | ~20 MB | 600 MB |
| 1,000 | ~200 MB | 6 GB |
| 10,000 | ~2 GB | 60 GB |

The Supabase free plan includes 1 GB of storage, which at the projection is about 5,000 trades with both images. P2K should:
- add a per-workspace quota with a usage display;
- keep the per-image cap;
- consider JPEG or WebP, or a smaller default size, if real sizes are larger.

## Paused

Pause in the connector stops synchronization and capture for that account, writes `off` to the control file and sends
`sync_paused`. The server sets `connector_devices.paused_at`, and the web shows **Paused** (not live). Resume revalidates the token
and runs an incremental sync, which clears the pause (`sync_resumed`) and reconciles missed deals by ticket without creating duplicates.
Screenshots of missed executions are never created afterwards. Images already received **before** the pause still publish: they were
captured and uploaded with consent, and pause concerns synchronization. Revoking consent, switching the side off, or revoking the device
during a pause withdraws them. Pause is per connector device, and so per account. Pausing one terminal's account never pauses, blocks or
hides another (DB test "pause with several terminals", pytest `test_two_terminals_pause_one_the_other_keeps_capturing`). A connector that disappears without pausing becomes Stale and then
Offline under the existing freshness rules.

## Broker price precision

The connector sends `symbol_info().digits` for the symbols it reports, stored in `account_symbols`. Live MT5 Data formats each price
(entry, current, SL, TP, pending price) with the broker digits. When they are unknown, it uses the most decimals seen in that symbol's own
prices, from 2 to 8. Stored prices and calculations are unchanged.

## Live MT5 Data: figures from the same message

Every accepted connector message that carries account figures also overwrites the live figures on `account_connections`:
- the figures: `live_balance`, `live_equity`, `live_floating_pl`, `live_margin`, `live_free_margin`, `live_margin_level`, `live_credit`;
- `live_observed_at`: when they were read;
- `live_positions_at`: set when the same message also carried the complete position list.

The row is written only when:
- a figure changed;
- the message carried positions; or
- the stored figures are older than 50 s.

Live MT5 Data shows these figures, and falls back to the snapshot history only before the first such message:
- When `live_observed_at = live_positions_at`, the account's floating P&L and the listed positions are from one MT5 message.
- Otherwise each keeps its own time.
- Nothing is recomputed or forced to agree, and the approved formulas are unchanged.

The `account_snapshots` history keeps its throttling: a new row when a figure changes, at most every 30 s for floating-only changes, or
after 15 minutes.
