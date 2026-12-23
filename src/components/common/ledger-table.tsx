"use client";

import { Eye, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CashRecord } from "@/lib/domain/types";
import { currencyOf, isGeneral, signedAmount } from "@/lib/finance/cash";
import { formatRate } from "@/lib/finance/currency";
import { nativeRecord } from "@/lib/finance/fx";
import { byDateDesc } from "@/lib/finance/trading";
import { formatMoney, formatUsd, toneOf } from "@/lib/format";
import { useWorkspace } from "@/state/workspace-store";
import { ActionButton } from "./action-button";
import { DataTable, type Column } from "./data-table";
import { Badge } from "./primitives";

const action = (onSettle: (record: CashRecord) => void): Column<CashRecord> => ({
  header: "Action",
  cell: (r) =>
    r.group === "pending" && (
      <Button size="small" aria-label={`Record payment for payout of ${formatUsd(r.amount)}`} onClick={() => onSettle(nativeRecord(r))}>
        Record payment
      </Button>
    ),
});

interface RowActions {
  onView: (record: CashRecord) => void;
  onEdit: (record: CashRecord) => void;
  onDelete: (record: CashRecord) => void;
}

const rowActions = ({ onView, onEdit, onDelete }: RowActions): Column<CashRecord> => ({
  header: "Actions",
  numeric: true,
  cell: (r) => {
    const name = `${r.kind} of ${r.date}`;
    // Receipts and their reversals are reviewed and reversed on their payout; a payout with receipts keeps its history.
    const history = Boolean(r.receiptOf || r.requested);
    return (
      <div className="inline-flex items-center gap-0.5">
        <ActionButton icon={Eye} tip="View" label={`View ${name}`} onClick={() => onView(r)} />
        {!r.derived && !r.requested && <ActionButton icon={Pencil} tip="Edit" label={`Edit ${name}`} onClick={() => onEdit(nativeRecord(r))} />}
        {!history && <ActionButton icon={Trash2} tip="Delete permanently" label={`Delete ${name}`} destructive onClick={() => onDelete(nativeRecord(r))} />}
      </div>
    );
  },
});

interface LedgerTableProps {
  records: readonly CashRecord[];
  showAccount?: boolean;
  /** Adds a "Mark received" action to pending payouts. */
  onSettle?: (record: CashRecord) => void;
  actions?: RowActions;
}

/** Original amount and rate of a converted record, or why it is not converted. Shown under the reporting-currency amount. */
export function ConversionNote({ record }: { record: CashRecord }) {
  const { fx } = record;
  if (!fx || fx.status === "same") return null;
  if (fx.status === "missing") return <span className="subcell">{`Not converted · no ${fx.from}→${fx.to} rate for ${fx.date}`}</span>;
  const original = nativeRecord(record);
  const rate = fx.inverse ? `1 ${fx.to} = ${formatRate(fx.rate!)} ${fx.from}` : `1 ${fx.from} = ${formatRate(fx.rate!)} ${fx.to}`;
  return <span className="subcell">{`${formatMoney(signedAmount(original), fx.from, true)} · ${rate} · ${fx.date}`}</span>;
}

export function LedgerTable({ records, showAccount = true, onSettle, actions }: LedgerTableProps) {
  const { accounts } = useWorkspace();
  const account: Column<CashRecord> = {
    header: "Account",
    cell: (r) => accounts.find((a) => a.id === r.account)?.label ?? (isGeneral(r) ? "General" : "Unknown"),
  };
  const columns: Column<CashRecord>[] = [
    { header: "Date", cell: (r) => r.date },
    { header: "Activity", cell: (r) => <><strong>{r.kind}</strong>{r.description && <span className="subcell">{r.description}</span>}</> },
    ...(showAccount ? [account] : []),
    {
      header: "Status",
      cell: (r) => (
        <Badge
          label={r.requested ? "Partially Received" : r.reversalOf ? "Reversed" : r.status}
          tone={r.group === "pending" || r.group === "payable" ? "pending" : "neutral"}
        />
      ),
    },
    {
      header: "Source / reference",
      cell: (r) => (
        <>
          {r.source}
          {r.reference && <span className="subcell">{r.reference}</span>}
          {r.pendingSince && !r.reversalOf && <span className="subcell">{`Pending since ${r.pendingSince}`}</span>}
          {r.requested !== undefined && <span className="subcell">{`Outstanding of ${formatUsd(r.requested)} requested`}</span>}
        </>
      ),
    },
    {
      header: "Amount",
      numeric: true,
      tone: (r) => toneOf(signedAmount(r)),
      cell: (r) => (
        <>
          {formatMoney(signedAmount(r), currencyOf(r), true)}
          <ConversionNote record={r} />
        </>
      ),
    },
    ...(onSettle ? [action(onSettle)] : []),
    ...(actions ? [rowActions(actions)] : []),
  ];
  return <DataTable columns={columns} rows={byDateDesc(records)} rowKey={(r) => r.id} empty="No matching financial entries." />;
}
