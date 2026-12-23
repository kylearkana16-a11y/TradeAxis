"use client";

import { ConfirmPhraseForm } from "@/components/common/confirm-phrase-form";
import { formatRate } from "@/lib/finance/currency";
import { nativeRecord } from "@/lib/finance/fx";
import { DetailPair } from "@/components/common/primitives";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog";
import type { CashRecord } from "@/lib/domain/types";
import { downloadUrl, isImageData, openPdf } from "@/lib/files";
import { downloadPrivateFile, openPrivateFile } from "@/state/files";
import { currencyOf, isGeneral, signedAmount } from "@/lib/finance/cash";
import { DEDUCTIBILITY, deductibilityOf, deductiblePercent, isExpense, RECURRENCE } from "@/lib/finance/general";
import { hasSettlementHistory } from "@/lib/finance/settlement";
import { recordPhrase } from "@/lib/finance/records";
import { formatMoney } from "@/lib/format";
import { PERSONAL } from "@/lib/mode";
import { deleteLedgerEntryAction } from "@/server/actions/ledger";
import { callServer } from "@/state/saved-records";
import { deleteCashRecord, dropSavedCash, useWorkspace } from "@/state/workspace-store";

const accountName = (record: CashRecord, accounts: readonly { id: string; label: string }[]) =>
  accounts.find((a) => a.id === record.account)?.label ?? "None · whole business";


/** P2G-R traceability: original amount, rate, its date and source, or why the record is not converted. */
function ConversionDetails({ record }: { record: CashRecord }) {
  const { fx } = record;
  if (!fx || fx.status === "same") return null;
  if (fx.status === "missing") {
    return <DetailPair label={`Converted (${fx.to})`} value={`N/A · no ${fx.from}→${fx.to} rate for ${fx.date}. Add it in Settings → Workspace preferences.`} />;
  }
  const original = nativeRecord(record);
  return (
    <>
      <DetailPair label={`Original amount (${fx.from})`} value={formatMoney(signedAmount(original), fx.from, true)} />
      {original.deductibleAmount !== undefined && <DetailPair label="Original deductible part" value={formatMoney(original.deductibleAmount, fx.from)} />}
      <DetailPair label="Exchange rate" value={fx.inverse ? `1 ${fx.to} = ${formatRate(fx.rate!)} ${fx.from} (used inverted)` : `1 ${fx.from} = ${formatRate(fx.rate!)} ${fx.to}`} />
      <DetailPair label="Rate date" value={`${fx.date}${fx.locked ? " · locked when saved" : ""}`} />
      <DetailPair label="Rate source" value={`${fx.source ?? ""}${fx.reference ? ` · ${fx.reference}` : ""}`} />
    </>
  );
}

