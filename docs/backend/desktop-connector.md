# TradeAxis Connector for Windows (P2J-R)

The primary way to connect MetaTrader 5 since P2J-R (2026-12-24, owner-approved). It is a normal Windows app. It reads the MT5 terminals
that are already open and signed in, and reports them to TradeAxis through the existing P2J sync API. The MQL5 Expert Advisor
(`mt5-connector-guide.md`) and the native report import (P2I) stay available as fallbacks.

Contents: install, connect, multiple accounts, settings, troubleshooting, architecture, security, resources, building the installer,
limitations.

## Install

1. In TradeAxis open **Accounts → Connections → Connect MT5** and click **Download Connector**
   (`/connector/TradeAxisConnectorSetup.exe`, about 21 MB).
2. Run the installer. It installs for the current Windows user only (`%LOCALAPPDATA%\Programs\TradeAxis Connector`) and needs no
   administrator rights, no Python, no command line, no Docker and no MT5 setting change.
   Options: **Create a desktop shortcut** (ticked), **Start TradeAxis Connector when I sign in to Windows** (NOT ticked: you choose it),
   **Launch TradeAxis Connector** at the end.
3. **The installer is not code-signed yet** (a certificate costs money and needs owner approval). Windows SmartScreen may say
   "Windows protected your PC": click **More info → Run anyway** only for a file you downloaded from your own TradeAxis. Compare it with the
   SHA-256 in `TradeAxisConnectorSetup.exe.sha256` next to it if you want to be sure.

The panel shows the version, size and SHA-256 of the file this server really offers. **Open Connector** leads after the first authorization
in this browser, never merely because the installer was downloaded (the link opens the app through the `tradeaxis-connector://` protocol it registers).

**Update:** run the new Setup over the old version, with the connector and MT5 open. Setup closes the connector, updates it and opens it again;
accounts, sync position, settings and the start-with-Windows choice stay. See "Updating and closing" below.

Uninstall: Windows **Settings → Apps → TradeAxis Connector → Uninstall**. It closes the connector and removes the app, its shortcuts, the
protocol entry and the start-with-Windows entry. It asks whether to remove saved connections and settings too (default: keep; a silent
uninstall keeps them). MT5 terminals set up by the connector are never deleted. Revoke the devices in TradeAxis as well if the PC is gone.

## Connect (first time)

**With a connection code (P2J-R2, the usual way):**

1. In TradeAxis open **Accounts → Connections → Connect MT5**, tick one or several saved accounts (or **Select All**), confirm the broker server
   time zone where it is asked, and click **Generate Connection Code**.
2. Type or paste the code in the connector and click **Connect**. It works once and for 10 minutes; a newer code replaces it.
3. The connector lists exactly the accounts you selected. Open one in MT5 and click **Sync This Account**. For the next one, sign in to it in the same
   MT5 (you do this yourself, the connector never switches accounts) or in another terminal, and click **Sync This Account** there.
4. The window in TradeAxis follows each account and shows success only after the server accepted its complete synchronization.

No new code is needed for later synchronizations. **Pause All**, **Resume All** and **Disconnect This PC** act on every account.

**With browser approval (Other ways to connect):**

1. Open MT5 and sign in to the account as you always do. TradeAxis never asks for, reads or stores a broker password.
2. In the connector click **Add MT5 account**. It lists every running terminal and the account it is signed in to (login is masked:
   `••••5096`). Tick the accounts to connect (**Select all eligible** ticks every signed-in one) and click **Connect selected**; the connector shows a match code and opens your browser.
3. Your browser opens **Authorize TradeAxis Connector** in TradeAxis (sign in first if asked; you come back to the same page). Check:
   - the **match code** is the same as in the connector window;
   - each account matches the right TradeAxis account (login + exact server + currency). Real/Demo and the account type are kept as saved;
     a Real/Demo disagreement with MT5 is shown and the connection is refused;
   - the broker server time zone (suggested from the terminal; confirm or pick).
4. Click **Authorize**. The connector receives a device token per account within a few seconds and starts: history backfill first
   (Synchronizing), then live updates (Connected, with the real last sync time).

