"use client";

import { Eye, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CashRecord } from "@/lib/domain/types";
import { currencyOf, isGeneral, signedAmount } from "@/lib/finance/cash";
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
      <Button size="small" aria-label={`Mark payout of ${formatUsd(r.amount)} received`} onClick={() => onSettle(r)}>
        Mark received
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
    return (
      <div className="inline-flex items-center gap-0.5">
        <ActionButton icon={Eye} tip="View" label={`View ${name}`} onClick={() => onView(r)} />
        <ActionButton icon={Pencil} tip="Edit" label={`Edit ${name}`} onClick={() => onEdit(r)} />
        <ActionButton icon={Trash2} tip="Delete permanently" label={`Delete ${name}`} destructive onClick={() => onDelete(r)} />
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
    { header: "Status", cell: (r) => <Badge label={r.status} tone={r.group === "pending" || r.group === "payable" ? "pending" : "neutral"} /> },
    {
      header: "Source / reference",
      cell: (r) => (
        <>
          {r.source}
          {r.reference && <span className="subcell">{r.reference}</span>}
          {r.pendingSince && <span className="subcell">{`Pending since ${r.pendingSince}`}</span>}
        </>
      ),
    },
    {
      header: "Amount",
      numeric: true,
      tone: (r) => toneOf(signedAmount(r)),
      cell: (r) => formatMoney(signedAmount(r), currencyOf(r), true),
    },
    ...(onSettle ? [action(onSettle)] : []),
    ...(actions ? [rowActions(actions)] : []),
  ];
  return <DataTable columns={columns} rows={byDateDesc(records)} rowKey={(r) => r.id} empty="No matching financial entries." />;
}
