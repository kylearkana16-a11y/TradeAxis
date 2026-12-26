"use client";

import { useState, type FormEvent } from "react";
import { AuthCard, AuthHeading, AuthMessage } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/input";
import { CONSENTS, type ConsentDocument, REQUIRED_CONSENTS } from "@/lib/consent";
import { saveConsentsAction } from "@/server/actions/account";
import { signOut } from "@/server/actions/auth";
import { callServer } from "@/state/saved-records";

/** Before anything of the workspace loads: each required document on its own, and the optional one apart. Nothing is ticked beforehand. */
export function ConsentGate({ email }: { email: string }) {
  const [given, setGiven] = useState<Partial<Record<ConsentDocument, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const complete = REQUIRED_CONSENTS.every((d) => given[d]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!complete || busy) return;
    setBusy(true);
    setError("");
    const result = await callServer(() => saveConsentsAction(given));
    // Loaded anew: the server decides again whether the workspace opens.
    if (result.ok) return window.location.reload();
    setBusy(false);
    setError(result.error);
  }
  const row = (document: ConsentDocument) => (
    <label key={document} className="consent-row">
      <Checkbox checked={given[document] ?? false} disabled={busy} onChange={(e) => setGiven({ ...given, [document]: e.currentTarget.checked })} />
      <span>
        <b>{CONSENTS[document].label}</b>
        <small>{CONSENTS[document].summary}</small>
      </span>
    </label>
  );
  return (
    <AuthCard wide>
      <AuthHeading title="Before you start">{`Signed in as ${email}.`}</AuthHeading>
      <form onSubmit={submit} className="grid gap-3">
        <fieldset className="consent-list">
          <legend>Required</legend>
          {REQUIRED_CONSENTS.map(row)}
        </fieldset>
        <fieldset className="consent-list">
          <legend>Optional</legend>
          {row("marketing")}
        </fieldset>
        <p className="m-0 text-xs text-muted-foreground">These are short draft summaries. The full texts are awaiting legal review, and you will be asked again when they are ready.</p>
        <AuthMessage error={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={busy} onClick={() => void signOut().finally(() => window.location.replace("/login"))}>Sign out</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!complete}>
            {busy ? "Saving…" : "Accept and continue"}
          </Button>
        </div>
      </form>
    </AuthCard>
  );
}
