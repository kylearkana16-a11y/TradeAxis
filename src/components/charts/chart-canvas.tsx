"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";

export interface ChartContext {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  colors: Record<"muted" | "line" | "accent" | "positive" | "negative" | "warn", string>;
}

interface ChartCanvasProps {
  label: string;
  draw: (chart: ChartContext) => void;
  /** Tooltip text for a pointer position, in canvas pixels. */
  tooltipAt?: (x: number, width: number) => string;
}

function paint(canvas: HTMLCanvasElement, draw: ChartCanvasProps["draw"]) {
  const { width, height } = canvas.getBoundingClientRect();
  const ctx = canvas.getContext("2d");
  if (!ctx || !width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.scale(ratio, ratio);
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(`--${name}`).trim();
  draw({
    ctx,
    width,
    height,
    colors: {
      muted: token("muted"),
      line: token("line"),
      accent: token("accent"),
      positive: token("positive"),
      negative: token("negative"),
      warn: token("warn"),
    },
  });
}

/** Canvas that repaints on data, size and theme changes. */
export function ChartCanvas({ label, draw, tooltipAt }: ChartCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState<{ text: string; left: number; top: number } | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const repaint = () => paint(canvas, draw);
    repaint();
    const resize = new ResizeObserver(repaint);
    resize.observe(canvas);
    const theme = new MutationObserver(repaint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      resize.disconnect();
      theme.disconnect();
    };
  }, [draw]);

  const onMove = (e: MouseEvent<HTMLCanvasElement>) => {
    if (!tooltipAt) return;
    const { offsetX, offsetY } = e.nativeEvent;
    const { clientWidth } = e.currentTarget;
    setTip({ text: tooltipAt(offsetX, clientWidth), left: Math.min(offsetX + 8, clientWidth - 150), top: Math.max(0, offsetY - 25) });
  };

  return (
    <>
      <canvas ref={ref} role="img" aria-label={label} onMouseMove={onMove} onMouseLeave={() => setTip(null)} />
      {tip && (
        <div className="chart-tip block" style={{ left: tip.left, top: tip.top }}>
          {tip.text}
        </div>
      )}
    </>
  );
}
