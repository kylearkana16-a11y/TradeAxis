"use client";

import { isValidElement, useEffect, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import * as RechartsPrimitive from "recharts";
import { cn } from "@/lib/utils";
import { useFadeOn } from "./motion";

/** Series key to display name and colour. Each colour is exposed to the chart as `--color-<key>`. */
export type ChartConfig = Record<string, { label: string; color: string }>;

/** A size for the server render, replaced once the container is measured. */
const INITIAL_DIMENSION = { width: 320, height: 200 };

/**
 * False for the first paint of a deferred chart, then always true. A timer rather than `useDeferredValue`: during hydration React gives a
 * deferred value idle priority, which never expires, so a busy page can hold the chart back.
 */
function useDrawn(defer: boolean) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!defer) return;
    const timer = setTimeout(() => setReady(true));
    return () => clearTimeout(timer);
  }, [defer]);
  return ready || !defer;
}

interface ChartContainerProps extends ComponentProps<"div"> {
  config: ChartConfig;
  /** Draws the chart just after the rest of the page, in its own reserved space. For charts that start below the fold. */
  defer?: boolean;
  children: ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>["children"];
}

/** shadcn/ui ChartContainer. Colours come from the theme tokens, so no per-theme style tag is needed. */
export function ChartContainer({ config, defer = false, className, style, children, ...props }: ChartContainerProps) {
  const drawn = useDrawn(defer);
  // Other data (a filter, a period, another account) fades in where the old curve was; a render with the same data changes nothing.
  const data = isValidElement<{ data?: unknown }>(children) ? children.props.data : undefined;
  const chart = useFadeOn<HTMLDivElement>(JSON.stringify(data) ?? "", { duration: 320 });
  const colors = Object.fromEntries(Object.entries(config).map(([key, { color }]) => [`--color-${key}`, color]));
  return (
    <div
      ref={chart}
      data-slot="chart"
      className={cn(
        "w-full min-w-0 text-[11px] tabular-nums [&_.recharts-cartesian-grid_line]:stroke-border [&_.recharts-layer]:outline-hidden [&_.recharts-surface]:rounded-md [&_.recharts-surface]:outline-offset-2 [&_.recharts-surface]:outline-ring [&_.recharts-surface:focus:not(:focus-visible)]:outline-hidden",
        className,
      )}
      style={{ ...colors, ...style } as CSSProperties}
      {...props}
    >
      {drawn && <RechartsPrimitive.ResponsiveContainer initialDimension={INITIAL_DIMENSION}>{children}</RechartsPrimitive.ResponsiveContainer>}
    </div>
  );
}

export const ChartTooltip = RechartsPrimitive.Tooltip;

interface ChartTooltipContentProps {
  config: ChartConfig;
  formatLabel: (label: string) => ReactNode;
  formatValue: (value: number) => string;
  /** Read for a category without a value. */
  missing?: string;
  /** Supplied by Recharts. */
  active?: boolean;
  label?: string | number;
  payload?: readonly { dataKey?: unknown; value?: unknown }[];
}

export function ChartTooltipContent({ config, formatLabel, formatValue, missing = "N/A", active, label, payload }: ChartTooltipContentProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="grid min-w-[9rem] gap-1.5 rounded-lg border border-border bg-popover px-2.5 py-2 text-[11px] text-popover-foreground shadow-xl">
      <div className="font-semibold">{formatLabel(String(label))}</div>
      {payload.map((item) => {
        const key = String(item.dataKey);
        return (
          <div key={key} className="flex items-center gap-2">
            <span className="size-2 shrink-0 rounded-[2px]" style={{ background: config[key].color }} />
            <span className="text-muted-foreground">{config[key].label}</span>
            <span className="ml-auto pl-3 font-semibold tabular-nums">{item.value == null ? missing : formatValue(Number(item.value))}</span>
          </div>
        );
      })}
    </div>
  );
}
