"use client";

import { Button } from "@/components/ui/button";
import type { CashRecord } from "@/lib/domain/types";
import { signedAmount } from "@/lib/finance/cash";
import { byDateDesc } from "@/lib/finance/trading";
import { formatUsd, toneOf } from "@/lib/format";
import { useWorkspace } from "@/state/workspace-store";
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

interface LedgerTableProps {
  records: readonly CashRecord[];
  showAccount?: boolean;
  /** Adds a "Mark received" action to pending payouts. */
  onSettle?: (record: CashRecord) => void;
}

export function LedgerTable({ records, showAccount = true, onSettle }: LedgerTableProps) {
  const { accounts } = useWorkspace();
  const account: Column<CashRecord> = { header: "Account", cell: (r) => accounts.find((a) => a.id === r.account)?.label ?? "Unknown" };
  const columns: Column<CashRecord>[] = [
    { header: "Date", cell: (r) => r.date },
    { header: "Activity", cell: (r) => <strong>{r.kind}</strong> },
    ...(showAccount ? [account] : []),
    { header: "Status", cell: (r) => <Badge label={r.status} tone={r.group === "pending" ? "pending" : "neutral"} /> },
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
    { header: "Amount (USD)", numeric: true, tone: (r) => toneOf(signedAmount(r)), cell: (r) => formatUsd(signedAmount(r), true) },
    ...(onSettle ? [action(onSettle)] : []),
  ];
  return <DataTable columns={columns} rows={byDateDesc(records)} rowKey={(r) => r.id} empty="No matching financial entries." />;
}
