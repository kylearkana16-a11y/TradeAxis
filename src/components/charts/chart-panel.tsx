import type { ReactNode } from "react";
import { PanelHead } from "@/components/common/primitives";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface ChartPanelProps {
  title: string;
  description?: string;
  aside?: ReactNode;
  value: string;
  valueTone?: string;
  note?: string;
  legend?: ReactNode;
  /** Switches shown between the heading and the headline value. */
  controls?: ReactNode;
  children: ReactNode;
}

/** Card with a heading, one headline value and a chart. */
export function ChartPanel({ title, description, aside, value, valueTone, note, legend, controls, children }: ChartPanelProps) {
  return (
    <Card className="panel">
      <PanelHead title={title} description={description}>
        {aside}
      </PanelHead>
      {controls && <div className="px-4 pb-3 min-[851px]:px-5">{controls}</div>}
      <div className="chart-summary flex-wrap gap-x-3 gap-y-0.5 px-4 pb-3 min-[851px]:px-5">
        <strong className={cn("text-2xl leading-tight font-semibold tabular-nums", valueTone)}>{value}</strong>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </div>
      <div className={cn("px-1.5", legend ? "pb-2" : "pb-3")}>{children}</div>
      {legend && <div className="legend gap-x-4 gap-y-1 px-4 pb-4 text-xs min-[851px]:px-5">{legend}</div>}
    </Card>
  );
}

const SWATCHES = {
  ink: "size-2 bg-accent",
  dashed: "h-0 w-3.5 rounded-none border-t-2 border-dashed border-muted-foreground bg-transparent",
  payouts: "size-2 bg-[var(--chart-1)]",
  expenses: "size-2 bg-[var(--chart-2)]",
  refunds: "size-2 bg-[var(--chart-3)]",
  green: "size-2 bg-positive",
  red: "size-2 bg-negative",
};

export function LegendItem({ swatch = "ink", children }: { swatch?: keyof typeof SWATCHES; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <i aria-hidden="true" className={cn("shrink-0 rounded-[2px]", SWATCHES[swatch])} />
      {children}
    </span>
  );
}
