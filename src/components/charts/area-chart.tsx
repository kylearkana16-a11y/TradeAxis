"use client";

import { useId } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceDot, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { shortDate, shortDateWithWeekday } from "@/lib/dates";
import type { DailyPoint } from "@/lib/finance/trading";
import { formatUsd, formatUsdAxis } from "@/lib/format";
import { usdTicks } from "./axes";

const START = "Start";
const TICK = { fill: "var(--muted)" };

interface UsdAreaChartProps {
  /** Accessible name of the chart. */
  label: string;
  /** Series name shown in the tooltip. */
  series: string;
  points: readonly DailyPoint[];
}

/** Cumulative USD area that starts from zero. Every plotted value is a supplied point. */
export function UsdAreaChart({ label, series, points }: UsdAreaChartProps) {
  const gradient = useId();
  if (!points.length) {
    return <div className="grid h-[205px] place-items-center text-xs text-muted-foreground min-[851px]:h-[228px]">No activity in this period</div>;
  }
  const config: ChartConfig = { value: { label: series, color: "var(--accent)" } };
  const data = [{ date: START, value: 0 }, ...points];
  const last = data[data.length - 1];
  const ticks = usdTicks(data.map((p) => p.value));

  return (
    <ChartContainer config={config} role="group" aria-label={label} className="h-[205px] min-[851px]:h-[228px]">
      <AreaChart data={data} margin={{ top: 8, right: 22, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-value)" stopOpacity={0.42} />
            <stop offset="55%" stopColor="var(--color-value)" stopOpacity={0.15} />
            <stop offset="100%" stopColor="var(--color-value)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={(date: string) => (date === START ? START : shortDate(date))}
          tick={TICK}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={26}
          interval="preserveStartEnd"
        />
        <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickFormatter={formatUsdAxis} tick={TICK} tickLine={false} axisLine={false} width={52} />
        <ChartTooltip
          cursor={{ stroke: "var(--muted)", strokeWidth: 1, strokeOpacity: 0.55 }}
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              config={config}
              formatLabel={(date) => (date === START ? START : shortDateWithWeekday(date))}
              formatValue={(value) => formatUsd(value, true)}
            />
          }
        />
        <Area
          dataKey="value"
          type="monotone"
          baseValue={0}
          stroke="var(--color-value)"
          strokeWidth={1.5}
          fill={`url(#${gradient})`}
          fillOpacity={1}
          activeDot={{ r: 3.5, fill: "var(--color-value)", stroke: "var(--surface)", strokeWidth: 2 }}
          isAnimationActive={false}
        />
        <ReferenceDot x={last.date} y={last.value} r={2.75} fill="var(--color-value)" stroke="none" />
      </AreaChart>
    </ChartContainer>
  );
}
