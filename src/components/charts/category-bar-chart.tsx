"use client";

import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import { AXIS, usdTicks } from "./axes";

export interface CategoryValue {
  id: string;
  name: string;
  /** Null draws no bar and no label: a missing value is never shown as zero. */
  value: number | null;
}

interface CategoryBarChartProps {
  /** Accessible name of the chart. */
  label: string;
  /** Name of the measured figure, shown in the tooltip. */
  measure: string;
  items: readonly CategoryValue[];
  format: (value: number) => string;
  formatTick: (value: number) => string;
  /** Smallest axis range, so that flat data stays readable. */
  minRange?: number;
  /** Prints each value at its bar. */
  labels?: boolean;
  /** The caller prints the names below the bars on wide screens, so the axis only names them on small ones. */
  namesBelow?: boolean;
  empty?: string;
  onSelect?: (id: string) => void;
  selected?: string;
  className?: string;
}

const HEIGHT = "h-[210px] min-[851px]:h-[240px]";

/** One monochrome bar per category on a zero baseline. Values below zero run down in a lighter shade. */
export function CategoryBarChart({ label, measure, items, format, formatTick, minRange, labels, namesBelow, empty = "No matching trades.", onSelect, selected, className }: CategoryBarChartProps) {
  const values = items.map((i) => i.value).filter((v) => v !== null);
  if (!values.length) return <div className={cn("grid place-items-center text-center text-xs text-muted-foreground", HEIGHT, className)}>{empty}</div>;
  const ticks = usdTicks(values, minRange);
  const config: ChartConfig = { value: { label: measure, color: "var(--chart-1)" } };
  return (
    <ChartContainer config={config} role="group" aria-label={label} className={cn(HEIGHT, namesBelow && "min-[851px]:[&_.recharts-xAxis-tick-labels]:hidden", className)}>
      <BarChart data={[...items]} margin={{ top: labels ? 18 : 8, right: 12, bottom: labels && ticks[0] < 0 ? 14 : 0, left: 0 }} barCategoryGap="24%">
        <CartesianGrid vertical={false} strokeOpacity={0.7} />
        <XAxis dataKey="name" tickMargin={8} minTickGap={4} {...AXIS} {...(namesBelow && { interval: "equidistantPreserveStart" as const })} />
        <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickFormatter={formatTick} width={56} {...AXIS} />
        <ReferenceLine y={0} stroke="var(--muted)" strokeOpacity={0.45} />
        <ChartTooltip
          cursor={{ fill: "var(--subtle)", fillOpacity: 0.6, stroke: "none" }}
          isAnimationActive={false}
          content={<ChartTooltipContent config={config} formatLabel={(name) => name} formatValue={format} />}
        />
        <Bar
          dataKey="value"
          maxBarSize={40}
          radius={[3, 3, 0, 0]}
          isAnimationActive={false}
          className={onSelect && "cursor-pointer"}
          onClick={onSelect && ((bar) => onSelect((bar.payload as CategoryValue).id))}
        >
          {items.map((i) => (
            <Cell key={i.id} fill={(i.value ?? 0) < 0 ? "var(--chart-3)" : "var(--chart-1)"} fillOpacity={selected && selected !== i.id ? 0.45 : 1} />
          ))}
          {labels && (
            <LabelList dataKey="value" position="top" className="max-[850px]:hidden" fontSize={11} fill="var(--muted)" formatter={(v) => (typeof v === "number" ? format(v) : "")} />
          )}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
