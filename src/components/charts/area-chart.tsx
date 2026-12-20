"use client";

import { useId } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceDot, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { shortDate, shortDateWithWeekday } from "@/lib/dates";
import { cumulativeFromZero, START, type DailyPoint } from "@/lib/finance/trading";
import { formatUsd, formatUsdAxis } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AXIS, usdTicks } from "./axes";

const HEIGHT = "h-[210px] min-[851px]:h-[240px]";

export interface TrendSeries {
  /** Series name shown in the tooltip. */
  name: string;
  values: readonly number[];
  /** Draws a muted dashed line, so a second series is not told apart by shade alone. */
  secondary?: boolean;
}

interface TrendChartProps {
  /** Accessible name of the chart. */
  label: string;
  /** ISO dates, optionally led by `START`. */
  dates: readonly string[];
  series: readonly TrendSeries[];
  ticks: readonly number[];
  formatTick: (value: number) => string;
  formatValue: (value: number) => string;
  /** Axis and tooltip text of a point. By default the points are dates. */
  formatLabel?: (point: string) => string;
  /** Gradient fill under the first series. Only for values measured from zero. */
  area?: boolean;
  empty?: string;
  className?: string;
}

/** Monochrome line or area over time. Every plotted value is a supplied point. */
export function TrendChart({ label, dates, series, ticks, formatTick, formatValue, formatLabel, area, empty = "No activity in this period", className }: TrendChartProps) {
  const gradient = useId();
  if (!series[0]?.values.length) {
    return <div className={cn("grid place-items-center text-xs text-muted-foreground", HEIGHT, className)}>{empty}</div>;
  }
  const config: ChartConfig = Object.fromEntries(
    series.map((s, i) => [`s${i}`, { label: s.name, color: s.secondary ? "var(--muted)" : "var(--accent)" }]),
  );
  const data = dates.map((date, i) => ({ date, ...Object.fromEntries(series.map((s, k) => [`s${k}`, s.values[i]])) }));
  const last = dates.length - 1;

  return (
    <ChartContainer config={config} role="group" aria-label={label} className={cn(HEIGHT, className)}>
      <AreaChart data={data} margin={{ top: 8, right: 22, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-s0)" stopOpacity={0.24} />
            <stop offset="100%" stopColor="var(--color-s0)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeOpacity={0.7} />
        <XAxis
          dataKey="date"
          tickFormatter={formatLabel ?? ((date: string) => (date === START ? START : shortDate(date)))}
          tickMargin={8}
          minTickGap={28}
          interval="preserveStartEnd"
          {...AXIS}
        />
        <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickFormatter={formatTick} width={56} {...AXIS} />
        {ticks[0] < 0 && <ReferenceLine y={0} stroke="var(--muted)" strokeOpacity={0.45} />}
        <ChartTooltip
          cursor={{ stroke: "var(--muted)", strokeWidth: 1, strokeDasharray: "3 3" }}
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              config={config}
              formatLabel={formatLabel ?? ((date) => (date === START ? START : shortDateWithWeekday(date)))}
              formatValue={formatValue}
            />
          }
        />
        {series.map((s, i) => (
          <Area
            key={s.name}
            dataKey={`s${i}`}
            type="monotone"
            baseValue={area ? 0 : undefined}
            stroke={`var(--color-s${i})`}
            strokeWidth={1.5}
            strokeDasharray={s.secondary ? "4 3" : undefined}
            fill={area && !i ? `url(#${gradient})` : "none"}
            fillOpacity={1}
            activeDot={{ r: 3.5, fill: `var(--color-s${i})`, stroke: "var(--card-top)", strokeWidth: 2 }}
            isAnimationActive={false}
          />
        ))}
        <ReferenceDot x={dates[last]} y={series[0].values[last]} r={2.75} fill="var(--color-s0)" stroke="none" />
      </AreaChart>
    </ChartContainer>
  );
}

interface UsdAreaChartProps {
  label: string;
  /** Series name shown in the tooltip. */
  series: string;
  points: readonly DailyPoint[];
}

/** Cumulative USD area that starts from zero. */
export function UsdAreaChart({ label, series, points }: UsdAreaChartProps) {
  const { dates, values } = cumulativeFromZero(points);
  return (
    <TrendChart
      area
      label={label}
      dates={dates}
      series={[{ name: series, values }]}
      ticks={usdTicks(values)}
      formatTick={formatUsdAxis}
      formatValue={(value) => formatUsd(value, true)}
    />
  );
}
