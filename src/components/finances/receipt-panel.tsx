"use client";

import { useState } from "react";
import { FileUploader } from "@/components/common/private-file";
import { Button } from "@/components/ui/button";
import { MB } from "@/lib/attachments";
import type { CashRecord } from "@/lib/domain/types";
import { removeFileAction } from "@/server/actions/files";
import { downloadPrivateFile, openPrivateFile } from "@/state/files";
import { callServer } from "@/state/saved-records";
import { putRecordReceipt } from "@/state/workspace-store";

/**
 * Personal mode (P2H): the receipt of a saved financial record. A receipt is supporting evidence only: attaching, replacing or removing
 * it never changes an amount, currency, rate, date, status, deductibility or settlement, and it does not prove a deduction.
 */
export function ReceiptPanel({ record }: { record: CashRecord }) {
  const [status, setStatus] = useState("");
  const receipt = record.receipt?.fileId ? record.receipt : undefined;

  async function remove() {
    if (!receipt?.fileId || !window.confirm(`Remove the receipt ${receipt.name}? The stored file is deleted. The record and its amounts do not change.`)) return;
    setStatus("Removing…");
    const result = await callServer(() => removeFileAction(receipt.fileId!));
    if (!result.ok) return setStatus(`Not removed. ${result.error}`);
    putRecordReceipt(record.id, undefined);
    setStatus(result.data.objectRemoved ? "Receipt removed." : "Receipt removed. Deleting the stored file is queued and will be retried.");
  }

  const report = (result: { ok: boolean; error?: string }, action: string) => !result.ok && setStatus(`${action} failed. ${result.error}`);

  return (
    <div className="profile-field full" role="group" aria-label="Receipt or invoice">
      {receipt && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="min-w-0 truncate">{`Saved receipt: ${receipt.name}${receipt.size ? ` · ${(receipt.size / MB).toFixed(2)} MB` : ""}`}</span>
          <Button size="small" onClick={async () => report(await openPrivateFile(receipt.fileId!), "Opening")}>
            View
          </Button>
          <Button size="small" onClick={async () => report(await downloadPrivateFile(receipt.fileId!), "Download")}>
            Download
          </Button>
          <Button size="small" variant="ghost" onClick={remove}>
            Remove
          </Button>
        </div>
      )}
      <FileUploader
        id={`receipt-${record.id}`}
        purpose="receipt"
        targetId={record.id}
        label={receipt ? "Replace receipt or invoice" : "Receipt or invoice (optional)"}
        onSaved={(result) => {
          if (result.purpose !== "receipt") return;
          putRecordReceipt(result.recordId, { name: result.file.name, mime: result.file.mime, data: "", fileId: result.file.id, size: result.file.size });
          setStatus(result.replaced ? "Receipt replaced. Amounts are unchanged." : "Receipt saved. Amounts are unchanged.");
        }}
      />
      <span className="help" role="status">
        {status}
      </span>
    </div>
  );
}
