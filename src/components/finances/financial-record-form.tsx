"use client";

import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { accountOptions } from "@/components/common/filters";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { DEMO_TODAY } from "@/lib/dates";
import { isActive, type Account } from "@/lib/domain/types";
import { buildFinancialRecord, recordTypeOptions } from "@/lib/finance/records";
import { pendingMatch } from "@/lib/finance/settlement";
import { setUi } from "@/state/ui-store";
import { addCashRecord, newId, useWorkspace } from "@/state/workspace-store";

interface FinancialRecordFormProps {
  account: Account;
  onAccountChange: (accountId: string) => void;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

/** Adds one cash record to an existing account. Trading P&L is never entered here. */
export function FinancialRecordForm({ account, onAccountChange, onSaved, onCancel }: FinancialRecordFormProps) {
  const { accounts, cash } = useWorkspace();
  const [error, setError] = useState("");

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const result = buildFinancialRecord(
      {
        accountId: account.id,
        type: formText(form, "financialKind"),
        amount: formText(form, "financialAmount"),
        date: formText(form, "financialDate"),
        reference: formText(form, "financialRef"),
      },
      accounts,
      newId,
    );
    if ("error" in result) return setError(result.error);
    const duplicate = pendingMatch(result.record, cash);
    if (
      duplicate &&
      !window.confirm(
        `A payout of the same amount is pending since ${duplicate.date}. If this is that payout, cancel and use “Mark received” under Pending payouts. Record a separate payout?`,
      )
    )
      return;
    const stored = addCashRecord(result.record);
    // Clear the filters so the new record is always visible.
    setUi({ period: "all", accountFilter: "all", financeTab: result.tab, financeEntry: { open: false, accountId: account.id } });
    onSaved(
      stored
        ? "Financial record saved. Overview and account totals updated."
        : "Record added for this session only; browser storage unavailable.",
    );
  };

  return (
    <Card className="panel form-block page-panel">
      <h2>Add financial record</h2>
      <p>
        Attach an actual paid expense, received payout, refund or personal transfer to its account. Trading execution P&L is recorded
        separately.
      </p>
      <form onSubmit={submit} autoComplete="off">
        <div className="v7-form-grid">
          <Field label="Trading account" htmlFor="financialAccount">
            <NativeSelect id="financialAccount" value={account.id} options={accountOptions(accounts.filter(isActive))} onValueChange={onAccountChange} />
          </Field>
          <Field label="Record type / category" htmlFor="financialKind">
            <NativeSelect key={account.id} id="financialKind" name="financialKind" options={recordTypeOptions(account)} />
          </Field>
          <TextField id="financialAmount" label="Actual amount (USD)" type="number" min="0.01" step="0.01" required placeholder="149.00" />
          <TextField id="financialDate" label="Paid / received date" type="date" required defaultValue={DEMO_TODAY} />
          <TextField id="financialRef" label="Reference / notes (optional)" full maxLength={160} placeholder="Receipt reference or reason" />
          <div className="full financial-actions">
            <Button variant="primary" type="submit">
              Save financial record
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
