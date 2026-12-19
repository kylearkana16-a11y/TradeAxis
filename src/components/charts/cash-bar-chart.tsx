"use client";

import { DEMO_MONTH_START } from "@/lib/dates";
import type { CashRecord, Period } from "@/lib/domain/types";
import { propCash } from "@/lib/finance/cash";
import { roundCents } from "@/lib/finance/money";
import { formatUsd } from "@/lib/format";
import { DEFAULT_FRAME, drawAxes } from "./axes";
import { ChartCanvas, type ChartContext } from "./chart-canvas";
import { useStableDraw } from "./line-chart";

const BUCKETS: Record<Period, string[]> = {
  all: ["Nov 23–30", "Dec 1–6", "Dec 7–13", "Dec 14–19"],
  month: ["Dec 1–6", "Dec 7–13", "Dec 14–19"],
  week: ["Dec 14–15", "Dec 16–17", "Dec 18–19"],
};

function bucketOf(date: string, period: Period): number {
  const day = Number(date.slice(-2));
  if (period === "week") return Math.min(2, Math.floor((day - 14) / 2));
  const week = day < 7 ? 0 : day < 14 ? 1 : 2;
  if (period === "month") return week;
  return date < DEMO_MONTH_START ? 0 : week + 1;
}

const COLORS = ["positive", "negative", "warn"] as const;

/** Settled payouts, expenses and refunds per sub-period. */
export function CashBarChart({ records, period }: { records: readonly CashRecord[]; period: Period }) {
  const buckets = BUCKETS[period];
  const data = buckets.map((_, i) => {
    const { payouts, expenses, refunds } = propCash(records.filter((r) => bucketOf(r.date, period) === i));
    return [payouts, -expenses, refunds];
  });
  const max = Math.ceil(Math.max(250, ...data.flat()) / 250) * 250;
  const min = Math.floor(Math.min(-250, ...data.flat()) / 250) * 250;

  const draw = (chart: ChartContext) => {
    const { ctx, height, colors } = chart;
    const { y, plotWidth, frame } = drawAxes(chart, { domain: [min, max], labels: buckets, hideLabels: true });
    const space = plotWidth / buckets.length;
    const barWidth = Math.min(24, space / 4);
    buckets.forEach((text, i) => {
      const center = frame.left + space * (i + 0.5);
      ctx.fillStyle = colors.muted;
      ctx.fillText(text, center, height - frame.bottom + 6);
      data[i].forEach((value, j) => {
        ctx.fillStyle = colors[COLORS[j]];
        ctx.fillRect(center + (j - 1) * barWidth - barWidth / 2, Math.min(y(0), y(value)), barWidth - 3, Math.abs(y(value) - y(0)));
      });
    });
  };

  const tooltipAt = (px: number, width: number) => {
    const space = (width - DEFAULT_FRAME.left - DEFAULT_FRAME.right) / buckets.length;
    const i = Math.max(0, Math.min(buckets.length - 1, Math.floor((px - DEFAULT_FRAME.left) / space)));
    return `${buckets[i]} · Net ${formatUsd(roundCents(data[i].reduce((a, b) => a + b, 0)), true)}`;
  };

  return <ChartCanvas label="Settled cash receipts and costs chart" draw={useStableDraw(draw, JSON.stringify([data, buckets]))} tooltipAt={tooltipAt} />;
}
