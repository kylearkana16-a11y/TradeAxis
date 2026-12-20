"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import { periodPerformance, type PeriodRow } from "@/lib/analytics/period-performance";
import type { AnalyticsQuery } from "@/lib/analytics/query";
import { DEMO_TODAY } from "@/lib/dates";
import { isPartialR } from "@/lib/finance/r-multiple";
import { formatGain, formatNumber, formatPercent, formatR, formatUsd, toneOf } from "@/lib/format";
import { useWorkspace } from "@/state/workspace-store";
import { DataTable, type Column } from "./data-table";
import { Missing, PanelHead } from "./primitives";

const columns: Column<PeriodRow>[] = [
  {
    header: "Period",
    cell: ({ range: { label, from, to } }) => (
      <>
        <strong>{label}</strong>
        {from && <span className="subcell">{from === to ? from : `${from} – ${to}`}</span>}
      </>
    ),
  },
  {
    header: "Net profit",
    numeric: true,
    tone: ({ current }) => toneOf(current.stats.net),
    cell: ({ current }) => (current.stats.count ? formatUsd(current.stats.net, true) : "—"),
  },
  {
    header: "Previous period",
    cell: ({ range, previous, change }) =>
      previous && range.previous ? (
        <>
          {previous.stats.count ? formatUsd(previous.stats.net, true) : "No trades"}
          {change !== null && <span className="subcell">{`Change ${formatUsd(change, true)}`}</span>}
          <span className="subcell">{range.previous.label}</span>
        </>
      ) : (
        "—"
      ),
  },
  {
    header: "Gain",
    numeric: true,
    tone: ({ current }) => toneOf(current.returns?.gain),
    cell: ({ current }) =>
      current.returns && current.stats.count ? formatGain(current.returns.gain) : <Missing reason={UNAVAILABLE[current.unavailable ?? "noTrades"]} />,
  },
  { header: "Win rate", numeric: true, cell: ({ current }) => formatPercent(current.stats.winRate) },
  { header: "Trades", numeric: true, cell: ({ current }) => current.stats.count },
  {
    header: "Realized R",
    numeric: true,
    tone: ({ current }) => toneOf(current.stats.r.total),
    cell: ({ current: { stats: { r } } }) => (
      <>
        {formatR(r.total)}
        {r.total !== null && isPartialR(r) && <span className="subcell">{`${r.covered} of ${r.count}`}</span>}
      </>
    ),
  },
  {
    header: "Drawdown",
    numeric: true,
    // A percentage needs an account base. Without one, the largest fall of realized P&L is shown in dollars.
    cell: ({ current: { returns, pnlDrawdown } }) =>
      returns?.drawdown ? formatPercent(returns.drawdown.max, 2) : pnlDrawdown === null ? <Missing reason={UNAVAILABLE.noTrades} /> : formatUsd(pnlDrawdown),
  },
  {
    header: "Lots",
    numeric: true,
    cell: ({ current: { stats } }) => (stats.lots === null ? <Missing reason={UNAVAILABLE.lots} /> : formatNumber(stats.lots)),
  },
  {
    header: "Pips",
    numeric: true,
    cell: ({ current: { stats } }) => (stats.pips === null ? <Missing reason={UNAVAILABLE.pips} /> : formatNumber(stats.pips)),
  },
];

/** Every reporting period side by side. It always covers all of them, whatever date range the page shows. */
export function PeriodPerformance({ query }: { query: Omit<AnalyticsQuery, "from" | "to"> }) {
  const workspace = useWorkspace();
  const [custom, setCustom] = useState({ from: "", to: "" });
  const reversed = custom.from !== "" && custom.to !== "" && custom.from > custom.to;
  return (
    <Card className="panel page-panel" data-testid="period-performance">
      <PanelHead title="Performance by period" description={`Up to ${DEMO_TODAY}, each beside an earlier period of the same length`}>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Custom</span>
          <Input
            type="date"
            aria-label="Custom period start"
            className="h-8 w-[136px] text-xs"
            value={custom.from}
            onChange={(e) => setCustom({ ...custom, from: e.target.value })}
          />
          <span>to</span>
          <Input
            type="date"
            aria-label="Custom period end"
            aria-invalid={reversed}
            className="h-8 w-[136px] text-xs"
            value={custom.to}
            onChange={(e) => setCustom({ ...custom, to: e.target.value })}
          />
        </div>
      </PanelHead>
      {reversed && (
        <p role="alert" className="mx-5 mt-0 mb-2 text-xs text-negative">
          The custom period must end on or after its start.
        </p>
      )}
      <DataTable rows={periodPerformance(workspace, query, custom)} columns={columns} rowKey={(r) => r.range.id} empty="No periods." />
    </Card>
  );
}
