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

## Flow

1. The connector writes `MQL5\Files\TradeAxis\control.txt` in the terminal's own data folder: the authorized login, the entry and
   exit switches, and an expiry 120 s ahead. It rewrites the file on every cycle while capture is allowed and the account is not
   paused, and writes `off` on pause, revoke or exit. The EA captures nothing unless the file names its own login and has not expired.
2. When a deal is added, the EA classifies it by `DEAL_ENTRY` (IN = entry; OUT, OUT_BY and INOUT = exit). It captures the deal's symbol
   chart: the open chart for that symbol if there is one, otherwise a temporary chart that it closes again. It waits for the series to
   synchronize, saves `captures\<deal>-<side>.png` (1280×720, M15 by default) and writes a manifest with the capture time. Only the
   chart is captured; nothing else on screen is.
   If the chart cannot be captured in 10 s, it writes an `unavailable` manifest (`chart_unavailable`, `capture_failed`, `timeout`) instead of an image.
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
5. The next time the owner opens TradeAxis (workspace layout or Journal load), the owner's own session publishes up to 3 held captures
   through the unchanged P2H-R path (`storeFile`: write once, read back, SHA-256, ready). It links them to the trade and drops the held bytes.
   The 8-images-per-trade limit applies; a full trade marks the capture `limit`.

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
(`%LOCALAPPDATA%\TradeAxis\captures\<hash>`, 50 items, 7 days) and its own status. The EA ignores deals when the control file
names another login. The server rejects tickets whose deal belongs to another account (`identity`). Capture errors are caught per
account, so synchronization and the other accounts continue.

## Statuses

The connector shows a status for the optional component on each account:
- Disabled
- Not installed
- Ready
- Capturing
- Uploading
- Saved
- Unavailable
- Failed

It reports the component state to the server (`POST /state`), and the web shows it on the consent card.

## Setup (user)

1. In TradeAxis, open Account Details > Connection, switch on Automatic screenshots and give consent.
2. In TradeAxis Connector, select the account and click **Screenshots…** > **Install**. This copies the EA into that terminal's
   `MQL5\Experts\TradeAxis`.
3. In MT5, drag **TradeAxis\TradeAxisCapture** from the Navigator onto any one chart and click OK. One instance per terminal is enough.

To stop capture, switch it off in TradeAxis or remove the EA from the chart.

## Resources and storage

Measured on 2026-12-25 on the owner's PC: none yet. Real capture size, capture time and upload time will be recorded during owner
verification on the ACG demo.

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
Screenshots of missed executions are never created afterwards. A connector that disappears without pausing becomes Stale and then
Offline under the existing freshness rules.

## Broker price precision

The connector sends `symbol_info().digits` for the symbols it reports, stored in `account_symbols`. Live MT5 Data formats each price
(entry, current, SL, TP, pending price) with the broker digits. When they are unknown, it uses the most decimals seen in that symbol's own
prices, from 2 to 8. Stored prices and calculations are unchanged.
