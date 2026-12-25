"use client";

import { Check, ChevronRight, Download, ExternalLink, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge, Notice, PanelHead } from "@/components/common/primitives";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import type { BadgeTone } from "@/components/ui/badge";
import { syncTime, type SyncState } from "@/lib/connector/state";
import { isActive, type Account } from "@/lib/domain/types";
import { NY_CLOSE_ZONE } from "@/lib/mt5-import";
import { cn } from "@/lib/utils";
import type { ConnectorData, DeviceSummary } from "@/server/dal/connector";
import type { InstallerInfo } from "@/server/installer";
import {
  approveDeviceAction, createPairingAction, disconnectAccountAction, installerInfoAction, loadConnectorsAction, requestSyncAction, revokeDeviceAction,
} from "@/server/actions/connector";
import { loadAccountsAction } from "@/server/actions/accounts";
import { loadTradingAction } from "@/server/actions/trading";
import { putSaved, putSavedTrades } from "@/state/workspace-store";

/** Polls only while the panel is open, every 5 seconds, for at most 10 minutes (the life of a pairing code). */
const POLL_MS = 5_000;
/** Remembered in this browser after an authorization (never after a mere download), so Connect MT5 leads with Open Connector. */
export const INSTALLED_KEY = "tradeaxis.connector.installed";
/** The Windows installer (built from connector-desktop/, see docs/backend/desktop-connector.md) and the link it registers to open the app. */
export const INSTALLER_URL = "/connector/TradeAxisConnectorSetup.exe";
export const OPEN_URL = "tradeaxis-connector://open";
const POLL_FOR_MS = 10 * 60_000;
export const ZONES = [
  { value: "", label: "Select the broker server time zone" },
  { value: NY_CLOSE_ZONE, label: "New York close (UTC+2 winter, UTC+3 US summer)" },
  { value: "UTC", label: "UTC" },
  { value: "Europe/London", label: "Europe/London" },
  { value: "Europe/Athens", label: "Europe/Athens" },
  { value: "Asia/Manila", label: "Asia/Manila" },
];

/** Personal mode: the server's accounts and trades after a connection change or a sync, so every page recalculates from saved records. */
export async function refreshFromServer() {
  const [accounts, trading] = await Promise.all([loadAccountsAction(), loadTradingAction()]);
  if (accounts.ok) putSaved(accounts.data);
  if (trading.ok) putSavedTrades(trading.data.trades);
  return accounts.ok && trading.ok;
}

const modeLabel = (mode: string | null) => ({ demo: "Demo", contest: "Contest", real: "Real" })[mode ?? ""] ?? "Not reported";
export const maskedLogin = (login: string) => (login.length > 4 ? `••••${login.slice(-4)}` : login);
export const syncTone = (state: SyncState | undefined): BadgeTone =>
  state === "connected" ? "received" : state === "failed" ? "breached" : state === "connecting" || state === "synchronizing" || state === "stale" ? "pending" : "neutral";

/** A saved account with no working connector: never paired, or disconnected. It can be connected; it is never created again. */
export const canConnect = (account: Account) => isActive(account) && (!account.connection?.sync || ["not_connected", "disconnected"].includes(account.connection.sync.state));

const STEPS = [
  { title: "Install TradeAxis Connector", text: "A small Windows app. Nothing to set up in MT5." },
  { title: "Select detected MT5 accounts", text: "It finds the MT5 terminals open on this PC." },
  { title: "Authorize and synchronize", text: "Approve in the browser. Sync starts by itself." },
];

/**
 * Pairing is per MT5 terminal; approval links the connector to the saved account matching its login, server and currency.
 * With `account`, the panel names that existing account so the owner pairs from the right terminal. It never creates an account.
 */
