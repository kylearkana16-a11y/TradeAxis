"use client";

import { useState, type FormEvent } from "react";
import { Badge, DetailPair } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { DEMO_TODAY } from "@/lib/dates";
import type { Settlements } from "@/lib/domain/types";
import { buildReversal, REVERSALS, type PayoutProgress, type ReceiptView } from "@/lib/finance/settlement";
import { formatMoney } from "@/lib/format";
import { PERSONAL } from "@/lib/mode";
import { reversePayoutReceiptAction } from "@/server/actions/ledger";
import { callServer } from "@/state/saved-records";
import { putSavedSettlements, reversePayoutReceipt, useWorkspace } from "@/state/workspace-store";

const receiptState = ({ receipt }: ReceiptView) =>
  !receipt.reversal
    ? "Received"
    : receipt.reversal.kind === "error"
      ? "Reversed · recording error"
      : `Returned on ${receipt.reversal.date}`;

/** P2G-R: settlement amounts are the payout's own, never converted: they are shown in its currency. */
const nativeMoney = (progress: PayoutProgress, value: number) => formatMoney(value, progress.pending.currency ?? "USD");

function ReversalForm({ progress, view, onDone, onCancel }: { progress: PayoutProgress; view: ReceiptView; onDone: (message: string) => void; onCancel: () => void }) {
  const [kind, setKind] = useState("error");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    const form = new FormData(e.currentTarget);
    const input = { kind, reason: formText(form, "reversalReason"), date: kind === "returned" ? formText(form, "reversalDate") : "" };
    const built = buildReversal(view.receipt, input);
    if ("error" in built) return setError(built.error);
    const message = "Receipt reversed. Outstanding balance and totals updated.";
    if (PERSONAL) {
      setSaving(true);
      setError("");
      const answer = await callServer<{ settlements: Settlements }>(() => reversePayoutReceiptAction(view.key, input));
      setSaving(false);
      if (!answer.ok) return setError(answer.error);
      putSavedSettlements(answer.data.settlements);
      return onDone(message);
    }
    onDone(reversePayoutReceipt(progress.pending.id, view.key, built.reversal) ? message : "Receipt reversed for this session only; browser storage unavailable.");
  };
  return (
    <form onSubmit={submit} autoComplete="off" noValidate className="mt-4 rounded-lg border border-border px-3.5 py-2.5">
      <strong className="block font-semibold">{`Reverse receipt of ${nativeMoney(progress, view.amount)} received ${view.receipt.receivedDate}`}</strong>
      <p className="text-xs text-muted-foreground">
        {kind === "error"
          ? "Recorded by mistake: it is removed from every total and period. The receipt and the reason stay in its history."
          : "The money went back: the receipt stays in its own month, and the reversal counts on the date below."}
      </p>
      <Field label="Reversal type" htmlFor="reversalKind">
        <NativeSelect id="reversalKind" value={kind} onValueChange={setKind} options={Object.entries(REVERSALS).map(([value, label]) => ({ value, label }))} />
      </Field>
      {kind === "returned" && (
        <TextField id="reversalDate" label="Date the money went back" type="date" min={view.receipt.receivedDate} max={DEMO_TODAY} defaultValue={DEMO_TODAY} />
      )}
      <TextField id="reversalReason" label="Reason" maxLength={500} required />
      <div className="financial-actions mt-2">
        <Button variant="primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : `Confirm reversal of ${nativeMoney(progress, view.amount)}`}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
      <span className="profile-status" role="alert">
        {error}
      </span>
    </form>
  );
}

/** Requested, received and outstanding amounts of one payout, its receipts and their reversals. */
export function PayoutDialog({ pendingId, onClose, onRecord, onSaved }: { pendingId: string; onClose: () => void; onRecord: () => void; onSaved: (message: string) => void }) {
  const { accounts, payouts } = useWorkspace();
  const progress = payouts.get(pendingId);
  const [reversing, setReversing] = useState<string | null>(null);
  if (!progress) return null;
  const { pending } = progress;
  const target = progress.receipts.find((r) => r.key === reversing);
  return (
    <DrawerDialog open onClose={onClose} title="Payout settlement">
      <DetailPair label="Account" value={accounts.find((a) => a.id === pending.account)?.label ?? "Unknown"} />
      <DetailPair label="Requested payout" value={nativeMoney(progress, progress.requested)} />
      <DetailPair label="Total received" value={nativeMoney(progress, progress.received)} />
      <DetailPair label="Outstanding" value={nativeMoney(progress, progress.outstanding)} />
      <DetailPair label="Status" value={<Badge label={progress.status} tone={progress.status === "Fully Received" ? "neutral" : "pending"} />} />
      <DetailPair label="Requested on" value={pending.date} />
      <DetailPair label="Currency" value={pending.currency ?? "USD"} />
      {pending.reference && <DetailPair label="Reference / notes" value={pending.reference} />}
      <h3 className="mt-4 font-semibold">Receipts</h3>
      {progress.receipts.length === 0 && <p className="text-xs text-muted-foreground">No payment received yet.</p>}
      <ul aria-label="Receipt history" className="grid gap-2">
        {progress.receipts.map((view) => (
          <li key={view.key} className="rounded-lg border border-border px-3.5 py-2.5">
            <strong className="block font-semibold">{`${nativeMoney(progress, view.amount)} · ${view.receipt.receivedDate}`}</strong>
            <span className="block text-xs text-muted-foreground wrap-anywhere">
              {[receiptState(view), view.receipt.recordId && "linked ledger record", view.receipt.reference, view.receipt.notes].filter(Boolean).join(" · ")}
            </span>
            {view.receipt.reversal && <span className="block text-xs text-muted-foreground wrap-anywhere">{`Reason: ${view.receipt.reversal.reason}`}</span>}
            <span className="block text-xs text-muted-foreground">{`Receipt ID ${view.key}${view.receipt.createdAt ? ` · recorded ${view.receipt.createdAt.slice(0, 10)}` : ""}`}</span>
            {view.active && !target && (
              <Button size="small" className="mt-1" aria-label={`Reverse receipt of ${nativeMoney(progress, view.amount)} received ${view.receipt.receivedDate}`} onClick={() => setReversing(view.key)}>
                Reverse
              </Button>
            )}
          </li>
        ))}
      </ul>
      {target && <ReversalForm progress={progress} view={target} onCancel={() => setReversing(null)} onDone={(message) => { setReversing(null); onSaved(message); }} />}
      {progress.outstanding > 0 && !target && (
        <div className="financial-actions mt-4">
          <Button variant="primary" onClick={onRecord}>
            Record payment
          </Button>
        </div>
      )}
    </DrawerDialog>
  );
}
