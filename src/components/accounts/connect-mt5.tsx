"use client";

import { Check, CircleAlert, Copy, Download, ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FirmIcon } from "@/components/common/firm-icon";
import { Badge, Notice } from "@/components/common/primitives";
import { SyncConsent } from "@/components/onboarding/sync-consent";
import { Button, buttonVariants } from "@/components/ui/button";
import { ModalDialog } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/input";
import { ProgressBar, Spinner, SuccessCheck } from "@/components/ui/motion";
import { NativeSelect } from "@/components/ui/native-select";
import { isDemo } from "@/lib/accounts/environment";
import { flowStage, PHASE_LABEL, targetStates, timeline, type ConnectTarget, type TargetState } from "@/lib/connector/connect-flow";
import { CONNECT_CODE, groupedCode } from "@/lib/connector/protocol";
import { isActive, type Account } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import type { ConnectorData } from "@/server/dal/connector";
import type { InstallerInfo } from "@/server/installer";
import { cancelConnectCodeAction, createConnectCodeAction, installerInfoAction, loadConnectorsAction } from "@/server/actions/connector";
import { markGuide } from "@/state/me-store";
import { toast } from "@/state/toasts";
import { useWorkspace } from "@/state/workspace-store";
import { ConnectMore, INSTALLED_KEY, INSTALLER_URL, maskedLogin, OPEN_URL, PendingDevice, refreshFromServer, syncTone, ZONES } from "./mt5-connect";

/** The window asks the server only while it is open and in view: quickly while a code is out, slowly otherwise. */
const POLL_MS = { idle: 5_000, connecting: 2_500 };

/** Why an account cannot be selected, or null. The server checks the same again. */
export function connectProblem(account: Account): string | null {
  if (account.platform !== "MT5") return "Not an MT5 account";
  if (!/^\d+$/.test(account.login.trim())) return "Its MT5 login is missing";
  if (!account.server.trim()) return "Its broker server is missing";
  return null;
}
const isConnected = (account: Account) => account.connection?.sync !== undefined && !["not_connected", "disconnected"].includes(account.connection.sync.state);
/** Records dated with a zone keep it; every other account needs the owner's choice, never a silent guess. */
const knownZone = (account: Account) => (account.connection?.lastSuccessAt || account.connection?.sync?.lastSuccessAt ? account.connection?.brokerTimezone || "" : "");

interface Issued { code: string; expiresAt: string; targets: ConnectTarget[] }

/**
 * P2J-R2 Connect MT5: choose saved accounts, make one connection code, enter it in TradeAxis Connector, synchronize. It never creates an
 * account and never asks for an MT5 password. Progress is read from the server's record of each account (connect-flow.ts); success is shown
 * only after the server accepted the account's complete synchronization.
 */
