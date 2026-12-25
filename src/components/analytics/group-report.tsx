"use client";

import { SideBadge } from "@/components/common/side-badge";
import { useState, type ReactNode } from "react";
import { CategoryBarChart } from "@/components/charts/category-bar-chart";
import { DataTable, type Column } from "@/components/common/data-table";
import { PanelHead } from "@/components/common/primitives";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import type { GroupStats } from "@/lib/finance/analytics";
import { isPartialR } from "@/lib/finance/r-multiple";
import { formatDuration, formatPercent, formatR, formatRatio, formatUsd, formatUsdAxis, toneOf } from "@/lib/format";

const usd = (value: number | null) => (value === null ? "N/A" : formatUsd(value, true));

const statColumns: Column<GroupStats>[] = [
  { header: "Trades", numeric: true, cell: ({ stats }) => stats.count },
  { header: "Win rate", numeric: true, cell: ({ stats }) => formatPercent(stats.winRate) },
  { header: "Net P&L", numeric: true, tone: ({ stats }) => toneOf(stats.net), cell: ({ stats }) => (stats.count ? formatUsd(stats.net, true) : "—") },
  {
    header: "Realized R",
    numeric: true,
    cell: ({ stats: { r } }) => (
      <>
        {formatR(r.total)}
        {r.total !== null && isPartialR(r) && <span className="subcell">{`${r.covered} of ${r.count}`}</span>}
      </>
    ),
  },
  { header: "Average win", numeric: true, cell: ({ stats }) => usd(stats.averageWin) },
  { header: "Average loss", numeric: true, cell: ({ stats }) => usd(stats.averageLoss) },
  { header: "Profit factor", numeric: true, cell: ({ stats }) => formatRatio(stats.profitFactor) },
  { header: "Expectancy", numeric: true, cell: ({ stats }) => usd(stats.expectancy) },
  { header: "Avg duration", numeric: true, cell: ({ stats }) => (stats.duration.average === null ? "N/A" : formatDuration(stats.duration.average)) },
];

/** Full statistics of each group, one row per group. */
export function GroupTable({ group, rows }: { group: string; rows: readonly GroupStats[] }) {
  const columns = [{ header: group, cell: (r: GroupStats) => (group === "Side" ? <SideBadge side={r.name} /> : <strong className="whitespace-nowrap">{r.name}</strong>) }, ...statColumns];
  return <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} empty="No matching trades." />;
}

const MEASURES = {
  net: { label: "Net P&L", pick: (g: GroupStats) => g.stats.net, format: (v: number) => formatUsd(v, true), tick: formatUsdAxis, minRange: 100 },
  winRate: { label: "Win rate", pick: (g: GroupStats) => g.stats.winRate, format: (v: number) => formatPercent(v), tick: (v: number) => formatPercent(v, 0), minRange: 100 },
  r: { label: "Realized R", pick: (g: GroupStats) => g.stats.r.total, format: formatR, tick: formatR, minRange: 1 },
  count: { label: "Closed trades", pick: (g: GroupStats) => g.stats.count, format: String, tick: String, minRange: 10 },
};
type Measure = keyof typeof MEASURES;
const MEASURE_OPTIONS = Object.entries(MEASURES).map(([value, { label }]) => ({ value, label }));

interface GroupReportProps {
  title: string;
  description: string;
  /** Heading of the first table column. */
  group: string;
  rows: readonly GroupStats[];
  children?: ReactNode;
}

/** One chart and one table over the same groups. Groups without trades stay out of the table and have no bar. */
export function GroupReport({ title, description, group, rows, children }: GroupReportProps) {
  const [measure, setMeasure] = useState<Measure>("net");
  const { label, pick, format, tick, minRange } = MEASURES[measure];
  return (
    <Card className="panel page-panel">
      <PanelHead title={title} description={description}>
        <NativeSelect aria-label={`${title} measure`} className="h-8 text-xs" value={measure} options={MEASURE_OPTIONS} onValueChange={(v) => setMeasure(v as Measure)} />
      </PanelHead>
      <div className="px-1.5 pb-3">
        <CategoryBarChart
          label={`${title} chart`}
          measure={label}
          items={rows.map((g) => ({ id: g.id, name: g.name, value: g.stats.count ? pick(g) : null }))}
          format={format}
          formatTick={tick}
          minRange={minRange}
          empty={measure === "r" && rows.some((g) => g.stats.count) ? "Realized R needs an initial risk on the trades." : undefined}
        />
      </div>
      {children}
      <GroupTable group={group} rows={rows.filter((g) => g.stats.count)} />
    </Card>
  );
}
