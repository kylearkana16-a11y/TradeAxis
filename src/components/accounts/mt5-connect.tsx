"use client";

import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Notice } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import type { BadgeTone } from "@/components/ui/badge";
import { syncTime, type SyncState } from "@/lib/connector/state";
import { isActive, type Account } from "@/lib/domain/types";
import { NY_CLOSE_ZONE } from "@/lib/mt5-import";
import type { ConnectorData, DeviceSummary } from "@/server/dal/connector";
import type { InstallerInfo } from "@/server/installer";
import {
  approveDeviceAction, createPairingAction, disconnectAccountAction, requestSyncAction, revokeDeviceAction,
} from "@/server/actions/connector";
import { loadAccountsAction } from "@/server/actions/accounts";
import { loadTradingAction } from "@/server/actions/trading";
import { putSaved, putSavedTrades } from "@/state/workspace-store";

/** Remembered in this browser after an authorization (never after a mere download), so Connect MT5 leads with Open Connector. */
export const INSTALLED_KEY = "tradeaxis.connector.installed";
/** The Windows installer (built from connector-desktop/, see docs/backend/desktop-connector.md) and the link it registers to open the app. */
export const INSTALLER_URL = "/connector/TradeAxisConnectorSetup.exe";
export const OPEN_URL = "tradeaxis-connector://open";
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

interface ConnectMoreProps {
  data: ConnectorData | null;
  installer: InstallerInfo | null;
  help: boolean;
  onHelp: (open: boolean) => void;
  onData: (data: ConnectorData) => void;
  onMessage: (message: { error: boolean; text: string }) => void;
}

/** Help, and the older ways to connect: the Expert Advisor's own pairing code and the authorized connectors. */
export function ConnectMore({ data, installer, help, onHelp, onData, onMessage }: ConnectMoreProps) {
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const active = data?.devices.filter((d) => d.status === "active" && d.login) ?? [];
  async function newCode() {
    setBusy(true);
    const result = await createPairingAction();
    setBusy(false);
    if (result.ok) {
      setCode(result.data);
      onMessage({ error: false, text: "" });
    } else onMessage({ error: true, text: result.error });
  }
  return (
        <div className="mt5-more">
          <Disclosure title="Troubleshooting" open={help} onToggle={onHelp}>
            <ul>
              <li><b>Windows shows a warning.</b> The installer is not code-signed yet. Continue only with a file downloaded from this page.</li>
              <li><b>Setup cannot close the connector.</b> Right-click its icon near the clock, choose Exit, then click Retry. MT5 can stay open.</li>
              <li><b>The code is refused.</b> It works once and for 10 minutes, and a newer code replaces it. Generate a new one.</li>
              <li><b>Waiting for MT5.</b> Open MetaTrader 5 on that PC and sign in to the account; the connector notices it, then click Sync This Account.</li>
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
                        if (result.ok) onData(result.data);
                        onMessage(result.ok ? { error: false, text: "Connector revoked. Its token no longer works; synchronized records stay." } : { error: true, text: result.error });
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

export function PendingDevice({ device, onDone, onError }: { device: DeviceSummary; onDone: (data: ConnectorData, text: string) => void; onError: (text: string) => void }) {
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
          busy={busy} disabled={!zone || !(match && "accountId" in match)}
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
