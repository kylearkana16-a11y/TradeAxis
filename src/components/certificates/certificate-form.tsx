"use client";

import { Textarea } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { buildCertificate, CERTIFICATE_ACCEPT, CERTIFICATE_TYPES, MAX_CERTIFICATE_MB } from "@/lib/certificates";
import type { Account } from "@/lib/domain/types";
import { addCertificate, newId } from "@/state/workspace-store";

interface CertificateFormProps {
  accounts: readonly Account[];
  onSaved: () => void;
  onCancel: () => void;
}

export function CertificateForm({ accounts, onSaved, onCancel }: CertificateFormProps) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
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
            help={`PDF or image · maximum ${MAX_CERTIFICATE_MB} MB · browser-local storage only.`}
          />
          <Field label="Optional notes or reference" htmlFor="certNotes" full>
            <Textarea id="certNotes" name="certNotes" maxLength={300} placeholder="Certificate reference, phase or payout period" />
          </Field>
          <div className="profile-field full">
            <div className="report-actions">
              <Button type="submit" variant="primary" disabled={saving}>
                Save certificate
              </Button>
              <Button onClick={onCancel}>Cancel</Button>
            </div>
            <span className="profile-status" role="alert">
              {error}
            </span>
          </div>
        </div>
      </form>
    </Card>
  );
}
