"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Notice, PanelHead } from "@/components/common/primitives";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { syncTime } from "@/lib/connector/state";
import { isActive, type Account } from "@/lib/domain/types";
import { NY_CLOSE_ZONE } from "@/lib/mt5-import";
import type { ConnectorData, DeviceSummary } from "@/server/dal/connector";
import {
  approveDeviceAction, createPairingAction, disconnectAccountAction, loadConnectorsAction, requestSyncAction, revokeDeviceAction,
} from "@/server/actions/connector";
import { loadAccountsAction } from "@/server/actions/accounts";
import { loadTradingAction } from "@/server/actions/trading";
import { putSaved, putSavedTrades } from "@/state/workspace-store";

/** Polls only while the panel is open, every 5 seconds, for at most 10 minutes (the life of a pairing code). */
const POLL_MS = 5_000;
/** Remembered in this browser after an authorization, so Connect MT5 offers "Open TradeAxis Connector" instead of another download. */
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

/** A saved account with no working connector: never paired, or disconnected. It can be connected; it is never created again. */
export const canConnect = (account: Account) => isActive(account) && (!account.connection?.sync || ["not_connected", "disconnected"].includes(account.connection.sync.state));

/**
 * Pairing is per MT5 terminal; approval links the connector to the saved account matching its login, server and currency.
 * With `account`, the panel names that existing account so the owner pairs from the right terminal. It never creates an account.
 */
export function Mt5ConnectPanel({ onClose, account }: { onClose: () => void; account?: Account }) {
  const [data, setData] = useState<ConnectorData | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState({ error: false, text: "" });
  const [busy, setBusy] = useState(false);
  const [installed, setInstalled] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  const load = useCallback(async () => {
    const result = await loadConnectorsAction();
    if (result.ok) setData(result.data);
    else setMessage({ error: true, text: result.error });
  }, []);

  useEffect(() => {
    const first = setTimeout(() => {
      void load();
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
  const known = data?.devices.filter((d) => d.status === "active" || d.status === "revoked").slice(0, 10) ?? [];
  return (
    <Card className="panel" role="region" aria-label="Connect MT5" data-testid="mt5-connect-panel">
      <PanelHead title="Connect MT5" description="Read-only. TradeAxis never asks for your MT5 password and never places, changes or closes a trade.">
        <Button size="small" onClick={onClose}>Close</Button>
      </PanelHead>
      {account && (
        <p className="conn-detail connect-target" data-testid="connect-target">
          For <b>{account.label}</b> · MT5 #{account.login} · {account.server}. Use the connector in that account&apos;s terminal; approval links it to
          this saved account. No new account is created.
        </p>
      )}
      <div className="desktop-connector" data-testid="desktop-connector">
        <h4>TradeAxis Connector for Windows (recommended)</h4>
        <ol className="mt5-steps">
          <li><b>{installed ? "Open TradeAxis Connector." : "Download and install TradeAxis Connector."}</b> No Python, no settings and nothing to add to a chart.</li>
          <li><b>It finds your MT5 terminals</b> and the account each one is signed in to, and opens this site to authorize them.</li>
          <li><b>Approve the accounts here.</b> Synchronization starts at once and keeps running while MT5 and the connector are open.</li>
        </ol>
        <div className="financial-actions">
          {installed ? (
            <>
              <a className={buttonVariants({ variant: "primary" })} href={OPEN_URL}>Open TradeAxis Connector</a>
              <a className="conn-detail" href={INSTALLER_URL} download>Download again</a>
            </>
          ) : (
            <>
              <a className={buttonVariants({ variant: "primary" })} href={INSTALLER_URL} download>Download TradeAxis Connector</a>
              <a className="conn-detail" href={OPEN_URL}>Already installed? Open it</a>
            </>
          )}
        </div>
      </div>
      <details className="ea-fallback">
        <summary>Fallback: MT5 Expert Advisor (manual pairing)</summary>
        <ol className="mt5-steps">
          <li>
            <b>Install the connector.</b>{" "}
            <a href="/connector/TradeAxisConnector.mq5" download>Download TradeAxisConnector.mq5</a>. In MT5: File → Open Data Folder → MQL5 → Experts,
            copy the file there, open it in MetaEditor and press Compile (F7). In Tools → Options → Expert Advisors, tick “Allow WebRequest for
            listed URL” and add <code>{origin}</code>. Algo Trading can stay off: the connector never trades.
          </li>
          <li>
            <b>Pair it.</b> Attach the connector to any chart of the account, set <i>ServerUrl</i> to <code>{origin}</code> and paste this code in{" "}
            <i>PairingCode</i>.{" "}
            {code ? (
              <span>
                Code <code className="pairing-code" data-testid="pairing-code">{code.code}</code>, valid until {syncTime(code.expiresAt)}, single use.
              </span>
            ) : (
              <Button size="small" variant="primary" disabled={busy} onClick={newCode}>Create pairing code</Button>
            )}
          </li>
          <li><b>Approve the account</b> it reports, below. Nothing is synchronized before your approval.</li>
        </ol>
      </details>
      <div role="status">{message.text && <Notice className={message.error ? "warning" : undefined}>{message.text}</Notice>}</div>
      {pending.map((d) => (
        <PendingDevice key={d.id} device={d} onDone={(next, text) => { setData(next); setMessage({ error: false, text }); setCode(null); void refreshFromServer(); }} onError={(text) => setMessage({ error: true, text })} />
      ))}
      {known.length > 0 && (
        <div className="conn-devices">
          <h4>Connectors</h4>
          {known.map((d) => (
            <div key={d.id} className="conn-detail">
              {`MT5 ${d.login ?? "?"} · ${d.server ?? "?"} · ${d.status === "active" ? `last message ${syncTime(d.lastSeenAt)}` : `revoked ${syncTime(d.revokedAt)}`}`}{" "}
              {d.status === "active" && (
                <Button
                  size="small"
                  onClick={async () => {
                    const result = await revokeDeviceAction(d.id);
                    if (result.ok) setData(result.data);
                    setMessage(result.ok ? { error: false, text: "Connector revoked. Its token no longer works; synchronized records stay." } : { error: true, text: result.error });
                  }}
                >
                  Revoke
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function PendingDevice({ device, onDone, onError }: { device: DeviceSummary; onDone: (data: ConnectorData, text: string) => void; onError: (text: string) => void }) {
  const [zone, setZone] = useState(device.suggestedZone ?? "");
  const [busy, setBusy] = useState(false);
  const match = device.match;
  const mismatch = match && "accountId" in match && device.tradeMode && (device.tradeMode === "real") !== (match.environment === "real");
  return (
    <div className="connection-card" data-testid="pending-connector">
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
export function ConnectorActions({ account, onMessage }: { account: Account; onMessage: (text: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const sync = account.connection?.sync;
  if (!sync || sync.state === "not_connected") return null;
  const live = sync.state !== "disconnected" && sync.state !== "connecting";
  return (
    <>
      {live && (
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
      <Button size="small" onClick={async () => onMessage((await refreshFromServer()) ? "Updated from the server." : "Could not reach the server.")}>Refresh</Button>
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
      <Badge label={sync.label} tone={sync.state === "connected" ? "received" : sync.state === "failed" ? "breached" : sync.state === "connecting" || sync.state === "synchronizing" ? "pending" : "neutral"} />
    </>
  );
}