No match? Add the account in TradeAxis first (**Accounts → Add Account**, same login, server and currency), then authorize again.
TradeAxis never creates an account or changes a classification on its own. The browser approval is valid for 10 minutes and only for that
connector window (the connector proves it with a secret that never leaves the PC).

Returning: nothing to repeat. The connector starts with the saved tokens. You authorize again only after a revoke, a new PC, a new account,
or 90 days without any sync (idle expiry).

## Several accounts at the same time

One MT5 terminal is signed in to one account at a time. To keep several accounts live together, run one terminal per account.

- **Connect existing terminals:** sign each terminal in to its account, then **Add MT5 account → Select all eligible → Authorize**.
- **Set up another MT5 terminal** (button in **Add MT5 account**) is a guided setup in three steps (`terminals.py`, final P2J-R):
  1. **Create the terminal**: pick an installed MT5 and a name (default "Account 2"). The connector copies that installation's *program
     files only* (allow-list: `terminal64.exe`, `MetaEditor64.exe`, `metatester64.exe`, `Terminal.ico`, `Sounds\`) into
     `%LOCALAPPDATA%\TradeAxis Connector\Terminals\<name>`. `Config`, `Profiles`, `Bases`, `MQL5`, logs and every AppData data folder are
     never copied, so no saved login, server list, chart or setting crosses over. An existing folder is never overwritten; a failed copy
     leaves nothing behind. No administrator rights.
  2. **Start it and sign in**: the copy is started in MT5's portable mode (`/portable`), so all of its data stays in its own folder.
     Start-menu and desktop shortcuts "MetaTrader 5 - <name> (TradeAxis)" keep `/portable`: always reopen it with them. You sign in to the
     other account in MT5's own login window; the connector never asks for or sees the password.
  3. **Connect it**: the window watches that terminal, shows the account it is signed in to, and **Connect this account** opens the usual
     browser approval.
  Only terminals created here are ever started by the connector (a worker still only attaches to a running terminal). Terminals created
  here are detected even when closed. Remove one by deleting its folder and its two shortcuts. The broker's own installer into a new
  folder remains available ("Use the broker's installer instead").
- Each authorized account has its own worker process, its own sequence, cursor, heartbeat, retry and status. If one terminal closes or
  crashes, only that account goes Offline; the others keep syncing, and it catches up when the terminal is back.
- If you switch a terminal to another account, the connector stops reporting the old one (Offline / account switched) and never sends the
  new account's data under the old token. Authorize the new account separately if you want it.
- Supported maximum: **8 terminals per connector** (`MAX_TERMINALS`). Measured with 4 at the same time (see Resources); more need more RAM
  for MT5 itself, not for the connector.

Per account: **Sync now**, **Pause / Resume**, **Reconnect**, **Disconnect**. Device level: **Settings → Disconnect this PC…** revokes
every token of this connector and clears them locally. Tray icon: Open, status, Pause all / Resume all, Settings, Exit.

## Settings

TradeAxis address (default `http://localhost:3000`; plain `http` only for this PC, `https` for any other host), positions interval (2–10 s, default 3),
account interval (5–30 s, default 10), low-resource mode (10 s / 30 s; live figures every 2 s). These
intervals apply only while TradeAxis does not accept live figures: otherwise prices move every second and are saved every 31 s (mt5-integration.md,
"P2J-R1-R"), automatic reconnect, start with Windows (writes or removes the
`HKCU\...\Run` entry only when you change it), theme. Chart screenshots are set only in the web app. Saved in
`%LOCALAPPDATA%\TradeAxis Connector\settings.json`.

## Troubleshooting

| Problem | What to do |
|---|---|
| No account in **Add MT5 account** | MT5 must be running and signed in (bottom-right shows the ping, not "No connection"). Click **Scan again**. |
| "No match" in the browser | Add the account in TradeAxis with the same login, exact server and currency, or fix a typo there. |
| Browser says the request expired | Choose **Add MT5 account** again; requests last 10 minutes. |
| Connector stays "Waiting for approval" | Finish the browser page; check the match code is the same; check Server URL in Settings. |
| Offline | The terminal is closed or not signed in. Open it; the connector reconnects on its own (backoff at most 20 s). |
| Stale | No successful sync for a while (server down, network). It retries with backoff; the last good data stays shown. |
| "Authorization expired or revoked" | Authorize the account again. |
| Different account than expected | The terminal was switched. Switch it back, or authorize the new account. |
| Windows blocks the installer | Unsigned app, see Install step 3. |
| Setup says the connector is still open | Tray icon → **Exit**, then **Retry**. MT5 can stay open. |
| Logs | `%LOCALAPPDATA%\TradeAxis Connector\logs` (secrets are redacted). |

## Architecture

- **Excluded module (P2K.3):** Pillow's `ImageMath` has an open advisory with no fixed version. The connector never uses it, so the build leaves
  it out. This and the P2K.2 redirect fix ship with the next tested installer; the published 1.3.0 is unchanged.
- **App:** Python 3.12 packaged with PyInstaller (one folder, all dependencies inside) and an Inno Setup 6 installer. UI in tkinter, tray
  via pystray, MT5 data via the official `MetaTrader5` Python package (5.0.6231), which talks to a running terminal over its local IPC.
- **One process per terminal** (`multiprocessing`, spawn). The MT5 package keeps one terminal connection per process, so separate
  processes are the only way to read several terminals at once without one overwriting another. The supervisor in the UI process starts,
  watches and restarts them (backoff), at most 8, and at most 4 probes at once during detection.
- **Worker loop** (`worker.py`): attach to the terminal by path (`initialize(path, timeout)`, no login arguments, never launches MT5);
  check identity (login + server + trade mode) before and after every read; positions and orders every 2–10 s (sent immediately on a
  structural change, prices on the cadence), account every 5–30 s, deals every 5 s with a 7-day resend window, heartbeat 60 s,
  backfill from the start on first connect.
- **Server** (no new tables, the P2J schema is reused):
  - `/connector/authorize` (page) → `authorizeDesktopAction` → one `connector_devices` row per account in state `pairing`, bound to
    the account, the MT5 login/server/currency and `sha256("desktop:v1:" + challenge + ":" + login + ":" + server + ":" + currency)`,
    10 minutes.
  - `POST /api/connector/v1/desktop/claim` (verifier + terminal identities) → the server recomputes the hash per identity, checks login,
    server, currency, trade mode and that the account is still active, then activates the device and returns a token once
    (single-use). Other devices of that account are revoked.
  - `POST /api/connector/v1/sync` (unchanged P2J ingestion), `POST /api/connector/v1/revoke` (the connector revokes its own token).
  - Floating-only changes are stored as a snapshot at most every 30 s; balance changes at once; the 15-minute series is unchanged.
  - Tokens idle for 90 days are revoked at their next use.
- **Pages:** synced trades go through the same engine as before, so Overview, Accounts, Account Details, Prop Firms, Calendar, Journal,
  Analytics, Strategies, Monthly Analytics, Reports and charts need no change. Portfolio totals keep Real/Demo apart and disclose stale
  accounts as in P2J.

## Security and privacy

- **The MT5 Python API can trade** (`order_send`, `order_check`, positions close helpers, `login`). The connector neutralizes these at start
  and wraps the module in an allow-list (`readonly.py`) that refuses any other call; a test scans the source for any trade call.
  TradeAxis never places, changes, cancels or closes an order and never switches an account.
- No broker password is asked for, read, stored or sent. No MT5 file is read for credentials. No Supabase key of any kind is in the app.
- Device authorization: the verifier (32 random bytes) stays on the PC; the browser only sees its SHA-256; the signed-in owner approves
  each account; the claim is single-use and expires after 10 minutes; claims are rate limited; the server re-checks the account identity.
- Tokens: shown once, stored on the PC with Windows DPAPI (current user), stored as SHA-256 on the server, revocable per account (web or
  connector) and per device (connector), idle-expiry 90 days. Revoked or expired → 401 → the connector deletes the token.
- Sequence numbers are saved before sending (replay and duplicate protection; the server refuses an older sequence).
- The app opens no listening port. It talks only to the configured TradeAxis URL; HTTPS is required for any non-local host.
- Sign-in return path: only `/connector/authorize?…` is accepted as `next` (no open redirect).
- Logs redact tokens and verifiers.
- Installer integrity (verified 2026-12-24): the published `TradeAxisConnectorSetup.exe` and the copy the owner downloaded have the same
  SHA-256 as `TradeAxisConnectorSetup.exe.sha256`, and the installed `TradeAxisConnector.exe` is byte-identical to the build output.
  Check a download with PowerShell: `Get-FileHash .\TradeAxisConnectorSetup.exe -Algorithm SHA256` and compare with the `.sha256` file
  served next to it. The hash only proves the file matches what this TradeAxis serves; it does not prove who built it.
- Unsigned application, what it means: Windows shows "Unknown publisher" and SmartScreen warns; Windows cannot tell a tampered copy from
  the original by itself; antivirus may be more suspicious of a PyInstaller app. Mitigations today: per-user install (no admin), download
  only from your own TradeAxis, compare the SHA-256.
- Required before any automatic or remote update (not built; needs owner approval and a purchase): an Authenticode code-signing
  certificate (OV or EV) used for both the app and the installer, with RFC 3161 timestamping; an update manifest served over HTTPS that
  names version, size and SHA-256, itself signed with a key held outside the TradeAxis server; the connector verifies the manifest
  signature, the file hash and the Authenticode publisher before running an installer, never downgrades, and never updates silently
  without the owner's consent; reproducible builds from a tagged commit in CI with the hash published in the release notes.
- Residual risks: the installer is unsigned and has no automatic updater (a new version is installed over the old one with the same
  installer; settings and tokens are kept). Anyone with the Windows user session can read the account data the connector shows and
  use its tokens, as with any signed-in desktop app; revoke from TradeAxis if the PC is lost.

## Resources (measured 2026-12-24, owner's PC, 7.7 GB RAM)

| Measure | Result |
|---|---|
| Installer | 20.6 MB; installed 72.2 MB (999 files); build 82 s; silent install 9.3 s |
| App start | window in 466 ms; terminal probe 762 ms; detection 78 ms |
| Memory | UI 33–38 MB working set; each worker 23 MB working set (122 MB private) |
| CPU, 1 real terminal | 2.84 s over 120 s = 2.4 % of one core (0.6 % of the 4-core PC); MT5 itself 3.58 s |
| Backfill, real ACG demo | 76 deals / 37 closed positions in 1.37 s |
| Latency, real ACG demo, 180 s | p50 63 ms, p95 266 ms, max 1.3 s; 58 messages (57 position updates) |
| 4 terminals at once (synthetic terminals, real HTTP + DB, 120 s) | 19.5 messages/min/account; p50 88 ms, p95 475 ms (dev server); worker CPU 0.21–0.26 % each; ~2 snapshots/min/account with open floating P&L; 1 sync run per history pass |

Offline detection after closing MT5: 47 s; reconnect after reopening: within the 20 s backoff cap. Network: a few KB per message.
Recommendation: 1–4 accounts on an 8 GB PC (MT5 terminals use far more memory than the connector); more on 16 GB. No VPS is needed;
the PC must be on for live sync. Cost: none beyond the existing Supabase/Vercel plans; server load grows with accounts × open positions
(about 20 requests and 2 snapshot rows per minute per account with open trades, 1 per minute when idle).

## Updating and closing (P2J-R1-FIX, 1.1.1)

Why 1.0.0/1.1.0 could not be updated while running (reproduced with the Setup log): closing the window only hides it to the tray, and each
terminal's worker is the same exe without any window, holding `python312.dll` and the MetaTrader5 module. Windows' Restart Manager can close
neither, so Setup stopped with "unable to automatically close all applications". Uninstalling to work around it deleted the data folder.

`build/installer.iss` now does it itself (`CloseApplications=no`):

1. Signals `Local\TradeAxisConnector.Quit`; the app stops its workers (checkpoints are on disk before each send, MT5 is detached) and exits.
2. 1.0.0/1.1.0 do not listen: their app process, which holds no sync state, is ended and the workers save and stop by themselves.
   Only processes whose program file is the installed `TradeAxisConnector.exe` are touched. If one remains, Setup says so and offers Retry.
3. Moves the old version to `{app}\.previous`, which Windows allows only when no file is in use; restores and reopens it on cancel or
   error. If Setup itself is killed, the next Setup finds `.previous` and completes the update.
4. Opens the connector again (in the tray after a silent Setup).

Acceptance on Windows 11 with the real installers, a signed-in MT5 and a local stand-in server: fresh install, update while closed, in the
tray, with workers synchronizing, from 1.1.0, cancelled, blocked by a locked file, Setup killed, uninstall, second start. Tokens, sequence,
cursor, pause, settings and startup entry kept; no message refused; the MT5 process unchanged throughout.

Closing the window keeps synchronizing; **Exit connector** (window) or **Exit** (tray) stops it completely.

## Building the installer (maintainers)

`powershell -ExecutionPolicy Bypass -File connector-desktop\build\build.ps1` creates a venv, installs pinned dependencies
(`requirements.txt`, `requirements-dev.txt`), runs the tests, runs PyInstaller and Inno Setup 6 (`winget install JRSoftware.InnoSetup`),
and copies `TradeAxisConnectorSetup.exe`, its `.sha256` and a `.json` (version, size, hash) to `public/connector/` (git-ignored; not committed).
The version has one source, `tradeaxis_connector/__init__.py`; `build/version.txt` is checked against it by a test. Tests only:
`connector-desktop\.venv\Scripts\python -m pytest connector-desktop\tests`.

## Limitations and pending

- Real multi-terminal acceptance is pending: only one real account (ACG Free Trial 50K demo) exists. The guided setup was run for real
  (portable copy of the installed MT5 created, started, detected, closed; the existing installation and its data unchanged), but signing a
  second terminal in needs a second account from the owner. Simultaneous 2–4 terminals and one-terminal failure were tested with synthetic
  terminals only (`test_terminals_are_independent`).
- Automatic chart screenshots (P2J-R1): optional, see "Automatic screenshots" below and `automatic-screenshots.md`.
- Original SL/TP comes from the opening order. Trades whose stop was set after entry have no original risk: Realized R = N/A (true for
  all 38 trades of the ACG test account).
- Pause is reported to the server (P2J-R1) and the web shows Paused; a connector that vanishes without pausing still becomes Stale, then Offline.
- A newly detected account needs a browser approval; there is no silent add.
- Device grouping is local: the web revokes per account; "Disconnect this PC…" in the connector revokes all of its accounts.
- Unsigned installer, no auto-update, Windows only.

## Account states in the connector (1.3.0)

| State | Meaning |
|---|---|
| Ready to sync | The account is open in MT5; click Sync This Account |
| Waiting for MT5 | No running terminal is signed in to it; its last data stays in TradeAxis |
| Synchronizing, Connected | As reported by TradeAxis, not by the connector alone |
| Paused, Stale, Offline | Paused by you; no confirmed synchronization for 3 minutes; terminal closed |

## Automatic screenshots (P2J-R1, version 1.1.0)

Optional and off by default. Consent is given in the web (Account Details > Connection). Then **More > Install the screenshot component…** copies the
capture-only EA into the selected terminal's `MQL5\Experts\TradeAxis`; the user attaches it to one chart. The account shows
Off, Not installed, Ready, Capturing, Uploading, Saved, Unavailable, Failed or Not permitted by the broker. Pause also stops capture. Each
account has its own control file, queue (`%LOCALAPPDATA%\TradeAxis\captures`, 50 images + 2,000 records, 7 days) and errors.

Install stays disabled until TradeAxis has switched capture on for the account. It is never enabled for an Alpha Capital Group Free Trial,
which the server refuses, or where MT5 reports Expert Advisors disabled (`not_permitted`). A burst beyond the queues is recorded as
`unavailable: queue_full`; nothing is dropped silently. Details: `automatic-screenshots.md`.
