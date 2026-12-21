"use client";

import { useRef, type MouseEvent } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Rectangle, ReferenceLine, XAxis, YAxis, type BarShapeProps } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import { AXIS, usdTicks } from "./axes";

export interface CategoryValue {
  id: string;
  name: string;
  /** Null draws no bar and no label: a missing value is never shown as zero. */
  value: number | null;
  /** Not reached yet: read as upcoming instead of missing. */
  future?: boolean;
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
  /** Names every category, in smaller type on phones. By default the axis skips names that do not fit. */
  allNames?: boolean;
  empty?: string;
  /** Called with the category of a clicked column, with or without a bar, and whether a finger or pen tapped it. */
  onSelect?: (id: string, touch: boolean) => void;
  /** Called with the category under the pointer, when it changes, and with null when the pointer leaves. */
  onPoint?: (id: string | null) => void;
  selected?: string;
  /** For a chart that starts below the fold: see `ChartContainer`. */
  defer?: boolean;
  className?: string;
}

const HEIGHT = "h-[210px] min-[851px]:h-[240px]";

/**
 * Only the drawing surface takes the pointer in a clickable chart. Recharts replaces the bars when it redraws, and a browser drops the
 * click when the pressed element is gone before the button is released.
 */
const CLICKABLE = "[&_.recharts-surface]:cursor-pointer [&_.recharts-surface_*]:pointer-events-none";

const RADIUS = 4;

/** Rounds the end away from the zero line, above or below it. */
function RoundedBar({ x, y, width, height, fill, fillOpacity }: BarShapeProps) {
  const [top, size] = [Math.min(Number(y), Number(y) + Number(height)), Math.abs(Number(height))];
  const below = Number(height) < 0;
  return (
    <Rectangle x={Number(x)} y={top} width={Number(width)} height={size} fill={fill} fillOpacity={fillOpacity} radius={below ? [0, 0, RADIUS, RADIUS] : [RADIUS, RADIUS, 0, 0]} />
  );
}

/**
 * Whether a finger or pen made this click. The click itself says so: `(hover: none)` describes the device, so on a computer whose main
 * pointer is a touch screen a mouse click counted as a tap. It is only the fallback for browsers whose clicks carry no pointer type.
 */
const isTap = (e: globalThis.MouseEvent) => {
  const type = "pointerType" in e ? e.pointerType : "";
  return type ? type !== "mouse" : window.matchMedia("(hover: none)").matches;
};

/**
 * One monochrome bar per category on a zero baseline. Values below zero run down in a lighter shade. A bar fills three quarters of its
 * column, so its width follows the container, up to 64px.
 */
export function CategoryBarChart({ label, measure, items, format, formatTick, minRange, labels, allNames, empty = "No matching trades.", onSelect, onPoint, selected, defer, className }: CategoryBarChartProps) {
  const pointed = useRef<string | null>(null);
  const values = items.map((i) => i.value).filter((v) => v !== null);
  if (!values.length) return <div className={cn("grid place-items-center text-center text-xs text-muted-foreground", HEIGHT, className)}>{empty}</div>;
  const ticks = usdTicks(values, minRange);
  // Found by position. Recharts knows the column only after a hover has been drawn, so it misses a tap.
  const itemAt = (e: MouseEvent<HTMLElement>) => {
    const plot = e.currentTarget.querySelector(".recharts-cartesian-grid")?.getBoundingClientRect();
    return plot && items[Math.floor(((e.clientX - plot.left) / plot.width) * items.length)];
  };
  const select = (e: MouseEvent<HTMLElement>) => {
    const item = itemAt(e);
    if (item) onSelect?.(item.id, isTap(e.nativeEvent));
  };
  const point = (id: string | null) => {
    if (id === pointed.current) return;
    pointed.current = id;
    onPoint?.(id);
  };
  const config: ChartConfig = { value: { label: measure, color: "var(--chart-1)" } };
  return (
    <ChartContainer defer={defer} config={config} role="group" aria-label={label} onClick={onSelect && select} onPointerMove={onPoint && ((e) => point(itemAt(e)?.id ?? null))} onPointerLeave={onPoint && (() => point(null))} className={cn(HEIGHT, allNames && "max-[600px]:[&_.recharts-xAxis-tick-labels]:text-[9.5px] max-[350px]:[&_.recharts-xAxis-tick-labels]:text-[8.5px]", onSelect && CLICKABLE, className)}>
      <BarChart
        data={[...items]}
        margin={{ top: labels ? 18 : 8, right: 12, bottom: labels && ticks[0] < 0 ? 14 : 0, left: 0 }}
        barCategoryGap="13%"
      >
        <CartesianGrid vertical={false} strokeOpacity={0.7} />
        <XAxis dataKey="name" tickMargin={8} minTickGap={4} {...AXIS} {...(allNames && { interval: 0 as const })} />
        <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickFormatter={formatTick} width={56} {...AXIS} />
        <ReferenceLine y={0} stroke="var(--muted)" strokeOpacity={0.45} />
        <ChartTooltip
          cursor={{ fill: "var(--subtle)", fillOpacity: 0.6, stroke: "none" }}
          isAnimationActive={false}
          filterNull={false}
          content={({ active, label: name, payload }) => (
            <ChartTooltipContent
              config={config}
              formatLabel={(text) => text}
              formatValue={format}
              missing={items.find((i) => i.name === name)?.future ? "Upcoming" : "No value"}
              active={active}
              label={name}
              payload={payload}
            />
          )}
        />
        <Bar
          dataKey="value"
          maxBarSize={64}
          shape={RoundedBar}
          isAnimationActive={false}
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
