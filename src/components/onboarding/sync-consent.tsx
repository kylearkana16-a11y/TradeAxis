"use client";

import { useState, type ReactNode } from "react";
import { Notice } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/input";
import { CONSENTS } from "@/lib/consent";
import { saveConsentsAction } from "@/server/actions/account";
import { asksFor, putConsents, useMe } from "@/state/me-store";
import { callServer } from "@/state/saved-records";

/** Asked once, before the first MT5 connection of a public account. The server refuses a connection without it as well. */
export function SyncConsent({ children }: { children: ReactNode }) {
  const me = useMe();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!asksFor(me, "mt5_sync")) return children;
  async function accept() {
    setBusy(true);
    const result = await callServer(() => saveConsentsAction({ mt5_sync: true }));
    setBusy(false);
    if (result.ok) putConsents(result.data);
    else setError(result.error);
  }
  return (
    <div className="grid gap-3" data-testid="sync-consent">
      <label className="consent-row">
        <Checkbox checked={agreed} disabled={busy} onChange={(e) => setAgreed(e.currentTarget.checked)} />
        <span>
          <b>{CONSENTS.mt5_sync.label}</b>
          <small>{CONSENTS.mt5_sync.summary}</small>
        </span>
      </label>
      <div role="alert">{error && <Notice className="warning">{error}</Notice>}</div>
      <div className="financial-actions">
        <Button variant="primary" busy={busy} disabled={!agreed} onClick={accept}>Agree and continue</Button>
      </div>
    </div>
  );
}
