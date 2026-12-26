"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { PasswordField } from "@/components/auth/password-field";
import { ConfirmPhraseForm } from "@/components/common/confirm-phrase-form";
import { DetailPair } from "@/components/common/primitives";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DELETE_PHRASE } from "@/lib/account-deletion";
import { type ConsentDocument, CONSENTS, isGranted, REQUIRED_CONSENTS } from "@/lib/consent";
import { syncTime } from "@/lib/connector/state";
import { saveConsentsAction } from "@/server/actions/account";
import { deleteOwnAccount } from "@/server/actions/auth";
import { putConsents, useMe } from "@/state/me-store";
import { callServer } from "@/state/saved-records";
import { toast } from "@/state/toasts";
import { refreshFromServer } from "@/components/accounts/mt5-connect";

export function PrivacySettings() {
  const { publicAccount } = useMe();
  return (
    <div className="grid gap-4">
      {publicAccount && <Consents />}
      <Card className="panel info-card">
        <h2>Export your data</h2>
        <p>One JSON file with your profile, accounts, trades, journal, financial records, strategies and settings. Images are listed by name; open them in the app to save them.</p>
        <a className={buttonVariants()} href="/api/account/export" download><Download aria-hidden="true" /> Download my data</a>
      </Card>
      {publicAccount && <DeleteAccount />}
    </div>
  );
}

function Consents() {
  const { consents } = useMe();
  const [busy, setBusy] = useState(false);
  const dateOf = (d: ConsentDocument) => consents.find((r) => r.document === d)?.recordedAt;
  async function answer(document: "marketing" | "mt5_sync", granted: boolean) {
    if (document === "mt5_sync" && !granted && !window.confirm("Stop MT5 synchronization? Every connector is disconnected at once. Synchronized records stay.")) return;
    setBusy(true);
    const result = await callServer(() => saveConsentsAction({ [document]: granted }));
    setBusy(false);
    if (!result.ok) return toast(result.error, "error");
    putConsents(result.data);
    if (document === "mt5_sync") void refreshFromServer().catch(() => undefined);
    toast("Choice saved");
  }
  return (
    <Card className="panel info-card">
      <h2>What you agreed to</h2>
      <p>The texts are drafts awaiting legal review. You will be asked again when they change.</p>
      {REQUIRED_CONSENTS.map((d) => <DetailPair key={d} label={CONSENTS[d].title} value={dateOf(d) ? `Accepted ${syncTime(dateOf(d)!)}` : "Not accepted"} />)}
      <DetailPair label={CONSENTS.screenshots.title} value="Chosen for each MT5 account" />
      <div className="switch-list mt-3">
        {(["mt5_sync", "marketing"] as const).map((d) => (
          <label key={d} className="switch-row">
            <span>
              <b>{CONSENTS[d].title}</b>
              <small>{CONSENTS[d].summary}</small>
            </span>
            <input type="checkbox" role="switch" className="toggle-switch" checked={isGranted(consents, d)} disabled={busy} onChange={(e) => void answer(d, e.currentTarget.checked)} />
          </label>
        ))}
      </div>
    </Card>
  );
}

function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  async function confirm() {
    try {
      const result = await deleteOwnAccount(password, DELETE_PHRASE);
      if ("error" in result) return result.error;
    } catch {
      return "The server could not be reached. Reload the page to see whether your account still exists.";
    }
    window.location.replace("/login?notice=deleted");
    // Keeps the button busy until the next page is there.
    await new Promise(() => undefined);
  }
  return (
    <Card className="panel info-card">
      <h2>Delete account</h2>
      <p>Deletes your sign-in, profile, workspace, every record and every private file. Download your data first: this cannot be undone.</p>
      <Button variant="destructive" onClick={() => (setPassword(""), setOpen(true))}>Delete my account</Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete your account permanently?</AlertDialogTitle>
          <AlertDialogDescription>
            Your connectors stop, your private files are removed, and then your trades, journal, financial records, strategies, certificates and
            sign-in are deleted. Encrypted backups expire on their own schedule. Only the date and record counts are kept, without your name or address.
          </AlertDialogDescription>
          <div className="mt-3">
            <PasswordField id="deletePassword" label="Your password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <ConfirmPhraseForm phrase={DELETE_PHRASE} action="Delete my account" disabled={!password} onConfirm={confirm} warning="This deletes everything and cannot be reversed." />
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