export function RecordDetails({ record, onClose }: { record: CashRecord; onClose: () => void }) {
  const { accounts } = useWorkspace();
  const { receipt } = record;
  return (
    <DrawerDialog open onClose={onClose} title="Financial record">
      <DetailPair label="Record ID" value={record.id} />
      <DetailPair label="Scope" value={isGeneral(record) ? "General" : "Account-specific"} />
      <DetailPair label={isGeneral(record) ? "Category" : "Type"} value={record.kind} />
      {record.description && <DetailPair label="Description" value={record.description} />}
      <DetailPair label="Date" value={record.date} />
      {record.pendingSince && <DetailPair label="Pending since" value={record.pendingSince} />}
      <DetailPair label={record.fx?.status === "converted" ? `Amount (${currencyOf(record)})` : "Amount"} value={formatMoney(signedAmount(record), currencyOf(record), true)} />
      <ConversionDetails record={record} />
      <DetailPair label="Payment status" value={record.status} />
      <DetailPair label={isGeneral(record) ? "Linked account" : "Account"} value={accountName(record, accounts)} />
      {record.recurring && <DetailPair label="Repeats" value={RECURRENCE[record.recurring].label} />}
      {isExpense(record) && <DetailPair label="Deductibility review" value={DEDUCTIBILITY[deductibilityOf(record)]} />}
      {isExpense(record) && deductibilityOf(record) === "partial" && (
        <>
          <DetailPair
            label="Deductible amount"
            value={record.deductibleAmount === undefined ? "Not confirmed · needs review" : `${formatMoney(record.deductibleAmount, currencyOf(record))} (${deductiblePercent(record)}%)`}
          />
          {record.deductibleAmount !== undefined && (
            <DetailPair label="Non-deductible amount" value={formatMoney(Math.round((record.amount - record.deductibleAmount) * 100) / 100, currencyOf(record))} />
          )}
        </>
      )}
      {record.reference && <DetailPair label="Reference / notes" value={record.reference} />}
      <DetailPair label="Source" value={record.source} />
      <DetailPair
        label="Receipt or invoice"
        value={
          receipt?.fileId ? (
            // P2H: a private receipt opens through a fresh 5-minute address.
            <span className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 truncate">{receipt.name}</span>
              <Button size="small" onClick={() => void openPrivateFile(receipt.fileId!)}>
                View
              </Button>
              <Button size="small" onClick={() => void downloadPrivateFile(receipt.fileId!)}>
                Download
              </Button>
            </span>
          ) : receipt ? (
            <Button size="small" onClick={() => (isImageData(receipt.data) ? downloadUrl(receipt.data, receipt.name) : openPdf(receipt.data))}>
              {isImageData(receipt.data) ? "Download" : "Open PDF"}
            </Button>
          ) : (
            "None"
          )
        }
      />
    </DrawerDialog>
  );
}

export function DeleteRecordDialog({ record, onClose, onDeleted }: { record: CashRecord; onClose: () => void; onDeleted: (message: string) => void }) {
  const { accounts, settlements } = useWorkspace();
  const history = hasSettlementHistory(record.id, settlements);
  return (
    <AlertDialog open onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>Delete financial record permanently?</AlertDialogTitle>
        <AlertDialogDescription>
          This removes one record from the ledger. Every total, chart and report is recalculated. Trades are not affected.
          {history && " This payout has settlement history, so it cannot be deleted. Reverse a receipt on the payout instead."}
        </AlertDialogDescription>
        <div className="mt-4 rounded-lg border border-border px-3.5 py-2.5">
          <strong className="block font-semibold wrap-anywhere">
            {`${record.kind} · ${formatMoney(signedAmount(record), currencyOf(record), true)}`}
          </strong>
          <span className="text-xs text-muted-foreground wrap-anywhere">
            {`${record.date} · ${record.status} · ${accountName(record, accounts)}${record.receipt ? " · with receipt" : ""}`}
          </span>
        </div>
        {history ? (
          <Button className="mt-4" onClick={onClose}>
            Close
          </Button>
        ) : (
        <ConfirmPhraseForm
          // The phrase names the saved amount in its own currency, as the server checks it; a converted record lists its converted amount above.
          phrase={recordPhrase(nativeRecord(record))}
          action="Delete record"
          onConfirm={async () => {
            if (PERSONAL) {
              // Deleted on the server first; the page changes only after its answer.
              const result = await callServer(() => deleteLedgerEntryAction(record.id, recordPhrase(nativeRecord(record))));
              if (!result.ok) return result.error;
              dropSavedCash(record.id, result.data.settlements);
              return void onDeleted("Financial record deleted. All totals updated.");
            }
            const outcome = deleteCashRecord(record.id);
            if (outcome === "missing") return "This record no longer exists. Nothing was deleted.";
            if (outcome === "history") return "This payout has settlement history. Nothing was deleted.";
            onDeleted(outcome === "saved" ? "Financial record deleted. All totals updated." : "Record deleted for this session only; browser storage unavailable.");
          }}
        />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
