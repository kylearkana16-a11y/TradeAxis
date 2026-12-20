"use client";

import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { accountOptions } from "@/components/common/filters";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { CERTIFICATE_ACCEPT, MAX_CERTIFICATE_MB, readEvidence } from "@/lib/certificates";
import { DEMO_TODAY } from "@/lib/dates";
import { isActive, type CashRecord } from "@/lib/domain/types";
import { currencyOf, isGeneral } from "@/lib/finance/cash";
import {
  buildGeneralRecord,
  CURRENCIES,
  CUSTOM_CATEGORY,
  deductibilityOf,
  deductibilityOptions,
  EXPENSE_CATEGORIES,
  GENERAL_TYPES,
  PAYMENT_STATUSES,
  recurrenceOptions,
} from "@/lib/finance/general";
import { buildFinancialRecord, isSameEntry, recordTypeId, recordTypeOptions, scopeOfTab, tabOf } from "@/lib/finance/records";
import { pendingMatch } from "@/lib/finance/settlement";
import { setUi } from "@/state/ui-store";
import { addCashRecord, newId, updateCashRecord, useWorkspace } from "@/state/workspace-store";

interface FinancialRecordFormProps {
  /** Record being edited. */
  record?: CashRecord;
  /** Earlier payment whose details a new record repeats. */
  template?: CashRecord & { due: string };
  /** Account suggested for a new account-specific record. */
  accountId: string;
  /** Starts a new record in the general scope. */
  general?: boolean;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

const SCOPES = [
  { value: "account", label: "Account-specific" },
  { value: "general", label: "General (no account needed)" },
];

/** Adds or edits one cash record. Trading P&L is never entered here. */
export function FinancialRecordForm({ record, template, accountId, general, onSaved, onCancel }: FinancialRecordFormProps) {
  const { accounts, cash } = useWorkspace();
  const initial = record ?? template;
  const [scope, setScope] = useState(initial ? (isGeneral(initial) ? "general" : "account") : general ? "general" : "account");
  const selectable = accounts.filter((a) => isActive(a) || a.id === initial?.account);
  const [chosen, setChosen] = useState(initial?.account || accountId);
  const account = selectable.find((a) => a.id === chosen) ?? selectable[0];
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const isGeneralScope = scope === "general";
  const custom = initial && isGeneral(initial) && !EXPENSE_CATEGORIES.includes(initial.kind);
  const [category, setCategory] = useState(custom ? CUSTOM_CATEGORY : initial && isGeneral(initial) ? initial.kind : EXPENSE_CATEGORIES[0]);
  /** A settled payout keeps its account and type; only its receipt details can be corrected. */
  const settled = Boolean(record?.pendingSince);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => formText(form, name);
    const file = form.get("financialReceipt");
    const id = record?.id ?? newId("M");
    let receipt = form.get("removeReceipt") ? undefined : record?.receipt;
    if (file instanceof File && file.name) {
      setSaving(true);
      const read = await readEvidence(file);
      setSaving(false);
      if ("error" in read) return setError(read.error);
      receipt = read.file;
    }
    const result = isGeneralScope
      ? buildGeneralRecord(
          {
            type: text("generalType"),
            category: text("generalCategory"),
            customCategory: text("generalCustom"),
            description: text("generalDescription"),
            amount: text("financialAmount"),
            currency: text("generalCurrency"),
            status: text("generalStatus"),
            date: text("financialDate"),
            accountId: text("generalAccount"),
            recurring: text("generalRecurring"),
            deductibility: text("financialDeductibility"),
            reference: text("financialRef"),
          },
          accounts,
          id,
          receipt,
        )
      : buildFinancialRecord(
          {
            accountId: account?.id ?? "",
            type: settled ? recordTypeId(record!) : text("financialKind"),
            amount: text("financialAmount"),
            date: text("financialDate"),
            reference: text("financialRef"),
            deductibility: text("financialDeductibility"),
          },
          accounts,
          id,
          receipt,
        );
    if ("error" in result) return setError(result.error);
    const saved = result.record;
    if (record?.pendingSince && (saved.date < record.pendingSince || saved.date > DEMO_TODAY)) {
      return setError(`Enter a received date from ${record.pendingSince} to ${DEMO_TODAY}.`);
    }
    if (!record) {
      const pending = pendingMatch(saved, cash);
      const repeated = cash.find((r) => isSameEntry(r, saved));
      const question = pending
        ? `A payout of the same amount is pending since ${pending.date}. If this is that payout, cancel and use “Mark received” under Pending payouts. Record a separate payout?`
        : repeated && `The same record already exists on ${repeated.date}. Save a second one?`;
      if (question && !window.confirm(question)) return;
    }
    const stored = record ? updateCashRecord({ ...saved, source: record.source, ...(record.pendingSince && { pendingSince: record.pendingSince }) }) : addCashRecord(saved);
    // Clear the filters so the record is always visible.
    const tab = tabOf(saved.group);
    setUi({ period: "all", accountFilter: "all", financeScope: scopeOfTab(tab), financeTab: tab, financeEntry: { open: false, accountId: saved.account || accountId } });
    onSaved(
      stored
        ? "Financial record saved. Overview and account totals updated."
        : "Record added for this session only; browser storage unavailable.",
    );
  }

