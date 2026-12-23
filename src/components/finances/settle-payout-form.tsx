"use client";

import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { DEMO_TODAY } from "@/lib/dates";
import type { CashRecord, Settlements } from "@/lib/domain/types";
import { buildReceipt, recordedReceipts } from "@/lib/finance/settlement";
import { formatUsd } from "@/lib/format";
import { PERSONAL } from "@/lib/mode";
import { recordPayoutReceiptAction } from "@/server/actions/ledger";
import { callServer } from "@/state/saved-records";
import { setUi } from "@/state/ui-store";
import { addPayoutReceipt, putSavedSettlements, useWorkspace } from "@/state/workspace-store";

interface SettlePayoutFormProps {
  payout: CashRecord;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

/** Several receipts match: the owner names the right one, none is linked by guess. */
const CHOOSE = "choose";

/**
 * Records one payment received for a pending payout: the whole outstanding balance or a part of it. Cash already in the ledger is
 * linked rather than counted again. The receipt id is fixed when the form opens, so a double submission saves one receipt.
 */
export function SettlePayoutForm({ payout, onSaved, onCancel }: SettlePayoutFormProps) {
  const { accounts, cash, storedCash, payouts, settlements } = useWorkspace();
  const progress = payouts.get(payout.id);
  const outstanding = progress?.outstanding ?? payout.amount;
  const receipts = recordedReceipts({ ...payout, amount: outstanding }, cash, settlements);
  const [receiptId] = useState(() => crypto.randomUUID());
  const [recordId, setRecordId] = useState(receipts.length > 1 ? CHOOSE : (receipts[0]?.id ?? ""));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving || !progress) return;
    if (recordId === CHOOSE) return setError("Choose which recorded payout this is, or a separate payment.");
    const form = new FormData(e.currentTarget);
    const input = {
      id: receiptId,
      amount: formText(form, "receivedAmount"),
      receivedDate: formText(form, "receivedDate"),
      recordId,
      reference: formText(form, "receiptReference"),
      notes: formText(form, "receiptNotes"),
    };
    const result = buildReceipt(payout.id, input, storedCash, settlements);
    if ("error" in result) return setError(result.error);
    const fully = Math.round(result.receipt.amount! * 100) === Math.round(outstanding * 100);
    const message = `${fully ? "Payout fully received" : "Payment recorded"}. Overview and account totals updated.`;
    if (PERSONAL) {
      setSaving(true);
      setError("");
      const answer = await callServer<{ settlements: Settlements }>(() => recordPayoutReceiptAction(payout.id, input));
      setSaving(false);
      if (!answer.ok) return setError(answer.error);
      putSavedSettlements(answer.data.settlements);
      setUi({ period: "all", accountFilter: "all", financeScope: "prop", financeTab: "prop" });
      return onSaved(message);
    }
    const saved = addPayoutReceipt(payout.id, result.receipt);
    // Clear the filters so the received payment is always visible.
    setUi({ period: "all", accountFilter: "all", financeScope: "prop", financeTab: "prop" });
    onSaved(saved ? message : "Payment recorded for this session only; browser storage unavailable.");
  };

  return (
    <Card className="panel form-block page-panel">
      <h2>Record payment</h2>
      <p>
        {`${accounts.find((a) => a.id === payout.account)?.label ?? "Unknown"} · requested ${formatUsd(progress?.requested ?? payout.amount)} · outstanding ${formatUsd(outstanding)} · pending since ${payout.date}`}
      </p>
      <form onSubmit={submit} autoComplete="off" noValidate>
        <div className="v7-form-grid">
          {receipts.length > 0 && (
            <Field
              label="Received cash"
              htmlFor="receivedRecord"
              help="A received payout of this account is already in the ledger. Link it so the cash is counted once."
              full
            >
              <NativeSelect
                id="receivedRecord"
                value={recordId}
                onValueChange={setRecordId}
                options={[
                  ...(receipts.length > 1 ? [{ value: CHOOSE, label: "Choose the matching payout…" }] : []),
                  ...receipts.map((r) => ({ value: r.id, label: `Already recorded on ${r.date} · ${formatUsd(r.amount)}${r.reference ? ` · ${r.reference}` : ""}` })),
                  { value: "", label: "Separate payment, not recorded yet" },
                ]}
              />
            </Field>
          )}
          {!recordId && (
            <>
              <TextField
                id="receivedAmount"
                label="Received amount"
                inputMode="decimal"
                defaultValue={outstanding.toFixed(2)}
                help={`Up to the outstanding ${formatUsd(outstanding)}.`}
              />
              <TextField id="receivedDate" label="Received date" type="date" min={payout.date} max={DEMO_TODAY} defaultValue={DEMO_TODAY} />
            </>
          )}
          <TextField id="receiptReference" label="Reference" maxLength={500} />
          <TextField id="receiptNotes" label="Notes" maxLength={500} />
          <div className="full financial-actions">
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Confirm received"}
            </Button>
            <Button onClick={onCancel}>Cancel</Button>
          </div>
          <span className="profile-status full" role="alert">
            {error}
          </span>
        </div>
      </form>
    </Card>
  );
}
