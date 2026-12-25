"use client";

import { Glyph } from "@/components/ui/glyph";
import { Card } from "@/components/ui/card";
import { useState } from "react";
import { accountLabel } from "@/components/common/filters";
import { Badge, Notice, PageFooter, PageHeader, SectionTitle } from "@/components/common/primitives";
import { EvidenceImage } from "@/components/common/private-file";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { CERTIFICATE_TYPES, filterCertificates, isImageCertificate } from "@/lib/certificates";
import { isActive, type Certificate } from "@/lib/domain/types";
import { downloadUrl, isEvidenceData, openPdf } from "@/lib/files";
import { PERSONAL } from "@/lib/mode";
import { removeCertificateAction } from "@/server/actions/files";
import { downloadPrivateFile, openPrivateFile } from "@/state/files";
import { callServer } from "@/state/saved-records";
import { toast } from "@/state/toasts";
import { dropSavedCertificate, removeCertificate, useWorkspace } from "@/state/workspace-store";
import { CertificateEditor } from "./certificate-editor";
import { CertificateForm } from "./certificate-form";

/** Demo: the data URL. Personal (P2H): a fresh 5-minute address that saves under the original name. */
async function download(c: Certificate): Promise<string> {
  if (!c.fileId) return (downloadUrl(c.data, c.filename), "");
  const result = await downloadPrivateFile(c.fileId);
  return result.ok ? "" : `Download failed. ${result.error}`;
}

