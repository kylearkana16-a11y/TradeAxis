"use client";

import { ChevronRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Badge, Notice } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/input";
import { SuccessCheck } from "@/components/ui/motion";
import { Skeleton } from "@/components/ui/skeleton";
import { CAPTURE_STAGES, CAPTURE_STAGE_LABEL, type CaptureEligibility, type CaptureStage } from "@/lib/connector/capture";
import { syncTime } from "@/lib/connector/state";
import type { Account } from "@/lib/domain/types";
import { captureCountsAction, revokeCaptureConsentAction, setCaptureSettingsAction } from "@/server/actions/connector";
import { useCaptureVersion } from "@/state/live-store";
import { refreshFromServer } from "./mt5-connect";

const COMPONENT: Record<string, string> = {
  disabled: "Disabled in the connector",
  not_installed: "Capture component not installed",
  ready: "Ready",
  unavailable: "Capture component not running",
  failed: "Capture component failed",
  not_permitted: "Expert Advisors disabled by the broker",
};

const masked = (login: string) => `••••${login.slice(-4)}`;

/**
 * P2J-R1: automatic entry and exit chart screenshots for one connected account. Everything starts off. Switching on needs explicit consent
 * after the explanation below; revoking stops future capture and upload and keeps saved screenshots until the owner deletes them.
 */
