"use client";

import { useState } from "react";
import { Badge, Notice } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Account } from "@/lib/domain/types";
import { revokeCaptureConsentAction, setCaptureSettingsAction } from "@/server/actions/connector";
import { refreshFromServer } from "./mt5-connect";

const COMPONENT: Record<string, string> = {
  disabled: "Disabled in the connector",
  not_installed: "Capture component not installed",
  ready: "Ready",
  unavailable: "Capture component not running",
  failed: "Capture component failed",
};

const masked = (login: string) => `••••${login.slice(-4)}`;

/**
 * P2J-R1: automatic entry and exit chart screenshots for one connected account. Everything starts off. Switching on needs explicit consent
 * after the explanation below; revoking stops future capture and upload and keeps saved screenshots until the owner deletes them.
 */
export function CaptureSettings({ account }: { account: Account }) {
  const capture = account.connection?.capture;
  const [draft, setDraft] = useState({ enabled: capture?.enabled ?? false, entry: capture?.entry ?? false, exit: capture?.exit ?? false });
  const [agreed, setAgreed] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (!capture || account.connection?.method !== "agent") return null;
  const consented = Boolean(capture.consentAt);
  const wantsOn = draft.enabled && (draft.entry || draft.exit);
  const needsConsent = wantsOn && !consented;
  const changed = draft.enabled !== capture.enabled || draft.entry !== capture.entry || draft.exit !== capture.exit;

  async function save() {
    setBusy(true);
    const result = await setCaptureSettingsAction(account.id, { ...draft, consent: agreed });
    setBusy(false);
    if (!result.ok) return setMessage(result.error);
    await refreshFromServer();
    setAgreed(false);
    setMessage(result.data.enabled ? "Saved. Automatic screenshots are on for this account; the connector follows within a minute." : "Saved. Automatic screenshots are off for this account.");
  }

  async function revoke() {
    setBusy(true);
    const result = await revokeCaptureConsentAction(account.id);
    setBusy(false);
    if (!result.ok) return setMessage(result.error);
    setDraft({ enabled: false, entry: false, exit: false });
    await refreshFromServer();
    setMessage("Consent revoked. No new screenshot is captured or uploaded for this account. Saved screenshots stay until you delete them.");
  }

  const box = (key: "enabled" | "entry" | "exit", label: string, disabled = false) => (
    <label className="strategy-check">
      <input type="checkbox" checked={draft[key]} disabled={disabled || busy} onChange={(e) => setDraft({ ...draft, [key]: e.currentTarget.checked })} />
      <span>
        <strong>{label}</strong>
      </span>
    </label>
  );

  const state = capture.enabled ? [capture.entry && "entry", capture.exit && "exit"].filter(Boolean).join(" and ") : "";
  return (
    <Card className="panel info-card" data-testid="capture-settings">
      <h2>Automatic screenshots</h2>
      <p>
        {capture.enabled ? `On for ${state} screenshots.` : "Off."}{" "}
        {capture.status && <Badge label={COMPONENT[capture.status] ?? capture.status} tone={capture.status === "ready" ? "received" : "neutral"} />}
      </p>
      <div className="strategy-checks">
        {box("enabled", "Automatic screenshot capture")}
        {box("entry", "Entry screenshots", !draft.enabled)}
        {box("exit", "Exit screenshots", !draft.enabled)}
      </div>
      {(needsConsent || !consented) && (
        <div className="notice" data-testid="capture-consent">
          <p>
            <strong>Before you switch this on</strong>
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
              <b>Broker rules:</b> the capture component is an MT5 Expert Advisor that never trades (Algo Trading can stay off). Some brokers and prop
              firms restrict Expert Advisors or chart tools on their accounts: check your firm&apos;s rules before you install it.
            </li>
          </ul>
          {needsConsent && (
            <label className="strategy-check">
              <input type="checkbox" checked={agreed} disabled={busy} onChange={(e) => setAgreed(e.currentTarget.checked)} />
              <span>
                <strong>I allow automatic chart screenshots for this account as described.</strong>
              </span>
            </label>
          )}
        </div>
      )}
      <div role="status">{message && <Notice>{message}</Notice>}</div>
      <div className="financial-actions" style={{ marginTop: 15 }}>
        <Button variant="primary" disabled={busy || !changed || (needsConsent && !agreed)} onClick={save}>
          {needsConsent ? "Allow and save" : "Save screenshot settings"}
        </Button>
        {consented && (
          <Button variant="destructive" disabled={busy} onClick={revoke}>
            Revoke consent
          </Button>
        )}
      </div>
      {consented && capture.consentAt && <p className="muted">Consent given {new Date(capture.consentAt).toISOString().slice(0, 16).replace("T", " ")} UTC.</p>}
    </Card>
  );
}
