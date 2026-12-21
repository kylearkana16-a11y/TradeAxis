"use client";

import { useState, type PointerEvent } from "react";
import { allotSegments, type Breakdown, type BreakdownItem } from "@/lib/analytics/breakdown";
import { formatPercent, formatUsd, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";

const SEGMENTS = 66;
const SWEEP = 260;
const SIZE = 220;
const CENTER = SIZE / 2;
const [INNER, OUTER] = [80, 100];
/** Monochrome steps from the chart tokens. Neighbours differ in lightness, and the legend repeats every value. */
const COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "color-mix(in oklab, var(--chart-1) 60%, var(--chart-2))",
  "color-mix(in oklab, var(--chart-2) 55%, var(--chart-3))",
];

/** Fixed precision keeps the server and browser markup identical. */
const point = (radius: number, angle: number) => {
  const radians = ((angle - 90) * Math.PI) / 180;
  return [CENTER + radius * Math.cos(radians), CENTER + radius * Math.sin(radians)].map((n) => n.toFixed(2));
};

interface RadialBreakdownProps {
  data: Breakdown;
  label: string;
}

/** Segmented instrument-style arc with the total in its center. Each segment stands for an equal part of the shared total. */
export function RadialBreakdown({ data, label }: RadialBreakdownProps) {
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const { items, unit, signed, total, totalLabel, note } = data;
  const format = (value: number, sign = signed) => (unit === "usd" ? formatUsd(value, sign) : String(value));
  const arc = items.filter((i) => i.share !== null);
  const counts = allotSegments(arc.map((i) => i.share ?? 0), SEGMENTS);
  const owners = arc.flatMap((item, i) => Array<BreakdownItem>(counts[i]).fill(item));
  const color = (item: BreakdownItem) => COLORS[arc.indexOf(item) % COLORS.length];
  const hovered = items.find((i) => i.id === hover?.id);
  const track = (id: string) => (e: PointerEvent) => {
    const box = e.currentTarget.closest("[data-radial]")!.getBoundingClientRect();
    setHover({ id, x: e.clientX - box.left, y: e.clientY - box.top });
  };
  const text = items.map((i) => `${i.label} ${format(i.value)}${i.share === null ? "" : `, ${formatPercent(i.share)}`}`).join("; ");

  return (
    <div className="@container flex min-w-0 flex-1 flex-col">
      <div data-radial className="relative mx-auto w-full max-w-[230px]" onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${SIZE} 186`} role="img" aria-label={`${label}: ${totalLabel} ${format(total)}${text ? `. ${text}` : ". No data"}`} className="block w-full">
          {Array.from({ length: SEGMENTS }, (_, i) => {
            const angle = -SWEEP / 2 + (i * SWEEP) / (SEGMENTS - 1);
            const owner = owners[i];
            const [x1, y1] = point(INNER, angle);
            const [x2, y2] = point(OUTER, angle);
            return (
              <line
                key={i}
                data-segment={owner?.id ?? "empty"}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={owner ? color(owner) : "var(--subtle)"}
                strokeWidth={4}
                strokeLinecap="round"
                opacity={hover && owner && owner.id !== hover.id ? 0.35 : 1}
                onPointerMove={owner && track(owner.id)}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-x-0 top-[40%] text-center">
          <div className={cn("leading-tight font-semibold tabular-nums", format(total).length > 14 ? "text-[14px]" : "text-[19px]", signed && toneOf(total))}>{items.length ? format(total) : "—"}</div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">{totalLabel}</div>
        </div>
        {hover && hovered && (
          <div
            role="tooltip"
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+10px)] rounded-lg border border-border bg-popover px-2.5 py-2 text-[11px] whitespace-nowrap text-popover-foreground shadow-xl"
            style={{ left: hover.x, top: hover.y }}
          >
            <div className="font-semibold">{hovered.label}</div>
            <div className="tabular-nums">{`${format(hovered.value)}${hovered.share === null ? "" : ` · ${formatPercent(hovered.share)}`}`}</div>
          </div>
        )}
      </div>
      {/* A name and its figures share a line where both fit. Otherwise the figures move to a second line; nothing is cut off. */}
      <ul data-legend className="m-0 mt-2 grid list-none grid-cols-1 gap-x-8 gap-y-1.5 p-0 text-xs @lg:grid-cols-2">
        {items.map((item) => (
          <li key={item.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="flex max-w-full min-w-0 items-baseline gap-2">
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-[2px]", item.share === null && "border border-negative")}
                style={item.share === null ? undefined : { background: color(item) }}
              />
              <span className="min-w-0 wrap-anywhere text-muted-foreground">{item.label}</span>
            </span>
            <span className="ml-auto flex max-w-full items-baseline gap-2 pl-4 tabular-nums">
              <span className={cn("min-w-0 font-semibold wrap-anywhere", signed && toneOf(item.value))}>{format(item.value)}</span>
              <span className="min-w-11 shrink-0 text-right text-muted-foreground">{item.share === null ? (item.value < 0 ? "Loss" : "—") : formatPercent(item.share)}</span>
            </span>
          </li>
        ))}
        {!items.length && <li className="text-center text-muted-foreground">Nothing to break down in this selection.</li>}
      </ul>
      <p className="mt-auto mb-0 pt-3 text-[11px] text-muted-foreground">{note}</p>
    </div>
  );
}
