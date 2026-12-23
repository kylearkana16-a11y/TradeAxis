"use client";

import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { DEMO_TODAY } from "@/lib/dates";
import type { CashRecord } from "@/lib/domain/types";
import { buildSettlement, recordedReceipts } from "@/lib/finance/settlement";
import { formatUsd } from "@/lib/format";
import { PERSONAL } from "@/lib/mode";
import { settlePayoutAction } from "@/server/actions/ledger";
import { callServer } from "@/state/saved-records";
import { setUi } from "@/state/ui-store";
import { putSavedSettlement, settlePayout, useWorkspace } from "@/state/workspace-store";

interface SettlePayoutFormProps {
  payout: CashRecord;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

/** Several receipts match: the owner names the right one, none is linked by guess. */
const CHOOSE = "choose";

/** Marks one pending payout received. Cash already in the ledger is linked rather than counted again. */
export function SettlePayoutForm({ payout, onSaved, onCancel }: SettlePayoutFormProps) {
  const { accounts, cash } = useWorkspace();
  const receipts = recordedReceipts(payout, cash);
  const [recordId, setRecordId] = useState(receipts.length > 1 ? CHOOSE : (receipts[0]?.id ?? ""));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    if (recordId === CHOOSE) return setError("Choose which recorded payout this is, or a separate payment.");
    const receivedDate = formText(new FormData(e.currentTarget), "receivedDate");
    const result = buildSettlement(payout.id, { receivedDate, recordId }, cash);
    if ("error" in result) return setError(result.error);
    if (PERSONAL) {
      setSaving(true);
      setError("");
      const answer = await callServer(() => settlePayoutAction(payout.id, { receivedDate, recordId }));
      setSaving(false);
      if (!answer.ok) return setError(answer.error);
      putSavedSettlement(answer.data.pendingId, answer.data.settlement);
      setUi({ period: "all", accountFilter: "all", financeScope: "prop", financeTab: "prop" });
      return onSaved("Payout marked received. Overview and account totals updated.");
    }
    const stored = settlePayout(payout.id, result.settlement);
    // Clear the filters so the received payout is always visible.
    setUi({ period: "all", accountFilter: "all", financeScope: "prop", financeTab: "prop" });
    onSaved(
      stored
        ? "Payout marked received. Overview and account totals updated."
        : "Payout marked received for this session only; browser storage unavailable.",
    );
  };

  return (
    <Card className="panel form-block page-panel">
      <h2>Mark payout received</h2>
      <p>
        {`${accounts.find((a) => a.id === payout.account)?.label ?? "Unknown"} · ${formatUsd(payout.amount)} · pending since ${payout.date}`}
      </p>
      <form onSubmit={submit} autoComplete="off" noValidate>
        <div className="v7-form-grid">
          {receipts.length > 0 && (
            <Field
              label="Received cash"
              htmlFor="receivedRecord"
              help="A received payout of the same amount is already in the ledger. Link it so the cash is counted once."
              full
            >
              <NativeSelect
                id="receivedRecord"
                value={recordId}
                onValueChange={setRecordId}
                options={[
                  ...(receipts.length > 1 ? [{ value: CHOOSE, label: "Choose the matching payout…" }] : []),
                  ...receipts.map((r) => ({ value: r.id, label: `Already recorded on ${r.date}${r.reference ? ` · ${r.reference}` : ""}` })),
                  { value: "", label: "Separate payment, not recorded yet" },
                ]}
              />
            </Field>
          )}
          {!recordId && (
            <TextField
              id="receivedDate"
              label="Received date"
              type="date"
              min={payout.date}
              max={DEMO_TODAY}
              defaultValue={DEMO_TODAY}
            />
          )}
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
