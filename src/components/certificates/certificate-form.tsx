"use client";

import { Textarea } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useRef, useState, type FormEvent } from "react";
import { PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { buildCertificate, CERTIFICATE_ACCEPT, CERTIFICATE_TYPES, MAX_CERTIFICATE_MB } from "@/lib/certificates";
import { describeRule } from "@/lib/attachments";
import type { Account } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { newClientKey, uploadFile, type UploadPhase } from "@/state/files";
import { addCertificate, newId, putSavedCertificate } from "@/state/workspace-store";

const PHASES: Partial<Record<UploadPhase, string>> = { pending: "Checking the file…", uploading: "Uploading", validating: "Checking the stored file…" };

interface CertificateFormProps {
  accounts: readonly Account[];
  onSaved: () => void;
  onCancel: () => void;
}

export function CertificateForm({ accounts, onSaved, onCancel }: CertificateFormProps) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState("");
  // One key per chosen file: submitting again after a failure reuses the server's reservation instead of storing a second copy.
  const clientKey = useRef(newClientKey());

  /** Personal (P2H): the certificate is saved only after its file was stored and validated on the server. */
  async function submitStored(form: FormData) {
    const file = form.get("certFile");
    if (!(file instanceof File) || !file.name) return setError("Choose the certificate file.");
    setSaving(true);
    setError("");
    const result = await uploadFile({
      purpose: "certificate",
      targetId: null,
      file,
      clientKey: clientKey.current,
      certificate: {
        title: formText(form, "certTitle"),
        type: formText(form, "certType"),
        accountId: formText(form, "certAccount"),
        issuedOn: formText(form, "certDate"),
        notes: formText(form, "certNotes"),
      },
      onPhase: (phase, fraction) => setProgress(phase === "uploading" ? `Uploading ${Math.round((fraction ?? 0) * 100)}%` : (PHASES[phase] ?? "")),
    });
    setSaving(false);
    setProgress("");
    if (!result.ok) return setError(`Not saved. ${result.error}`);
    if (result.data.purpose === "certificate") putSavedCertificate(result.data.certificate);
    onSaved();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (PERSONAL) return submitStored(form);
    const file = form.get("certFile");
    setSaving(true);
    const result = await buildCertificate(
      {
        title: formText(form, "certTitle"),
        type: formText(form, "certType"),
        account: formText(form, "certAccount"),
        date: formText(form, "certDate"),
        notes: formText(form, "certNotes"),
        file: file instanceof File ? file : null,
      },
      accounts,
      newId,
    );
    setSaving(false);
    if ("error" in result) return setError(result.error);
    addCertificate(result.certificate);
    onSaved();
  }

  return (
    <Card className="panel">
      <PanelHead title="Upload certificate or proof" />
      <form onSubmit={submit}>
        <div className="cert-form-grid">
          <TextField id="certTitle" label="Certificate title" required placeholder="Funded Trader Certificate" maxLength={100} />
          <Field label="Evidence type" htmlFor="certType">
            <NativeSelect id="certType" name="certType" options={toOptions(CERTIFICATE_TYPES)} />
          </Field>
          <Field label="Associated trading account" htmlFor="certAccount">
            <NativeSelect
              id="certAccount"
              name="certAccount"
              required
              options={accounts.map((a) => ({ value: a.id, label: `${a.label} · ${a.name}` }))}
            />
          </Field>
          <TextField id="certDate" label="Issue date" type="date" required />
          <TextField
            id="certFile"
            label="Certificate file"
            type="file"
            accept={CERTIFICATE_ACCEPT}
            required
            full
            onChange={() => (clientKey.current = newClientKey())}
            help={PERSONAL ? `${describeRule("certificate")} · stored privately.` : `PDF or image · maximum ${MAX_CERTIFICATE_MB} MB · browser-local storage only.`}
          />
          <Field label="Optional notes or reference" htmlFor="certNotes" full>
            <Textarea id="certNotes" name="certNotes" maxLength={300} placeholder="Certificate reference, phase or payout period" />
          </Field>
          <div className="profile-field full">
            <div className="report-actions">
              <Button type="submit" variant="primary" disabled={saving}>
                {saving ? "Saving…" : "Save certificate"}
              </Button>
              <Button onClick={onCancel}>Cancel</Button>
            </div>
            <span className="profile-status" role={error ? "alert" : "status"}>
              {error || progress}
            </span>
          </div>
        </div>
      </form>
    </Card>
  );
}
