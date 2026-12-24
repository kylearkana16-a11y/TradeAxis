# TradeAxis MT5 connector: install, pair, update, remove, troubleshoot

> **Fallback since P2J-R (2026-12-24).** The recommended method is the TradeAxis Connector for Windows (`desktop-connector.md`): no EA,
> no WebRequest setting, no pairing code. Use this Expert Advisor only when the desktop app cannot run (for example MT5 on another PC).
> In TradeAxis it is under **Connect MT5 → Fallback: MT5 Expert Advisor (manual pairing)**.

The connector is a small Expert Advisor (`TradeAxisConnector.mq5`) that runs in your own MetaTrader 5 terminal and reports to your own
TradeAxis. It is **read-only**: it contains no function that places, changes, cancels or closes an order, and CI checks its source for them.
TradeAxis never asks for your trading password, investor password or any withdrawal credential. No paid API, VPS or cloud bridge is used.

## Before you start

- TradeAxis is running on this PC (`http://127.0.0.1:3000`) and you are signed in.
- The MT5 terminal is installed and signed in to the account you want to connect. For the first test use the **ACG Free Trial 50K demo**.
- You know the broker's server time zone. Most MT5 brokers use New York time + 7 hours (`MT5/NewYork+7`, UTC+2 in winter, UTC+3 in
  summer). TradeAxis suggests a zone from the terminal's own offset, but you confirm it; it is never guessed.

## Install (once per terminal)

1. In TradeAxis open **Accounts → Connections → Connect MT5** and click **Download connector**. You get `TradeAxisConnector.mq5`.
2. In MT5: **File → Open Data Folder**, then open `MQL5\Experts` and copy the file there.
3. Open MetaEditor (F4), open the file and press **Compile** (F7). It must say `0 errors, 0 warnings`.
4. In MT5: **Tools → Options → Expert Advisors**:
   - tick **Allow WebRequest for listed URL** and add `http://127.0.0.1:3000` (exactly the address you set as `ServerUrl`);
   - leave **Allow algorithmic trading** as you prefer: the connector never trades, so it works with it off.
5. Back in the Navigator (Ctrl+N) the connector appears under **Expert Advisors**.

## Pair

1. In TradeAxis click **Create pairing code**. The 10-character code is shown once and expires after 10 minutes.
2. Drag **TradeAxisConnector** onto **one** chart of the account. In the inputs paste the code into `PairingCode`; keep `ServerUrl` at
   `http://127.0.0.1:3000`. Click OK. The chart's top-right corner shows the connector's smiley face when it is running.
3. Within a few seconds TradeAxis shows the request under **Waiting for approval** with the login, server, company, currency, account type
   (demo/real as MT5 reports it) and the account it matched. Check them.
4. Confirm the broker time zone and click **Approve and start sync**. Click **Refuse** if anything looks wrong.
5. The account shows **Synchronizing** while history is backfilled, then **Connected** after a verified sync, with the real last sync time.

The pairing code is single-use. After pairing the connector holds a device token in
`MQL5\Files\TradeAxis\<login>_<server>.state`; TradeAxis keeps only its hash. Pairing creates no account and changes no Real/Demo
classification: the device is attached to the registered account with the same login, server and currency. No match = add the account in
TradeAxis first, then approve.

## What it sends and when

