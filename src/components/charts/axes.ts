import { formatUsdAxis } from "@/lib/format";
import type { ChartContext } from "./chart-canvas";

export interface Frame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const DEFAULT_FRAME: Frame = { left: 48, right: 10, top: 12, bottom: 22 };
export const DETAIL_FRAME: Frame = { left: 57, right: 10, top: 14, bottom: 25 };

export interface AxisOptions {
  domain: readonly [min: number, max: number];
  labels: readonly string[];
  frame?: Frame;
  gridWidth?: number;
  formatTick?: (value: number) => string;
  /** Bar charts draw their own centred labels. */
  hideLabels?: boolean;
}

/** Draws gridlines and tick labels, and returns the data-to-pixel scales. */
export function drawAxes(chart: ChartContext, options: AxisOptions) {
  const { ctx, width, height, colors } = chart;
  const { domain: [min, max], labels, frame = DEFAULT_FRAME, gridWidth = 0.8, formatTick = formatUsdAxis } = options;
  const plotWidth = width - frame.left - frame.right;
  const plotHeight = height - frame.top - frame.bottom;
  const x = (i: number) => frame.left + (i * plotWidth) / Math.max(1, labels.length - 1);
  const y = (v: number) => frame.top + ((max - v) / (max - min)) * plotHeight;

  ctx.font = "10px Arial";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const value = min + ((max - min) * i) / 4;
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = gridWidth;
    ctx.beginPath();
    ctx.moveTo(frame.left, y(value));
    ctx.lineTo(width - frame.right, y(value));
    ctx.stroke();
    ctx.fillStyle = colors.muted;
    ctx.fillText(formatTick(value), frame.left - 7, y(value));
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const stride = Math.max(1, Math.ceil(labels.length / 5));
  if (!options.hideLabels) {
    labels.forEach((text, i) => {
      if (i % stride === 0 || i === labels.length - 1) ctx.fillText(text, x(i), height - frame.bottom + 6);
    });
  }
  return { x, y, plotWidth, plotHeight, frame };
}

/** Rounds the range outward to `step`, always including zero and at least $100 of headroom. */
export function usdDomain(values: readonly number[], step: number): [number, number] {
  const max = Math.ceil(Math.max(100, ...values) / step) * step;
  const min = Math.floor(Math.min(0, ...values) / step) * step;
  return [min, max];
}

/** Evenly spaced round ticks that cover every value and always include zero. */
export function usdTicks(values: readonly number[]): number[] {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const range = Math.max(100, max - min);
  for (let unit = 10; ; unit *= 10) {
    for (const interval of [unit, unit * 2, unit * 2.5, unit * 5]) {
      if (range / interval > 5.5) continue;
      const first = Math.floor(min / interval);
      const last = Math.max(first + 1, Math.ceil(max / interval));
      return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * interval);
    }
  }
}
