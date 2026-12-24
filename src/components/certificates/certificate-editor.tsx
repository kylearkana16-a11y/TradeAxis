"use client";

import { useState, type FormEvent } from "react";
import { FileUploader } from "@/components/common/private-file";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { CERTIFICATE_TYPES } from "@/lib/certificates";
import type { Account, Certificate } from "@/lib/domain/types";
import { updateCertificateAction } from "@/server/actions/files";
import { callServer } from "@/state/saved-records";
import { putSavedCertificate } from "@/state/workspace-store";

/**
 * Personal mode (P2H): edit the permitted details of a saved certificate, or replace its file. A replacement is stored and validated
 * first; only then does the certificate point to it and the old file get deleted. A failed replacement keeps the original.
 */
export function CertificateEditor({ certificate: c, accounts }: { certificate: Certificate; accounts: readonly Account[] }) {
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setSaving(true);
    const result = await callServer(() =>
      updateCertificateAction(c.id, {
        title: formText(form, "editCertTitle"),
        type: formText(form, "editCertType"),
        accountId: formText(form, "editCertAccount"),
        issuedOn: formText(form, "editCertDate"),
        notes: formText(form, "editCertNotes"),
      }),
    );
    setSaving(false);
    if (!result.ok) return setStatus(`Not saved. ${result.error}`);
    putSavedCertificate(result.data);
    setStatus("Details saved.");
  }

  return (
    <div className="cert-editor">
      <form onSubmit={submit} aria-label="Edit certificate details" key={c.id}>
        <div className="cert-form-grid">
          <TextField id="editCertTitle" label="Certificate title" required maxLength={100} defaultValue={c.title} />
          <Field label="Evidence type" htmlFor="editCertType">
            <NativeSelect id="editCertType" name="editCertType" defaultValue={c.type} options={toOptions(CERTIFICATE_TYPES)} />
          </Field>
          <Field label="Associated trading account" htmlFor="editCertAccount">
            <NativeSelect id="editCertAccount" name="editCertAccount" defaultValue={c.account} options={accounts.map((a) => ({ value: a.id, label: `${a.label} · ${a.name}` }))} />
          </Field>
          <TextField id="editCertDate" label="Issue date" type="date" required defaultValue={c.date} />
          <Field label="Notes or reference" htmlFor="editCertNotes" full>
            <Textarea id="editCertNotes" name="editCertNotes" maxLength={300} defaultValue={c.notes} />
          </Field>
        </div>
        <div className="report-actions">
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save details"}
          </Button>
        </div>
      </form>
      <FileUploader
        id={`replaceCert-${c.id}`}
        purpose="certificate"
        targetId={c.id}
        label="Replace file"
        onSaved={(result) => {
          if (result.purpose !== "certificate") return;
          putSavedCertificate(result.certificate);
          setStatus("File replaced. The previous file is removed from storage; a failed removal is retried.");
        }}
      />
      <span className="profile-status" role="status">
        {status}
      </span>
    </div>
  );
}
