"use client";

import { useCallback } from "react";
import { formatUsd } from "@/lib/format";
import type { DailyPoint } from "@/lib/finance/trading";
import { DEFAULT_FRAME, drawAxes, usdDomain, type AxisOptions } from "./axes";
import { ChartCanvas, type ChartContext } from "./chart-canvas";

export interface LineSeries {
  values: readonly number[];
  color: "accent" | "positive";
}

interface LineChartProps extends AxisOptions {
  label: string;
  series: readonly LineSeries[];
  tooltip: (index: number) => string;
  /** Fill under the first series. */
  area?: boolean;
  lineWidth?: number;
  dotRadius?: number;
}

export function LineChart({ label, series, tooltip, area, lineWidth = 2.5, dotRadius = 3.5, ...axis }: LineChartProps) {
  const { labels, frame = DEFAULT_FRAME } = axis;

  const draw = (chart: ChartContext) => {
    const { ctx, width, height, colors } = chart;
    if (!series[0]?.values.length) {
      ctx.fillStyle = colors.muted;
      ctx.font = "13px Arial";
      ctx.textAlign = "center";
      ctx.fillText("Insufficient sample data", width / 2, height / 2);
      return;
    }
    const { x, y, plotHeight } = drawAxes(chart, axis);
    const trace = (values: readonly number[]) => values.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));

    if (area) {
      const { values, color } = series[0];
      const fill = ctx.createLinearGradient(0, frame.top, 0, frame.top + plotHeight);
      fill.addColorStop(0, `${colors[color]}45`);
      fill.addColorStop(1, `${colors[color]}04`);
      ctx.beginPath();
      trace(values);
      ctx.lineTo(x(values.length - 1), y(0));
      ctx.lineTo(x(0), y(0));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    for (const { values, color } of series) {
      ctx.beginPath();
      trace(values);
      ctx.strokeStyle = colors[color];
      ctx.lineWidth = lineWidth;
      ctx.stroke();
      ctx.fillStyle = colors[color];
      ctx.beginPath();
      ctx.arc(x(values.length - 1), y(values[values.length - 1]), dotRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const tooltipAt = (px: number, width: number) => {
    const position = ((px - frame.left) / (width - frame.left - frame.right)) * (labels.length - 1);
    return tooltip(Math.max(0, Math.min(labels.length - 1, Math.round(position))));
  };

  return <ChartCanvas label={label} draw={useStableDraw(draw, JSON.stringify([series, axis.domain, labels]))} tooltipAt={series[0]?.values.length ? tooltipAt : undefined} />;
}

/** Keeps the draw callback identity tied to the plotted data so hovering never triggers a repaint. */
export function useStableDraw(draw: (chart: ChartContext) => void, dataKey: string) {
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/use-memo
  return useCallback(draw, [dataKey]);
}

interface CumulativeChartProps {
  label: string;
  points: readonly DailyPoint[];
  step: number;
  area?: boolean;
  color?: LineSeries["color"];
  dotRadius?: number;
  tooltipPrefix?: string;
}

/** Cumulative USD line that starts from zero. */
export function CumulativeChart({ label, points, step, color = "accent", tooltipPrefix = "", ...rest }: CumulativeChartProps) {
  const labels = ["Start", ...points.map((p) => p.date.slice(5))];
  const values = [0, ...points.map((p) => p.value)];
  return (
    <LineChart
      label={label}
      labels={labels}
      series={[{ values, color }]}
      domain={usdDomain(values, step)}
      tooltip={(i) => `${labels[i]} · ${tooltipPrefix}${formatUsd(values[i], true)}`}
      {...rest}
    />
  );
}