export function Mt5ConnectPanel({ onClose, account }: { onClose: () => void; account?: Account }) {
  const [data, setData] = useState<ConnectorData | null>(null);
  const [installer, setInstaller] = useState<InstallerInfo | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState({ error: false, text: "" });
  const [busy, setBusy] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [tried, setTried] = useState<"download" | "open" | null>(null);
  const [help, setHelp] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  const load = useCallback(async () => {
    const result = await loadConnectorsAction();
    if (result.ok) setData(result.data);
    else setMessage({ error: true, text: result.error });
  }, []);

  useEffect(() => {
    const first = setTimeout(() => {
      void load();
      void installerInfoAction().then((result) => result.ok && setInstaller(result.data));
      try {
        setInstalled(localStorage.getItem(INSTALLED_KEY) === "1");
      } catch {
        /* storage unavailable: offer the download */
      }
    }, 0);
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > POLL_FOR_MS) clearInterval(timer);
      else if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  async function newCode() {
    setBusy(true);
    const result = await createPairingAction();
    setBusy(false);
    if (result.ok) {
      setCode(result.data);
      setMessage({ error: false, text: "" });
    } else setMessage({ error: true, text: result.error });
  }

  const pending = data?.devices.filter((d) => d.status === "pending") ?? [];
  const active = data?.devices.filter((d) => d.status === "active") ?? [];
  // Only what the server received counts as connected; an opened app or a download never does.
  const sync = account ? data?.sync[account.id] : undefined;
  const connected = sync?.state === "connected";
  const step = connected ? 3 : pending.length ? 2 : installed ? 1 : 0;
  const download = (primary: boolean) => (
    <a className={buttonVariants({ variant: primary ? "primary" : "default" })} href={INSTALLER_URL} download onClick={() => setTried("download")}>
      <Download aria-hidden="true" /> Download Connector
    </a>
  );
  const openApp = (primary: boolean) => (
    <a className={buttonVariants({ variant: primary ? "primary" : "default" })} href={OPEN_URL} onClick={() => setTried("open")}>
      <ExternalLink aria-hidden="true" /> Open Connector
    </a>
  );
  return (
    <Card className="panel connect-panel" role="region" aria-label="Connect MetaTrader 5" data-testid="mt5-connect-panel">
      <PanelHead title="Connect MetaTrader 5" description="Read-only sync of trades, balance and open positions. Your MT5 password is never needed.">
        <Button size="iconSmall" variant="ghost" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></Button>
      </PanelHead>
      <div className="mt5-connect">
        {account && (
          <p className="mt5-target" data-testid="connect-target">
            <span>For <b>{account.label}</b></span>
            <span>{`${account.server} · MT5 ${maskedLogin(account.login)}`}</span>
            {connected && <Badge label="Connected" tone="received" />}
          </p>
        )}
        <ol className="mt5-steps" aria-label="Steps">
          {STEPS.map(({ title, text }, index) => (
            <li key={title} className={cn(index < step && "done", index === step && "current")} aria-current={index === step ? "step" : undefined}>
              <span className="mt5-step-mark">{index < step ? <Check aria-label="Done" /> : index + 1}</span>
              <span className="min-w-0"><b>{title}</b><span className="mt5-step-text">{text}</span></span>
            </li>
          ))}
        </ol>
        <div className="mt5-actions" data-testid="desktop-connector">
          <div className="financial-actions">
            {installed ? <>{openApp(true)}{download(false)}</> : <>{download(true)}{openApp(false)}</>}
          </div>
          {installer && (
            <span className="mt5-version" data-testid="installer-info">{`Version ${installer.version} · ${(installer.bytes / 1_048_576).toFixed(1)} MB · Windows 64-bit`}</span>
          )}
        </div>
        <div role="status">
          {tried === "download" && (
            <Notice className="mt5-hint">
              <span>Run <b>TradeAxisConnectorSetup.exe</b> from your downloads. It also updates a connector that is already running. Then choose Open Connector.</span>
            </Notice>
          )}
          {tried === "open" && (
            <Notice className="mt5-hint">
              <span>Your browser was asked to open the connector. <b>Nothing opened?</b> It may not be installed on this PC: download it, run Setup, then try again.</span>
              <Button size="small" onClick={() => setHelp(true)}>Troubleshooting</Button>
            </Notice>
          )}
          {message.text && <Notice className={cn("mt5-hint", message.error && "warning")}>{message.text}</Notice>}
        </div>
        {pending.map((d) => (
          <PendingDevice key={d.id} device={d} onDone={(next, text) => { setData(next); setMessage({ error: false, text }); setCode(null); void refreshFromServer(); }} onError={(text) => setMessage({ error: true, text })} />
        ))}
        <div className="mt5-more">
          <Disclosure title="Troubleshooting" open={help} onToggle={setHelp}>
            <ul>
              <li><b>Windows shows a warning.</b> The installer is not code-signed yet. Continue only with a file downloaded from this page.</li>
              <li><b>Setup cannot close the connector.</b> Right-click its icon near the clock, choose Exit, then click Retry. MT5 can stay open.</li>
              <li><b>No account is listed.</b> Open MetaTrader 5, sign in, then choose Scan again in the connector.</li>
              <li><b>Open Connector does nothing.</b> Start TradeAxis Connector from the Windows Start menu, or run Setup again.</li>
            </ul>
            {installer && (
              <div className="mt5-hash">
                <span>SHA-256 of the installer (check with <code>Get-FileHash</code> in PowerShell)</span>
                <code data-testid="installer-sha256">{installer.sha256}</code>
              </div>
            )}
          </Disclosure>
          <Disclosure title="Advanced connection options">
            <p>
              <b>MT5 Expert Advisor (manual pairing).</b> Only if you cannot use TradeAxis Connector. Brokers and prop firms may restrict or forbid
              Expert Advisors: use it only where yours permits it.
            </p>
            <ol>
              <li>
                <a href="/connector/TradeAxisConnector.mq5" download>Download TradeAxisConnector.mq5</a>, copy it to MQL5 → Experts (File → Open Data
                Folder) and compile it in MetaEditor (F7).
              </li>
              <li>In Tools → Options → Expert Advisors, allow WebRequest for <code>{origin}</code>. Algo Trading can stay off.</li>
              <li>
                Attach it to a chart, set <i>ServerUrl</i> to <code>{origin}</code> and <i>PairingCode</i> to a new code, then approve the account here.
              </li>
            </ol>
            {code ? (
              <p>Code <code className="pairing-code" data-testid="pairing-code">{code.code}</code> Single use, valid until {syncTime(code.expiresAt)}.</p>
            ) : (
              <Button size="small" disabled={busy} onClick={newCode}>Create pairing code</Button>
            )}
            {active.length > 0 && (
              <div className="mt5-devices">
                <b>Authorized connectors</b>
                {active.map((d) => (
                  <div key={d.id}>
                    <span>{`${d.server ?? "Unknown server"} · MT5 ${maskedLogin(d.login ?? "?")} · last message ${syncTime(d.lastSeenAt)}`}</span>
                    <Button
                      size="small"
                      aria-label={`Revoke the connector of MT5 ${maskedLogin(d.login ?? "?")}`}
                      onClick={async () => {
                        const result = await revokeDeviceAction(d.id);
                        if (result.ok) setData(result.data);
                        setMessage(result.ok ? { error: false, text: "Connector revoked. Its token no longer works; synchronized records stay." } : { error: true, text: result.error });
                      }}
                    >
                      Revoke
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Disclosure>
        </div>
      </div>
    </Card>
  );
}

function Disclosure({ title, open, onToggle, children }: { title: string; open?: boolean; onToggle?: (open: boolean) => void; children: ReactNode }) {
  return (
    <details open={open} onToggle={(e) => onToggle?.(e.currentTarget.open)}>
      <summary><ChevronRight aria-hidden="true" />{title}</summary>
      <div className="mt5-more-body">{children}</div>
    </details>
  );
}

function PendingDevice({ device, onDone, onError }: { device: DeviceSummary; onDone: (data: ConnectorData, text: string) => void; onError: (text: string) => void }) {
  const [zone, setZone] = useState(device.suggestedZone ?? "");
  const [busy, setBusy] = useState(false);
  const match = device.match;
  const mismatch = match && "accountId" in match && device.tradeMode && (device.tradeMode === "real") !== (match.environment === "real");
  return (
    <div className="mt5-pending" data-testid="pending-connector">
      <div>
        <h3>{`MT5 ${device.login} · ${device.server}`}</h3>
        <div className="conn-detail">
          {`${device.company || "Broker not reported"} · ${device.currency} · MT5 reports ${modeLabel(device.tradeMode)} · ${device.marginMode === "netting" ? "Netting" : device.marginMode === "hedging" ? "Hedging" : "Exchange"}`}
        </div>
        {match && "accountId" in match ? (
          <p className="conn-detail">
            Matches <b>{match.label}</b> ({match.environment === "demo" ? "Demo" : "Real"} in TradeAxis; that classification is kept).
            {mismatch && " MT5 reports a different trade mode: check the account before approving."}
          </p>
        ) : (
          <Notice className="warning">{match?.problem ?? "This connector reported no account."}</Notice>
        )}
        <Field label="Broker server time zone" htmlFor={`zone-${device.id}`} help={device.suggestedZone ? "Suggested from the terminal's current server time. Confirm it." : "MT5 does not name its server zone. Choose it."}>
          <NativeSelect id={`zone-${device.id}`} value={zone} options={ZONES} onValueChange={setZone} />
        </Field>
      </div>
      <div className="financial-actions">
        <Button
          size="small"
          variant="primary"
          disabled={busy || !zone || !(match && "accountId" in match)}
          onClick={async () => {
            setBusy(true);
            const result = await approveDeviceAction(device.id, zone);
            setBusy(false);
            if (result.ok) onDone(result.data, "Approved. The connector starts synchronizing at its next message, within a minute.");
            else onError(result.error);
          }}
        >
          Approve and start sync
        </Button>
        <Button
          size="small"
          disabled={busy}
          onClick={async () => {
            const result = await revokeDeviceAction(device.id);
            if (result.ok) onDone(result.data, "Connector refused and revoked.");
            else onError(result.error);
          }}
        >
          Refuse
        </Button>
      </div>
    </div>
  );
}

/** Sync now and Disconnect for an account with a connector. Shown only for an account that has one. */
export function ConnectorActions({ account, onMessage, compact = false }: { account: Account; onMessage: (text: string) => void; compact?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const sync = account.connection?.sync;
  if (!sync || sync.state === "not_connected") return null;
  const live = sync.state !== "disconnected" && sync.state !== "connecting";
  return (
    <>
      {live && !(compact && sync.state === "offline") && (
        <Button
          size="small"
          onClick={async () => {
            const result = await requestSyncAction(account.id);
            onMessage(result.ok ? "Sync requested. The connector resends at its next message, within a minute." : result.error);
          }}
        >
          Sync now
        </Button>
      )}
      {!compact && <Button size="small" onClick={async () => onMessage((await refreshFromServer()) ? "Updated from the server." : "Could not reach the server.")}>Refresh</Button>}
      {live &&
        (confirming ? (
          <Button
            size="small"
            variant="destructive"
            onClick={async () => {
              const result = await disconnectAccountAction(account.id);
              setConfirming(false);
              if (result.ok) await refreshFromServer();
              onMessage(result.ok ? "Disconnected. Every synchronized trade, journal entry and snapshot stays." : result.error);
            }}
          >
            Confirm disconnect
          </Button>
        ) : (
          <Button size="small" onClick={() => setConfirming(true)}>Disconnect</Button>
        ))}
    </>
  );
}
