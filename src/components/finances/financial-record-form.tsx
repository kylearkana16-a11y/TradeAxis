"use client";

import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { accountOptions } from "@/components/common/filters";
import { Notice } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { acceptOf, describeRule } from "@/lib/attachments";
import { CERTIFICATE_ACCEPT, MAX_CERTIFICATE_MB, readEvidence } from "@/lib/certificates";
import { newClientKey, uploadFile } from "@/state/files";
import { ReceiptPanel } from "./receipt-panel";
import { DEMO_TODAY } from "@/lib/dates";
import { isActive, type CashRecord, type Settlements } from "@/lib/domain/types";
import { isDemo } from "@/lib/accounts/environment";
import { PERSONAL } from "@/lib/mode";
import { createLedgerEntryAction, updateLedgerEntryAction } from "@/server/actions/ledger";
import { callServer } from "@/state/saved-records";
import { currencyOf, isGeneral } from "@/lib/finance/cash";
import {
  buildGeneralRecord,
  CURRENCIES,
  CUSTOM_CATEGORY,
  deductibilityOf,
  deductibilityOptions,
  PORTION_UNITS,
  EXPENSE_CATEGORIES,
  GENERAL_TYPES,
  PAYMENT_STATUSES,
  recurrenceOptions,
} from "@/lib/finance/general";
import { buildFinancialRecord, isSameEntry, recordTypeId, recordTypeOptions, scopeOfTab, tabOf } from "@/lib/finance/records";
import { pendingMatch } from "@/lib/finance/settlement";
import { nativeRecord } from "@/lib/finance/fx";
import { ConversionField } from "./conversion-field";
import { setUi } from "@/state/ui-store";
import { addCashRecord, newId, putRecordReceipt, putSavedCash, updateCashRecord, useWorkspace } from "@/state/workspace-store";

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
export function FinancialRecordForm({ record: shown, template: suggested, accountId, general, onSaved, onCancel }: FinancialRecordFormProps) {
  const { accounts, cash } = useWorkspace();
  // Forms edit the record as saved, in its own currency, never a converted copy (P2G-R).
  const record = shown && nativeRecord(shown);
  const template = suggested && { ...nativeRecord(suggested), due: suggested.due };
  const initial = record ?? template;
  const [currency, setCurrency] = useState(initial ? currencyOf(initial) : "USD");
  const [amountText, setAmountText] = useState(initial ? String(initial.amount) : "");
  const [dateText, setDateText] = useState(record?.date ?? template?.due ?? DEMO_TODAY);
  const selectable = accounts.filter((a) => isActive(a) || a.id === initial?.account);
  /** Finances hold actual money only: demo accounts are never offered (DEMO_CASH, DEMO_LINK). */
  const cashAccounts = selectable.filter((a) => !isDemo(a));
  /** A general expense saved with a demo link before this rule keeps it while it is corrected. */
  const linkable = selectable.filter((a) => !isDemo(a) || a.id === record?.account);
  const [scope, setScope] = useState((initial ? isGeneral(initial) : general || !cashAccounts.length) ? "general" : "account");
  const [chosen, setChosen] = useState(initial?.account || accountId);
  const account = cashAccounts.find((a) => a.id === chosen) ?? cashAccounts[0];
  const typeOptions = account ? recordTypeOptions(account) : [];
  const [chosenType, setChosenType] = useState(initial && !isGeneral(initial) ? recordTypeId(initial) : "");
  const accountType = typeOptions.find((o) => o.value === chosenType)?.value ?? typeOptions[0]?.value ?? "";
  const [generalType, setGeneralType] = useState(record?.group === "overheadRefund" ? "refund" : "expense");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const isGeneralScope = scope === "general";
  /** No eligible real account: the account-specific form cannot be filled in. */
  const noAccount = !isGeneralScope && !account;
  /** Only expenses are reviewed; deposits, withdrawals, payouts and refunds are not. */
  const reviewable = isGeneralScope ? generalType === "expense" : /^(expense|liveExpense)\|/.test(accountType);
  const custom = initial && isGeneral(initial) && !EXPENSE_CATEGORIES.includes(initial.kind);
  const [category, setCategory] = useState(custom ? CUSTOM_CATEGORY : initial && isGeneral(initial) ? initial.kind : EXPENSE_CATEGORIES[0]);
  const [review, setReview] = useState<string>(initial ? deductibilityOf(initial) : "unreviewed");
  /** A settled payout keeps its account and type; only its receipt details can be corrected. */
  const settled = Boolean(record?.pendingSince);
  /** Personal mode: the new record's id, chosen once per form, so a second submission of the same entry saves nothing more. */
  const [draftId] = useState(() => (PERSONAL ? crypto.randomUUID() : ""));
  /** P2H: one key per form, so a repeated submission keeps one receipt reservation. */
  const [receiptKey] = useState(() => (PERSONAL ? newClientKey() : ""));

  async function attachNewReceipt(recordId: string, file: File): Promise<string> {
    setError("");
    const result = await uploadFile({ purpose: "receipt", targetId: recordId, file, clientKey: receiptKey });
    if (!result.ok) return ` The receipt was not saved: ${result.error} Attach it again from Edit.`;
    if (result.data.purpose === "receipt") {
      putRecordReceipt(result.data.recordId, { name: result.data.file.name, mime: result.data.file.mime, data: "", fileId: result.data.file.id, size: result.data.file.size });
    }
    return " Receipt saved.";
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const form = new FormData(e.currentTarget);
    const text = (name: string) => formText(form, name);
    const file = form.get("financialReceipt");
    const id = record?.id ?? (PERSONAL ? draftId : newId("M"));
    let receipt = form.get("removeReceipt") ? undefined : record?.receipt;
    if (!PERSONAL && file instanceof File && file.name) {
      setSaving(true);
      const read = await readEvidence(file);
      setSaving(false);
      if ("error" in read) return setError(read.error);
      receipt = read.file;
    }
    const generalFields = {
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
            deductibleValue: text("deductibleValue"),
            deductibleUnit: text("deductibleUnit"),
      reference: text("financialRef"),
    };
    const accountFields = {
      accountId: account?.id ?? "",
      type: settled ? recordTypeId(record!) : accountType,
      amount: text("financialAmount"),
      date: text("financialDate"),
      reference: text("financialRef"),
      deductibility: text("financialDeductibility"),
      deductibleValue: text("deductibleValue"),
      deductibleUnit: text("deductibleUnit"),
    };
    const result = isGeneralScope
      ? buildGeneralRecord(generalFields, accounts, id, receipt, undefined, record?.account)
      : buildFinancialRecord(accountFields, accounts, id, receipt);
    if ("error" in result) return setError(result.error);
    const saved = result.record;
    if (record?.pendingSince && (saved.date < record.pendingSince || saved.date > DEMO_TODAY)) {
      return setError(`Enter a received date from ${record.pendingSince} to ${DEMO_TODAY}.`);
    }
    if (!record) {
      const pending = pendingMatch(saved, cash);
      const repeated = cash.find((r) => isSameEntry(r, saved));
      const question = pending
        ? `A payout of the same amount is pending since ${pending.date}. If this is that payout, cancel and use “Record payment” under Pending payouts. Record a separate payout?`
        : repeated && `The same record already exists on ${repeated.date}. Save a second one?`;
      if (question && !window.confirm(question)) return;
    }
    if (PERSONAL) {
      const rate = { rate: text("fxRate"), source: text("fxSource") };
      const draft = isGeneralScope ? { scope: "general", fields: generalFields, rate } : { scope: "account", fields: accountFields };
      setSaving(true);
      setError("");
      const answer = await callServer<{ record: CashRecord; settlements?: Settlements }>(() => (record ? updateLedgerEntryAction(record.id, draft) : createLedgerEntryAction(id, draft)));
      setSaving(false);
      if (!answer.ok) return setError(answer.error);
      putSavedCash([answer.data.record], answer.data.settlements);
      // P2H: a receipt chosen for a new record is uploaded only after the record itself is saved, and reported on its own.
      const receiptNote = !record && file instanceof File && file.name ? await attachNewReceipt(answer.data.record.id, file) : "";
      // A settled payout is stored as its pending row; the page shows it as received, so its tab follows the form's record.
      const tab = tabOf(saved.group);
      setUi({ period: "all", accountFilter: "all", financeScope: scopeOfTab(tab), financeTab: tab, financeEntry: { open: false, accountId: saved.account || accountId } });
      return onSaved(`Financial record saved. Overview and account totals updated.${receiptNote}`);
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
                <NativeSelect id="generalType" name="generalType" value={generalType} onValueChange={setGeneralType} options={GENERAL_TYPES} />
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
              <Field label="Transaction currency" htmlFor="generalCurrency" help="The original amount is always kept in this currency.">
                <NativeSelect id="generalCurrency" name="generalCurrency" value={currency} onValueChange={setCurrency} options={toOptions(CURRENCIES)} />
              </Field>
              <Field label="Payment status" htmlFor="generalStatus">
                <NativeSelect
                  id="generalStatus"
                  name="generalStatus"
                  defaultValue={record?.group === "payable" ? "Unpaid" : "Paid"}
                  options={PAYMENT_STATUSES}
                />
              </Field>
              {linkable.length > 0 && (
                <Field label="Linked account (optional)" htmlFor="generalAccount" help="Real accounts only. Counts the expense toward that account’s finances.">
                  <NativeSelect
                    id="generalAccount"
                    name="generalAccount"
                    defaultValue={linkable.some((a) => a.id === initial?.account) ? initial?.account : ""}
                    options={[{ value: "", label: "None · whole business" }, ...accountOptions(linkable)]}
                  />
                </Field>
              )}
              <Field label="Repeats" htmlFor="generalRecurring" help="Shows a reminder. A reminder never counts as paid.">
                <NativeSelect id="generalRecurring" name="generalRecurring" defaultValue={initial?.recurring ?? ""} options={recurrenceOptions} />
              </Field>
            </>
          ) : account ? (
            <>
              <Field label="Trading account" htmlFor="financialAccount" help="Real accounts only, connected or not.">
                <NativeSelect
                  id="financialAccount"
                  value={account.id}
                  options={accountOptions(cashAccounts)}
                  onValueChange={(next) => {
                    setChosen(next);
                    setChosenType("");
                  }}
                  disabled={settled}
                />
              </Field>
              <Field label="Record type / category" htmlFor="financialKind">
                <NativeSelect id="financialKind" name="financialKind" value={accountType} onValueChange={setChosenType} options={typeOptions} disabled={settled} />
              </Field>
            </>
          ) : (
            <Notice className="full finance-empty">
              <strong>No eligible real accounts</strong>
              <span>Demo accounts are excluded from actual financial records.</span>
              <ButtonLink size="small" href="/accounts">Go to Accounts</ButtonLink>
            </Notice>
          )}
          {!noAccount && (
            <>
              <TextField
                id="financialAmount"
                label={isGeneralScope ? "Actual amount" : "Actual amount (USD)"}
                type="number"
                min="0.01"
                step="0.01"
                required
                placeholder="149.00"
                defaultValue={initial?.amount}
                onChange={(e) => setAmountText(e.currentTarget.value)}
              />
              <TextField
                id="financialDate"
                label={isGeneralScope ? "Paid, received or due date" : "Paid / received date"}
                type="date"
                required
                defaultValue={record?.date ?? template?.due ?? DEMO_TODAY}
                onChange={(e) => setDateText(e.currentTarget.value)}
              />
              {isGeneralScope && <ConversionField currency={currency} amount={amountText} date={dateText} lockedRateId={record && currencyOf(record) === currency && record.date === dateText ? record.fxRateId : undefined} />}
              {reviewable && (
                <Field label="Deductibility review" htmlFor="financialDeductibility" help="Optional, your own classification. Not tax advice; the full amount is kept.">
                  <NativeSelect id="financialDeductibility" name="financialDeductibility" value={review} onValueChange={setReview} options={deductibilityOptions} />
                </Field>
              )}
              {reviewable && review === "partial" && (
                <>
                  <TextField
                    id="deductibleValue"
                    label="Deductible part"
                    inputMode="decimal"
                    required
                    defaultValue={initial?.deductibleAmount?.toFixed(2)}
                    help={
                      initial?.deductibility === "partial" && initial.deductibleAmount === undefined
                        ? "Not confirmed yet: enter the deductible amount or percentage to complete the review."
                        : "Your own classification. The full expense amount is kept."
                    }
                  />
                  <Field label="Deductible part as" htmlFor="deductibleUnit">
                    <NativeSelect id="deductibleUnit" name="deductibleUnit" defaultValue="amount" options={PORTION_UNITS} />
                  </Field>
                </>
              )}
              {PERSONAL && record ? (
                <ReceiptPanel record={record} />
              ) : (
                <TextField
                  id="financialReceipt"
                  label="Receipt or invoice (optional)"
                  type="file"
                  accept={PERSONAL ? acceptOf("receipt") : CERTIFICATE_ACCEPT}
                  help={
                    PERSONAL
                      ? `${describeRule("receipt")} · stored privately after the record is saved. Supporting evidence only.`
                      : `${record?.receipt ? `Saved: ${record.receipt.name}. A new file replaces it. ` : ""}PDF or image, up to ${MAX_CERTIFICATE_MB} MB, kept in this browser only.`
                  }
                />
              )}
              {!PERSONAL && record?.receipt && (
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
            </>
          )}
          <div className="full financial-actions">
            <Button variant="primary" type="submit" busy={saving} disabled={noAccount}>
              {PERSONAL && saving ? "Saving…" : "Save financial record"}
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