export function CertificatesView() {
  const { accounts, certificates, unsaved } = useWorkspace();
  const [account, setAccount] = useState("all");
  const [type, setType] = useState("all");
  const [formOpen, setFormOpen] = useState(false);
  const [viewedId, setViewedId] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const valid = certificates.filter((c) => c.fileId || isEvidenceData(c.data));
  const shown = filterCertificates(valid, account, type);
  const viewed = valid.find((c) => c.id === viewedId);
  const accountOf = (c: Certificate) => accounts.find((a) => a.id === c.account);

  const saved = () => {
    setFormOpen(false);
    toast(PERSONAL ? "Certificate stored" : "Certificate added to this preview");
    setAccount("all");
    setType("all");
  };
  const remove = async (c: Certificate) => {
    if (!PERSONAL) {
      if (window.confirm("Remove this certificate from the preview?")) removeCertificate(c.id);
      return;
    }
    if (!window.confirm(`Remove "${c.title}" and delete its stored file? The account, its status and payouts do not change.`)) return;
    setStatus("Removing…");
    const result = await callServer(() => removeCertificateAction(c.id));
    if (!result.ok) return setStatus(`Not removed. ${result.error}`);
    dropSavedCertificate(c.id);
    if (viewedId === c.id) setViewedId(null);
    setStatus(result.data.objectRemoved ? "Certificate removed." : "Certificate removed. Deleting the stored file is queued and will be retried.");
  };

  return (
    <>
      <PageHeader
        title="Certificates"
        description="Keep your prop firm certificates, funded account proof and payout evidence organized."
        actions={
          <Button variant="primary" onClick={() => setFormOpen(!formOpen)}>
            <Glyph char={formOpen ? "−" : "+"} /> {formOpen ? "Close form" : "Upload certificate"}
          </Button>
        }
      />
      <Notice>
        <b>Evidence library</b> Uploaded documents are owner-provided; TradeAxis has not verified their authenticity.{" "}
        {PERSONAL
          ? "Files are stored in private storage and opened only through short-lived links. Uploading a certificate never changes an account's status or payouts."
          : "They are private in this preview and will be shared only if selected for export."}
      </Notice>
      {formOpen && <CertificateForm accounts={accounts.filter(isActive)} onSaved={saved} onCancel={() => setFormOpen(false)} />}
      <SectionTitle title="Saved evidence">
        <div className="filters">
          <NativeSelect
            aria-label="Certificate type filter"
            value={type}
            options={[{ value: "all", label: "All types" }, ...toOptions(CERTIFICATE_TYPES)]}
            onValueChange={setType}
          />
          <NativeSelect
            aria-label="Certificate account filter"
            value={account}
            options={[{ value: "all", label: "All accounts" }, ...accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))]}
            onValueChange={setAccount}
          />
        </div>
      </SectionTitle>
      {shown.length > 0 && (
        <div className="cert-grid">
          {shown.map((c) => (
            <Card key={c.id} className="panel cert-card">
              {isImageCertificate(c) ? <EvidenceImage className="cert-thumb" image={c} alt={c.title} /> : <div className="cert-pdf">PDF</div>}
              <div className="cert-info">
                <Badge label="Owner-provided" tone="neutral" />
                <h2>{c.title}</h2>
                <p>{c.type}</p>
                <p>{`${accountOf(c)?.name ?? "Unknown firm"} · ${accountOf(c)?.label ?? "Unlinked account"}`}</p>
                <p>{`Issued: ${c.date}`}</p>
                <p>{c.filename}</p>
                <div className="cert-actions">
                  <Button size="small" aria-label={`Download ${c.title}`} onClick={async () => setStatus(await download(c))}>
                    <Glyph char="↓" /> Download
                  </Button>
                  <Button size="small" aria-label={`View ${c.title}`} onClick={() => setViewedId(c.id)}>
                    View
                  </Button>
                  <Button size="small" variant="ghost" aria-label={`Remove ${c.title}`} onClick={() => remove(c)}>
                    Remove
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      {!shown.length && (
        <Card className="panel cert-empty">
          <h2>{valid.length ? "No matching certificates" : "No certificates uploaded"}</h2>
          <p style={{ fontSize: 12 }}>
            {valid.length
              ? "Change the type or account filter to see other evidence."
              : "Upload actual documents from your prop firm or broker to populate your evidence library."}
          </p>
          <Button variant="primary" size="small" onClick={() => setFormOpen(true)}>
            <Glyph char="+" /> Add certificate
          </Button>
        </Card>
      )}
      {status && (
        <p className="status-message" role="status">
          {status}
        </p>
      )}
      <PageFooter>
        {PERSONAL
          ? "Certificates are saved in your private workspace. Files are private and never shared through a public link."
          : unsaved.includes("certificates")
          ? "Browser storage unavailable or full; recently added files may be session-only."
          : "Files stored in this browser only. Storage is temporary, holds about 5 MB in total and is lost when browser data is cleared."}
      </PageFooter>
      <DrawerDialog open={Boolean(viewed)} onClose={() => setViewedId(null)} title={viewed?.title ?? "Certificate"}>
        {viewed && (
          <>
            <CertificatePreview certificate={viewed} accountLabel={accountOf(viewed)?.label ?? "Unlinked account"} onStatus={setStatus} />
            {PERSONAL && <CertificateEditor certificate={viewed} accounts={accounts.filter((a) => isActive(a) || a.id === viewed.account)} />}
          </>
        )}
      </DrawerDialog>
    </>
  );
}

function CertificatePreview({ certificate: c, accountLabel, onStatus }: { certificate: Certificate; accountLabel: string; onStatus: (text: string) => void }) {
  const image = isImageCertificate(c);
  const open = async () => {
    if (!c.fileId) return openPdf(c.data);
    const result = await openPrivateFile(c.fileId);
    if (!result.ok) onStatus(`Could not open the PDF. ${result.error}`);
  };
  return (
    <>
      <p>{`${c.type} · ${accountLabel}`}</p>
      {image ? <EvidenceImage className="cert-preview" image={c} alt={c.title} /> : <p>{`PDF document · ${c.filename}`}</p>}
      {c.notes && <p>{`Notes: ${c.notes}`}</p>}
      <p>Owner-provided evidence · not independently verified.</p>
      <div className="report-actions">
        {!image && (
          <Button variant="primary" onClick={open}>
            Open PDF
          </Button>
        )}
        <Button onClick={async () => onStatus(await download(c))}>{image ? "Download original" : "Download PDF"}</Button>
      </div>
    </>
  );
}
