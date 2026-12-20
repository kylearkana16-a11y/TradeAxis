"use client";

import { Card, CardContent } from "@/components/ui/card";
import { useState } from "react";
import { TrendChart } from "@/components/charts/area-chart";
import { evenTicks, usdTicks } from "@/components/charts/axes";
import { ChartPanel, LegendItem } from "@/components/charts/chart-panel";
import { Badge, PanelHead, StatLine, Tabs } from "@/components/common/primitives";
import { CHART_MODES, performanceDomain, performanceSeries, type AccountData, type ChartMode } from "@/lib/finance/account";
import { formatPercent, formatRatio, formatUsd, formatUsdAxis, toneOf } from "@/lib/format";

function PerformanceChart({ data }: { data: AccountData }) {
  const [mode, setMode] = useState<ChartMode>("pnl");
  const { dates, values, equity, percent, legend, caption } = performanceSeries(data, mode);
  const format = (v: number, signed = false) => (percent ? formatPercent(v, 2) : formatUsd(v, signed));
  return (
    <ChartPanel
      title="Account performance"
      description="Selected period · USD or percentage as labeled"
      aside={<Badge label="Sample" tone="neutral" />}
      controls={<Tabs label="Performance chart" items={CHART_MODES} value={mode} onChange={setMode} />}
      value={values.length ? format(values[values.length - 1], mode === "pnl") : "N/A"}
      note={caption}
      legend={
        <>
          <LegendItem>{legend}</LegendItem>
          {equity && <LegendItem swatch="dashed">Equity</LegendItem>}
        </>
      }
    >
      <TrendChart
        label="Account performance chart"
        dates={dates}
        series={[{ name: legend, values }, ...(equity ? [{ name: "Equity", values: equity, secondary: true }] : [])]}
        ticks={equity ? evenTicks(performanceDomain([...values, ...equity], percent, false)) : usdTicks(values, percent ? 0.1 : 100)}
        formatTick={percent ? (v) => formatPercent(v) : formatUsdAxis}
        formatValue={(v) => format(v)}
        area={!equity}
        empty="Insufficient sample data"
        className="min-[851px]:h-[260px]"
      />
    </ChartPanel>
  );
}

export function AccountPerformance({ data }: { data: AccountData }) {
  const { account, stats, stageReturn } = data;
  return (
    <>
      <div className="detail-grid">
        <PerformanceChart data={data} />
        <Card className="panel">
          <PanelHead title="Account statistics" description="Snapshot and selected-period metrics" />
          <CardContent>
            <StatLine
              label="Stage return (realized)"
              value={stageReturn === null ? "N/A" : (stageReturn > 0 ? "+" : "") + formatPercent(stageReturn, 2)}
              tone={toneOf(stageReturn)}
            />
            <StatLine label="TWR gain" value="N/A" />
            <StatLine label="Snapshot drawdown" value={formatPercent(data.drawdown, 2)} />
            <StatLine label="Nominal allocation" value={formatUsd(account.size)} />
            <StatLine label="Win rate" value={formatPercent(stats.winRate)} />
            <StatLine label="Profit factor" value={formatRatio(stats.profitFactor)} />
            <StatLine label="Data source" value="Synthetic / manual" />
            <StatLine label="Last observed" value={account.observedAt?.slice(0, 10) ?? "Unknown"} />
          </CardContent>
        </Card>
      </div>
      <Card className="panel page-panel">
        <PanelHead title="Advanced statistics" description="Calculated from filtered sample closed trades" />
        <div className="stats-grid">
          <StatLine label="Closed trades" value={stats.count} />
          <StatLine label="Wins / losses / BE" value={`${stats.wins} / ${stats.losses} / ${stats.breakEven}`} />
          <StatLine label="Average win" value={formatUsd(stats.averageWin, true)} tone={toneOf(stats.averageWin)} />
          <StatLine label="Average loss" value={formatUsd(stats.averageLoss, true)} tone={toneOf(stats.averageLoss)} />
          <StatLine label="Best trade" value={data.best === null ? "N/A" : formatUsd(data.best, true)} />
          <StatLine label="Worst trade" value={data.worst === null ? "N/A" : formatUsd(data.worst, true)} />
          <StatLine label="Expectancy per trade" value={data.expectancy === null ? "N/A" : formatUsd(data.expectancy, true)} />
          <StatLine label="Execution costs" value={formatUsd(stats.fees)} />
          <StatLine label="Total lots / pips" value="N/A" />
          <StatLine label="Average holding time" value="N/A" />
        </div>
      </Card>
    </>
  );
}