export function CaptureSettings({ account }: { account: Account }) {
  const capture = account.connection?.capture;
  const [draft, setDraft] = useState({ enabled: capture?.enabled ?? false, entry: capture?.entry ?? false, exit: capture?.exit ?? false });
  const [opened, setOpened] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [message, setMessage] = useState({ error: false, text: "" });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ counts: Partial<Record<CaptureStage, number>>; captured: number; lastCapturedAt: string | null; eligibility: CaptureEligibility } | null>(null);
  const agent = account.connection?.method === "agent";
  const version = useCaptureVersion();
  useEffect(() => {
    if (!agent) return;
    let cancelled = false;
    void captureCountsAction(account.id).then((r) => !cancelled && r.ok && setStatus(r.data));
    return () => {
      cancelled = true;
    };
  }, [account.id, agent, capture?.enabled, capture?.consentAt, version]);
  if (!capture || !agent) return null;
  const blocked = status && !status.eligibility.ok ? status.eligibility.reason : null;
  const consented = Boolean(capture.consentAt);
  const wantsOn = draft.enabled && (draft.entry || draft.exit);
  const needsConsent = wantsOn && !consented;
  const changed = draft.enabled !== capture.enabled || draft.entry !== capture.entry || draft.exit !== capture.exit;

  async function save() {
    setBusy(true);
    const result = await setCaptureSettingsAction(account.id, { ...draft, consent: agreed });
    setBusy(false);
    if (!result.ok) return setMessage({ error: true, text: `Not saved. ${result.error}` });
    await refreshFromServer();
    setAgreed(false);
    setMessage({ error: false, text: result.data.enabled ? "Saved. Automatic screenshots are on for this account; the connector follows within a minute." : "Saved. Automatic screenshots are off for this account." });
  }

  async function revoke() {
    setBusy(true);
    const result = await revokeCaptureConsentAction(account.id);
    setBusy(false);
    if (!result.ok) return setMessage({ error: true, text: result.error });
    setDraft({ enabled: false, entry: false, exit: false });
    await refreshFromServer();
    setMessage({ error: false, text: "Consent revoked. No new screenshot is captured or uploaded for this account. Saved screenshots stay until you delete them." });
  }

  const row = (key: "enabled" | "entry" | "exit", label: string, help: string, disabled = false) => (
    <label className="switch-row" data-disabled={disabled || undefined}>
      <span>
        <b>{label}</b>
        <small>{help}</small>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="toggle-switch"
        checked={draft[key]}
        disabled={disabled || busy}
        onChange={(e) => {
          setDraft({ ...draft, [key]: e.currentTarget.checked });
          setMessage({ error: false, text: "" });
        }}
      />
    </label>
  );

  const state = capture.enabled ? [capture.entry && "entry", capture.exit && "exit"].filter(Boolean).join(" and ") : "";
  const count = (stage: CaptureStage) => (stage === "captured" ? status?.captured : status?.counts[stage]) ?? 0;
  const facts: [string, ReactNode][] = [
    ["Broker compatibility", !status ? "Checking…" : blocked ? <Badge label="Not available" tone="breached" /> : <Badge label="No known restriction" tone="neutral" />],
    ["Consent", consented ? <Badge label={`Given ${syncTime(capture.consentAt)}`} tone="received" /> : <Badge label="Not given" tone="neutral" />],
    ["Capture component", capture.status ? <Badge label={COMPONENT[capture.status] ?? capture.status} tone={capture.status === "ready" ? "received" : "neutral"} /> : "Not reported yet"],
    ["Last successful capture", !status ? "Checking…" : status.lastCapturedAt ? syncTime(status.lastCapturedAt) : "None yet"],
  ];
  return (
    <Card className="panel info-card capture-card" data-testid="capture-settings">
      <div className="capture-head">
        <h2>Automatic screenshots</h2>
        <Badge label={capture.enabled ? `On for ${state}` : "Off"} tone={capture.enabled ? "received" : "neutral"} />
      </div>
      {blocked && (
        <div data-testid="capture-not-available">
          <Notice className="warning">{blocked} Synchronization, Live MT5 Data and manual screenshot upload are not affected.</Notice>
        </div>
      )}
      <div className="switch-list">
        {row("enabled", "Automatic screenshot capture", "One image of the traded symbol's MT5 chart, straight into the trade's journal.", Boolean(blocked) && !draft.enabled)}
        {row("entry", "Entry screenshots", "Right after a position opens.", !draft.enabled)}
        {row("exit", "Exit screenshots", "Right after a position closes.", !draft.enabled)}
      </div>
      <dl className="capture-facts">
        {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      {status ? (
        <dl className="capture-counts" data-testid="capture-counts">
          {CAPTURE_STAGES.map((stage) => (
            <div key={stage} data-stage={stage} data-some={count(stage) > 0 || undefined}><dt>{CAPTURE_STAGE_LABEL[stage]}</dt><dd>{count(stage)}</dd></div>
          ))}
        </dl>
      ) : <Skeleton className="h-[58px]" />}
      <div className="mt5-more">
        <details open={needsConsent || opened} onToggle={(e) => setOpened(e.currentTarget.open)}>
          <summary><ChevronRight aria-hidden="true" />How automatic screenshots work</summary>
        <div className="capture-consent" data-testid="capture-consent">
          <p>
            <strong>{consented ? "What you allowed" : "Before you switch this on"}</strong>
          </p>
          <ul>
            <li>
              <b>What:</b> one image of the MT5 chart of the traded symbol, right after each entry or exit deal of this account. Only that chart: never the
              desktop, another program, another account&apos;s window, a password field or a file.
            </li>
            <li>
              <b>Which account:</b> {account.label} (login {masked(account.login)}, {account.server}) only. Images from any other MT5 account are refused.
            </li>
            <li>
              <b>When:</b> only while TradeAxis Connector runs, this account is not paused and the TradeAxis Capture component is attached in MT5. A trade
              made while capture was off gets no screenshot; none is ever made up later. If MT5 cannot capture the chart, the journal says
              &quot;Screenshot unavailable&quot;.
            </li>
            <li>
              <b>Where:</b> your private TradeAxis file storage, attached to the trade&apos;s journal as Entry or Exit (Automatic MT5 capture), at most 3
              MB each and 8 images per trade. Only you can open them, through links valid for 5 minutes.
            </li>
            <li>
              <b>How to stop:</b> switch it off or revoke consent here, or Pause the account in TradeAxis Connector. Saved screenshots stay until you
              delete them in the journal.
            </li>
            <li>
              <b>Broker rules:</b> the capture component is an MT5 Expert Advisor (TradeAxisCapture) that never trades. Brokers and prop firms may
              restrict or forbid Expert Advisors, including ones that only capture charts. TradeAxis cannot read your broker&apos;s rules: confirm
              them first, and get any required approval (some firms, such as Alpha Capital Group, pre-approve every EA by email).
            </li>
            <li>
              <b>Not available on:</b> Alpha Capital Group Free Trial accounts (ACG does not enable EAs on them), non-MT5 accounts, and accounts whose
              broker disabled Expert Advisors in MT5. On those, use manual screenshot upload in the journal. TradeAxis never makes up a chart image.
            </li>
          </ul>
        </div>
        </details>
      </div>
          {needsConsent && (
            <label className="strategy-check">
              <Checkbox className="mt-0.5" checked={agreed} disabled={busy} onChange={(e) => setAgreed(e.currentTarget.checked)} />
              <span>
                <strong>
                  I allow automatic chart screenshots for this account as described, and I confirm that my broker permits the TradeAxisCapture
                  Expert Advisor on this account (approved by the broker where it requires approval).
                </strong>
              </span>
            </label>
          )}
      <div role="status">
        {message.text && <Notice className={message.error ? "warning" : undefined}><span className="notice-result">{!message.error && <SuccessCheck />}{message.text}</span></Notice>}
      </div>
      <div className="financial-actions" style={{ marginTop: 15 }}>
        <Button variant="primary" busy={busy} disabled={!changed || (needsConsent && !agreed) || (Boolean(blocked) && wantsOn)} onClick={save}>
          {needsConsent ? "Allow and save" : "Save screenshot settings"}
        </Button>
        {consented && (
          <Button variant="destructive" busy={busy} onClick={revoke}>
            Revoke consent
          </Button>
        )}
      </div>
    </Card>
  );
}