  return (
    <Card className="panel form-block page-panel">
      <h2>{record ? "Edit financial record" : "Add financial record"}</h2>
      <p>
        Record an actual paid expense, received payout, refund or personal transfer, for one account or for the whole business. Trading execution
        P&L is recorded separately.
      </p>
      <form onSubmit={submit} autoComplete="off">
        <div className="v7-form-grid">
          {!record && (
            <Field label="Record scope" htmlFor="financialScope">
              <NativeSelect id="financialScope" value={scope} options={SCOPES} onValueChange={setScope} />
            </Field>
          )}
          {isGeneralScope ? (
            <>
              <Field label="Transaction type" htmlFor="generalType">
                <NativeSelect
                  id="generalType"
                  name="generalType"
                  defaultValue={record?.group === "overheadRefund" ? "refund" : "expense"}
                  options={GENERAL_TYPES}
                />
              </Field>
              <Field label="Category" htmlFor="generalCategory">
                <NativeSelect
                  id="generalCategory"
                  name="generalCategory"
                  value={category}
                  onValueChange={setCategory}
                  options={toOptions([...EXPENSE_CATEGORIES, CUSTOM_CATEGORY])}
                />
              </Field>
              {category === CUSTOM_CATEGORY && (
                <TextField id="generalCustom" label="Custom category name" required maxLength={60} defaultValue={custom ? initial.kind : ""} />
              )}
              <TextField id="generalDescription" label="Description" maxLength={120} defaultValue={initial?.description} placeholder="Plan, vendor or purpose" />
              <Field label="Currency" htmlFor="generalCurrency" help="Other currencies are never added to USD totals.">
                <NativeSelect id="generalCurrency" name="generalCurrency" defaultValue={initial ? currencyOf(initial) : "USD"} options={toOptions(CURRENCIES)} />
              </Field>
              <Field label="Payment status" htmlFor="generalStatus">
                <NativeSelect
                  id="generalStatus"
                  name="generalStatus"
                  defaultValue={record?.group === "payable" ? "Unpaid" : "Paid"}
                  options={PAYMENT_STATUSES}
                />
              </Field>
              <Field label="Linked account (optional)" htmlFor="generalAccount" help="Counts the expense toward that account’s finances.">
                <NativeSelect
                  id="generalAccount"
                  name="generalAccount"
                  defaultValue={initial?.account ?? ""}
                  options={[{ value: "", label: "None · whole business" }, ...accountOptions(selectable)]}
                />
              </Field>
              <Field label="Repeats" htmlFor="generalRecurring" help="Shows a reminder. A reminder never counts as paid.">
                <NativeSelect id="generalRecurring" name="generalRecurring" defaultValue={initial?.recurring ?? ""} options={recurrenceOptions} />
              </Field>
            </>
          ) : (
            account && (
              <>
                <Field label="Trading account" htmlFor="financialAccount">
                  <NativeSelect id="financialAccount" value={account.id} options={accountOptions(selectable)} onValueChange={setChosen} disabled={settled} />
                </Field>
                <Field label="Record type / category" htmlFor="financialKind">
                  <NativeSelect
                    key={account.id}
                    id="financialKind"
                    name="financialKind"
                    options={recordTypeOptions(account)}
                    defaultValue={record ? recordTypeId(record) : undefined}
                    disabled={settled}
                  />
                </Field>
              </>
            )
          )}
          <TextField
            id="financialAmount"
            label={isGeneralScope ? "Actual amount" : "Actual amount (USD)"}
            type="number"
            min="0.01"
            step="0.01"
            required
            placeholder="149.00"
            defaultValue={initial?.amount}
          />
          <TextField
            id="financialDate"
            label={isGeneralScope ? "Paid, received or due date" : "Paid / received date"}
            type="date"
            required
            defaultValue={record?.date ?? template?.due ?? DEMO_TODAY}
          />
          <Field label="Deductibility review" htmlFor="financialDeductibility" help="Your own review for expenses. Not tax advice.">
            <NativeSelect
              id="financialDeductibility"
              name="financialDeductibility"
              defaultValue={initial ? deductibilityOf(initial) : "unreviewed"}
              options={deductibilityOptions}
            />
          </Field>
          <TextField
            id="financialReceipt"
            label="Receipt or invoice (optional)"
            type="file"
            accept={CERTIFICATE_ACCEPT}
            help={`${record?.receipt ? `Saved: ${record.receipt.name}. A new file replaces it. ` : ""}PDF or image, up to ${MAX_CERTIFICATE_MB} MB, kept in this browser only.`}
          />
          {record?.receipt && (
            <label className="switch full">
              <input type="checkbox" name="removeReceipt" /> Remove the saved receipt
            </label>
          )}
          <TextField
            id="financialRef"
            label="Reference / notes (optional)"
            full
            maxLength={160}
            placeholder="Receipt reference or reason"
            defaultValue={record?.reference}
          />
          <div className="full financial-actions">
            <Button variant="primary" type="submit" disabled={saving || (!isGeneralScope && !account)}>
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
