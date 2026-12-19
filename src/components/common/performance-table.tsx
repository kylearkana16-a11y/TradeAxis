import type { GroupStats } from "@/lib/finance/analytics";
import { formatPercent, formatUsd, toneOf } from "@/lib/format";
import { DataTable, type Column } from "./data-table";

interface PerformanceTableProps {
  rows: readonly GroupStats[];
  /** Heading of the first column. */
  group?: string;
  strong?: boolean;
  empty?: string;
}

/** Trades, win rate and net P&L per group. */
export function PerformanceTable({ rows, group = "Group", strong, empty = "No tagged trades." }: PerformanceTableProps) {
  const columns: Column<GroupStats>[] = [
    { header: group, cell: (r) => (strong ? <strong>{r.name}</strong> : r.name) },
    { header: "Trades", cell: (r) => r.stats.count },
    { header: "Win rate", cell: (r) => formatPercent(r.stats.winRate) },
    {
      header: "Net P&L",
      numeric: true,
      tone: (r) => toneOf(r.stats.net),
      cell: (r) => (r.stats.count ? formatUsd(r.stats.net, true) : "—"),
    },
  ];
  return <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} empty={empty} />;
}
