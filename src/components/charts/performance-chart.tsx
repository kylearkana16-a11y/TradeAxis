"use client";

import type { ReactNode } from "react";
import { Tabs } from "@/components/common/primitives";
import { CHART_LABELS, type ChartMetric, type ChartSeries } from "@/lib/analytics/series";
import { performanceDomain } from "@/lib/finance/chart-domain";
import { formatPercent, formatUsd, formatUsdAxis, toneOf } from "@/lib/format";
import { TrendChart } from "./area-chart";
import { evenTicks, usdTicks } from "./axes";
import { ChartPanel } from "./chart-panel";

interface PerformanceChartProps {
  title: string;
  /** Accessible name of the tab group and the chart. */
  label: string;
  metrics: readonly ChartMetric[];
  series: ChartSeries;
  onMetricChange: (metric: ChartMetric) => void;
  aside?: ReactNode;
}

/** One card and one chart area for every performance metric. The tabs switch data, units, axis, tooltip and description together. */
export function PerformanceChart({ title, label, metrics, series, onMetricChange, aside }: PerformanceChartProps) {
  const { metric, unit, values, dates, value, signed, fromZero, description, unavailable } = series;
  const percent = unit === "percent";
  const format = (v: number) => (percent ? `${signed && v > 0 ? "+" : ""}${formatPercent(v, 2).replace("-", "−")}` : formatUsd(v, signed || metric === "cash"));
  return (
    <ChartPanel
      title={title}
      description={description}
      aside={aside}
      controls={<Tabs label={`${label} metric`} items={metrics.map((m) => [m, CHART_LABELS[m]] as const)} value={metric} onChange={onMetricChange} />}
      value={value === null ? (unavailable ? "N/A" : "—") : format(value)}
      valueTone={signed ? toneOf(value) : undefined}
    >
      <TrendChart
        label={`${label} chart`}
        dates={dates}
        series={[{ name: CHART_LABELS[metric], values }]}
        ticks={fromZero ? usdTicks(values, percent ? 0.1 : 100) : evenTicks(performanceDomain(values, percent, false))}
        formatTick={percent ? (v) => formatPercent(v) : formatUsdAxis}
        formatValue={format}
        area={fromZero}
        empty={unavailable}
        className="px-4 text-center min-[851px]:h-[260px]"
      />
    </ChartPanel>
  );
}
