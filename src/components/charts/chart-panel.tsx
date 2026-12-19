import type { ReactNode } from "react";
import { PanelHead } from "@/components/common/primitives";
import { cn } from "@/lib/utils";

interface ChartPanelProps {
  title: string;
  description?: string;
  aside?: ReactNode;
  value: string;
  valueTone?: string;
  note?: string;
  legend?: ReactNode;
  children: ReactNode;
}

export function ChartPanel({ title, description, aside, value, valueTone, note, legend, children }: ChartPanelProps) {
  return (
    <div className="panel">
      <PanelHead title={title} description={description}>
        {aside}
      </PanelHead>
      <div className="chart-summary">
        <strong className={valueTone}>{value}</strong>
        {note && <span className="muted text-[11px]">{note}</span>}
      </div>
      <div className="chart-body chart-wrap">{children}</div>
      {legend && <div className="legend">{legend}</div>}
    </div>
  );
}

export function LegendItem({ color, children }: { color?: "green" | "red" | "amber"; children: ReactNode }) {
  return (
    <span>
      <i className={cn("dot", color)} />
      {children}
    </span>
  );
}