export function Mt5ConnectDialog({ onClose, account }: { onClose: () => void; account?: Account }) {
  const { accounts } = useWorkspace();
  const saved = useMemo(() => accounts.filter(isActive), [accounts]);
  const [data, setData] = useState<ConnectorData | null>(null);
  const [installer, setInstaller] = useState<InstallerInfo | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(account && !connectProblem(account) ? [account.id] : []));
  const [zones, setZones] = useState<Record<string, string>>({});
  const [issued, setIssued] = useState<Issued | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ error: false, text: "" });
  const [installed, setInstalled] = useState(false);
  const [tried, setTried] = useState<"download" | "open" | null>(null);
  const [help, setHelp] = useState(false);
  const [now, setNow] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  const states = useMemo(() => (issued && data ? targetStates(issued.targets, data.devices, issued.expiresAt, now) : null), [issued, data, now]);
  const stage = issued ? (states ? flowStage(states) : "waiting") : "select";

  const load = useCallback(async () => {
    const result = await loadConnectorsAction();
    if (result.ok) setData(result.data);
    else setMessage({ error: true, text: result.error });
    setNow(Date.now());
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
    return () => clearTimeout(first);
  }, [load]);
  const settled = stage === "finished" || stage === "stopped";
  useEffect(() => {
    if (settled) return;
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), issued ? POLL_MS.connecting : POLL_MS.idle);
    return () => clearInterval(timer);
  }, [load, issued, settled]);
  useEffect(() => {
    if (stage !== "waiting") return;
    const timer = setInterval(() => setNow(Date.now()), 1000); // the countdown
    return () => clearInterval(timer);
  }, [stage]);

  // The rest of the app reads the saved records again whenever another account got its first synchronization.
  const synchronized = states?.filter((s) => s.phase === "synchronized").length ?? 0;
  const redeemed = stage === "authorized" || stage === "finished";
  useEffect(() => {
    if (synchronized) void refreshFromServer().catch(() => undefined);
  }, [synchronized]);
  useEffect(() => {
    if (!redeemed) return;
    try {
      localStorage.setItem(INSTALLED_KEY, "1");
    } catch {
      /* only the order of two buttons depends on it */
    }
  }, [redeemed]);

  const eligible = saved.filter((a) => !connectProblem(a));
  const fresh = eligible.filter((a) => !isConnected(a));
  const selectable = fresh.length ? fresh : eligible;
  const all = selectable.length > 0 && selectable.every((a) => picked.has(a.id));
  const chosen = eligible.filter((a) => picked.has(a.id));
  const zoneOf = (a: Account) => knownZone(a) || zones[a.id] || "";
  const missingZone = chosen.filter((a) => !zoneOf(a));

  async function generate() {
    setBusy(true);
    setMessage({ error: false, text: "" });
    const result = await createConnectCodeAction(chosen.map((a) => ({ accountId: a.id, zone: zoneOf(a) })));
    if (result.ok) {
      const { code, expiresAt, devices } = result.data;
      setIssued({ code, expiresAt, targets: devices.map((d) => ({ accountId: d.accountId, deviceId: d.deviceId })) });
      await load();
      heading.current?.focus();
    } else setMessage({ error: true, text: result.error });
    setBusy(false);
  }
  async function cancel() {
    setBusy(true);
    const result = await cancelConnectCodeAction();
    setBusy(false);
    if (result.ok) {
      setData(result.data);
      setIssued(null);
      setMessage({ error: false, text: "Code cancelled. It no longer works." });
    } else setMessage({ error: true, text: result.error });
  }
  const restart = () => {
    const open = new Set(states?.filter((s) => s.phase !== "synchronized").map((s) => s.accountId));
    setPicked(open);
    setIssued(null);
    setMessage({ error: false, text: "" });
  };
  const toggle = (id: string) => setPicked((old) => {
    const next = new Set(old);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const step = stage === "select" ? 0 : stage === "waiting" || stage === "stopped" ? 1 : stage === "finished" ? 3 : 2;
  const pending = data?.devices.filter((d) => d.status === "pending") ?? [];
  const link = (primary: boolean) => buttonVariants({ variant: primary ? "primary" : "default", size: "small" });
  const download = (
    <a key="download" className={link(!installed)} href={INSTALLER_URL} download onClick={() => (setTried("download"), markGuide("download"))}><Download aria-hidden="true" /> Download Connector</a>
  );
  const openApp = <a key="open" className={link(installed)} href={OPEN_URL} onClick={() => setTried("open")}><ExternalLink aria-hidden="true" /> Open Connector</a>;

  return (
    <ModalDialog title="Connect MetaTrader 5" description="Read-only sync of trades, balance and open positions. Your MT5 password is never needed." onClose={onClose} testId="mt5-connect-panel" className="connect-panel">
      <SyncConsent>
      <div className="mt5-connect" data-stage={stage}>
        {account && (
          <p className="mt5-target" data-testid="connect-target">
            <span>For <b>{account.label}</b></span>
            <span>{`${account.server} · MT5 ${maskedLogin(account.login)}`}</span>
          </p>
        )}
        <ol className="mt5-steps" aria-label="Steps">
          {["Select accounts", "Enter the code", "Synchronize"].map((title, index) => (
            <li key={title} className={cn(index < step && "done", index === step && "current")} aria-current={index === step ? "step" : undefined}>
              <span className="mt5-step-mark">{index < step ? <Check aria-label="Done" /> : index + 1}</span>
              <b>{title}</b>
            </li>
          ))}
        </ol>
        <h3 ref={heading} tabIndex={-1} className="mt5-stage-title">
          {busy && stage === "select" ? "Generating connection code" : { select: "Which accounts do you want to connect?", waiting: "Enter this code in TradeAxis Connector", authorized: "Synchronizing your accounts", finished: "Successfully synchronized", stopped: "This code is no longer active" }[stage]}
        </h3>

        {stage === "select" && (
          <>
            <div className="connect-list" role="group" aria-label="MT5 accounts">
              <label className="connect-all">
                <Checkbox checked={all} disabled={busy || !selectable.length} onChange={() => setPicked(all ? new Set() : new Set(selectable.map((a) => a.id)))} />
                <span>Select All</span>
                <span className="muted">{`${chosen.length} of ${eligible.length} selected`}</span>
              </label>
              {saved.map((a) => {
                const problem = connectProblem(a);
                const on = picked.has(a.id);
                return (
                  <div key={a.id} className={cn("connect-row", on && "on")} data-testid="connect-account">
                    <label>
                      <Checkbox checked={on} disabled={busy || problem !== null} aria-label={`Select ${a.label}`} onChange={() => toggle(a.id)} />
                      <FirmIcon account={a} />
                      <span className="connect-row-text">
                        <span className="connect-row-name"><b>{a.label}</b> <Badge label={isDemo(a) ? "Demo" : "Real"} tone={isDemo(a) ? "neutral" : "info"} /></span>
                        <span className="conn-detail">{problem ?? `${a.server} · MT5 ${maskedLogin(a.login)}`}</span>
                      </span>
                      {isConnected(a) && <Badge label={a.connection!.sync!.label} tone={syncTone(a.connection!.sync!.state)} />}
                    </label>
                    {on && isConnected(a) && <p className="conn-detail">Its connector keeps working until the new code is used, then moves to the PC that used it.</p>}
                    {on && !knownZone(a) && (
                      <div className="connect-zone">
                        <label htmlFor={`connect-zone-${a.id}`}>Broker server time zone</label>
                        <NativeSelect id={`connect-zone-${a.id}`} className="h-8 text-xs" disabled={busy} value={zones[a.id] ?? ""} options={ZONES} onValueChange={(zone) => setZones((old) => ({ ...old, [a.id]: zone }))} />
                      </div>
                    )}
                  </div>
                );
              })}
              {!saved.length && <p className="live-empty">No saved account yet. Add it with Add connection first, choosing Real or Demo.</p>}
            </div>
            {missingZone.length > 0 && <p className="conn-detail">MT5 does not name its server time zone. Compare the clock in MT5&apos;s Market Watch, or ask your broker. The connector checks your choice before anything is saved.</p>}
            <div className="mt5-actions">
              <Button variant="primary" busy={busy} disabled={!chosen.length || missingZone.length > 0 || chosen.length > CONNECT_CODE.maxAccounts} onClick={generate}>Generate Connection Code</Button>
              {busy && <span className="muted" aria-live="polite">Generating connection code…</span>}
            </div>
          </>
        )}

        {stage === "waiting" && issued && <CodeCard issued={issued} now={now} busy={busy} onNew={generate} onCancel={cancel} />}

        {issued && states && stage !== "waiting" && <Progress states={states} accounts={accounts} />}
        {stage === "stopped" && (
          <>
            <Notice className="warning">{states?.some((s) => s.phase === "expired") ? "The code was not used within 10 minutes. Nothing was connected." : "The connection was cancelled or revoked. Synchronized records stay."}</Notice>
            <div className="mt5-actions"><Button variant="primary" onClick={restart}><RefreshCw aria-hidden="true" /> Try again</Button></div>
          </>
        )}
        {stage === "authorized" && (
          <div className="mt5-actions">
            <p className="conn-detail">You can leave this window: the connector goes on by itself.</p>
            {states?.some((s) => ["failed", "ended", "expired"].includes(s.phase)) && <Button size="small" onClick={restart}><RefreshCw aria-hidden="true" /> Retry with a new code</Button>}
          </div>
        )}
        {stage === "finished" && <div className="mt5-actions"><Button variant="primary" onClick={onClose}>Done</Button></div>}

        {(stage === "select" || stage === "waiting") && (
          <div className="mt5-install" data-testid="desktop-connector">
            <span className="conn-detail">{installed ? "TradeAxis Connector on this PC:" : "First time on this PC? Install the Windows app."}</span>
            <div className="financial-actions">{installed ? [openApp, download] : [download, openApp]}</div>
            {installer && <span className="mt5-version" data-testid="installer-info">{`Version ${installer.version} · ${(installer.bytes / 1_048_576).toFixed(1)} MB · Windows 64-bit`}</span>}
          </div>
        )}
        <div role="status">
          {tried === "download" && !redeemed && (
            <Notice className="mt5-hint"><span>Run <b>TradeAxisConnectorSetup.exe</b> from your downloads. It also updates a connector that is already running. Then choose Open Connector.</span></Notice>
          )}
          {tried === "open" && !redeemed && (
            <Notice className="mt5-hint">
              <span>Your browser was asked to open the connector. <b>Nothing opened?</b> It may not be installed on this PC: download it, run Setup, then try again.</span>
              <Button size="small" onClick={() => setHelp(true)}>Troubleshooting</Button>
            </Notice>
          )}
          {message.text && <Notice className={cn("mt5-hint", message.error && "warning")}>{message.text}</Notice>}
        </div>
        {pending.map((d) => (
          <PendingDevice key={d.id} device={d} onDone={(next, text) => { setData(next); setMessage({ error: false, text }); void refreshFromServer(); }} onError={(text) => setMessage({ error: true, text })} />
        ))}
        <ConnectMore data={data} installer={installer} help={help} onHelp={setHelp} onData={setData} onMessage={setMessage} />
      </div>
      </SyncConsent>
    </ModalDialog>
  );
}

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;

function CodeCard({ issued, now, busy, onNew, onCancel }: { issued: Issued; now: number; busy: boolean; onNew: () => void; onCancel: () => void }) {
  const left = Math.max(0, Date.parse(issued.expiresAt) - now);
  const shown = groupedCode(issued.code);
  async function copy() {
    try {
      await navigator.clipboard.writeText(shown);
      toast("Code copied");
    } catch {
      toast("The browser did not allow copying. Select the code and copy it.", "error");
    }
  }
  return (
    <div className="connect-code">
      <code data-testid="connection-code" aria-label={`Connection code ${shown}`}>{shown}</code>
      <p className="conn-detail">
        {`Works once, for ${issued.targets.length} selected account${issued.targets.length === 1 ? "" : "s"}. Expires in `}
        <span className="tabular-nums" data-testid="code-countdown">{clock(left)}</span>
      </p>
      <div className="financial-actions">
        <Button variant="primary" onClick={copy}><Copy aria-hidden="true" /> Copy Code</Button>
        <Button busy={busy} onClick={onNew}>Generate New Code</Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
      <p className="connect-wait" aria-live="polite"><Spinner /> Waiting for connector</p>
    </div>
  );
}

function Progress({ states, accounts }: { states: TargetState[]; accounts: readonly Account[] }) {
  const done = states.filter((s) => s.phase === "synchronized").length;
  const finished = done === states.length;
  return (
    <>
      {finished && <div className="connect-success"><SuccessCheck size={64} /></div>}
      <ProgressBar value={done} total={states.length} label="Synchronized accounts" />
      <p className="conn-detail" aria-live="polite">{`${done} of ${states.length} account${states.length === 1 ? "" : "s"} synchronized`}</p>
      {!finished && (
        <ol className="connect-timeline" aria-label="Connection progress">
          {timeline(states).map(({ label, status }) => (
            <li key={label} data-status={status}>
              {status === "done" ? <SuccessCheck size={16} /> : status === "active" ? <Spinner /> : <span className="connect-dot" aria-hidden="true" />}
              {label}
              <span className="sr-only">{{ done: ": done", active: ": in progress", todo: ": not started" }[status]}</span>
            </li>
          ))}
        </ol>
      )}
      <ul className="connect-progress" aria-label="Accounts">
        {states.map((s) => {
          const account = accounts.find((a) => a.id === s.accountId);
          const bad = s.phase === "failed" || s.phase === "expired" || s.phase === "ended";
          return (
            <li key={s.deviceId} data-phase={s.phase} data-testid="connect-progress">
              {s.phase === "synchronized" ? <SuccessCheck size={22} /> : bad ? <CircleAlert className="negative" size={20} aria-hidden="true" /> : <Spinner className="connect-spinner" />}
              <span className="connect-row-text">
                <span className="connect-row-name"><b>{account?.label ?? "Account"}</b>{account && <Badge label={isDemo(account) ? "Demo" : "Real"} tone={isDemo(account) ? "neutral" : "info"} />}</span>
                <span className="conn-detail">{s.detail}</span>
                {s.phase === "synchronizing" && <ProgressBar label={`Synchronizing ${account?.label ?? "account"}`} />}
              </span>
              <span className="connect-phase">{PHASE_LABEL[s.phase]}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