| Data | When |
| --- | --- |
| Heartbeat: terminal connected/disconnected, balance, equity, credit, floating P&L (MT5's `ACCOUNT_PROFIT`), margin, free margin, margin level | Every 60 s (`HeartbeatSecs`, 15–600) |
| Open positions (with MT5's own profit), pending orders | With each heartbeat; full replacement list |
| Closed deals since the last confirmed cursor, with SL/TP at entry, reason (client, mobile, web, expert, sl, tp, so…), commission, swap, fee | About 2 s after a trade event, and in every full sync |
| Full history (backfill) | First sync after approval, in pages of 1000 deals |
| Deposits, withdrawals, credits, corrections | As broker balance history only; never a ledger entry |

Latency: a trade closed in MT5 normally appears in TradeAxis within about 3 seconds (event batching 2 s + one request). **Sync now** is picked
up at the next heartbeat (at most 60 s). An account without a heartbeat for 3 minutes is shown **Offline**, with the last sync time.

## States

| State | Meaning |
| --- | --- |
| Not connected | No connector was ever paired |
| Connecting | A pairing code is open, or a device waits for approval |
| Synchronizing | Approved, history backfill not finished |
| Connected | Last message verified and current |
| Stale | The connector reports, but the terminal has lost its broker connection: figures are the last known ones |
| Offline | No message for 3 minutes (terminal or PC off, connector removed, network) |
| Sync failed | The last message was refused, for example after an account switch; the reason is shown |
| Disconnected | You disconnected or revoked the device |

## Switching accounts in the terminal

The token belongs to one account. If the terminal switches to another login or server, the connector stops sending (its own guard), and the
server refuses any message whose login, server or currency differ (**Sync failed**). Nothing is mixed. To connect the second account, pair it
separately: each account has its own state file and token.

## Update

Replace the `.mq5` file in `MQL5\Experts`, compile again, then remove and re-attach the connector to its chart. The state file keeps the token,
so no new pairing is needed unless the device was revoked.

## Remove or revoke

- **In TradeAxis:** Connections → the account → **Disconnect** → **Confirm disconnect** (or **Revoke** on a device). The token stops working
  immediately; the next message gets 401 and the connector clears its token. Synced trades, journal, strategy and audit history stay.
- **In MT5:** right-click the chart → Expert list → Remove. Delete `MQL5\Files\TradeAxis\` to remove the stored token, and remove the URL from
  Tools → Options → Expert Advisors.

## Chart captures (optional, local only)

`CaptureCharts` (default off) saves a PNG of the symbol's open chart **only** (never the desktop or other windows) to
`MQL5\Files\TradeAxis\captures` when a position opens or closes. Captures are **not uploaded**: TradeAxis's storage rules do not let a
connector without a signed-in session write files. Attach a capture manually in the trade's journal if you want it there. No historical
screenshot is ever generated.

## Troubleshooting

The connector writes its status in the chart's top-left corner, prefixed `TradeAxis:`.

| Message on the chart, or state in TradeAxis | Fix |
| --- | --- |
| `Add http://127.0.0.1:3000 under Tools > Options > Expert Advisors > Allow WebRequest` (error 4014) | Add the exact `ServerUrl` there. If `127.0.0.1` is refused, use `http://localhost:3000` in both places |
| `TradeAxis unreachable (error …) (retrying)` | TradeAxis is not running on this PC; start it. The connector retries with growing delays, at most 10 minutes |
| `use https:// or this PC's address` (alert on attach) | `ServerUrl` must be `http://127.0.0.1…`, `http://localhost…` or an `https://` address |
| `Not paired: create a pairing code in TradeAxis` | Paste a fresh code into the `PairingCode` input |
| `Pairing refused: …` | The code is wrong, used or expired (10 minutes): create a new one |
| `Paired: approve this account in TradeAxis` | Approve it under Connections → Waiting for approval |
| Approve says the account is not registered | Add the account (same login, server, currency) in TradeAxis, then approve |
| `This terminal is signed in to another account: pair it separately` / **Sync failed** | The terminal switched accounts. Switch back, or pair the other account with its own code |
| `Revoked or not paired: create a new pairing code` | The device was revoked or disconnected in TradeAxis; pair again |
| **Stale** | The terminal lost its broker connection; check MT5's bottom-right connection indicator |
| **Offline** | Terminal closed, PC asleep or connector removed. Reopen; it resumes from its cursor and sends missed deals |
| Device never appears in TradeAxis | Wrong `ServerUrl`, URL not allowed, or Expert Advisors disabled for the chart |
| A trade looks doubled | Broker tickets are unique per account, so a synced position is stored once. A historical manual trade with the same symbol, side and day is shown as a **candidate** for you to resolve |
| Realized R shows N/A | The opening order had no stop loss, so MT5 recorded no original risk. Add a risk annotation in the journal if you want R |

## Not verified yet (owner test)

The connector was compiled with MetaEditor (0 errors, 0 warnings) and tested against TradeAxis with synthetic messages only. Not yet verified on
a real terminal: that ACG allows the Expert Advisor and `WebRequest` to the local address, the broker's real server zone, connector CPU and memory
use, and chart capture on ACG charts. No real MT5 acceptance is claimed until the owner's test passes.
