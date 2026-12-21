"use client";

import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { DEMO_MONTH_START } from "@/lib/dates";
import type { CashRecord, Period } from "@/lib/domain/types";
import { propCash } from "@/lib/finance/cash";
import { formatUsd, formatUsdAxis } from "@/lib/format";
import { AXIS, usdTicks } from "./axes";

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

const CONFIG: ChartConfig = {
  payouts: { label: "Payouts", color: "var(--chart-1)" },
  expenses: { label: "Expenses", color: "var(--chart-2)" },
  refunds: { label: "Refunds", color: "var(--chart-3)" },
};
const SERIES = ["payouts", "expenses", "refunds"] as const;

/** Settled payouts, expenses and refunds per sub-period. Expenses run below zero. */
export function CashBarChart({ records, period }: { records: readonly CashRecord[]; period: Period }) {
  const data = BUCKETS[period].map((name, i) => {
    const { payouts, expenses, refunds, net } = propCash(records.filter((r) => bucketOf(r.date, period) === i));
    return { name, payouts, expenses: -expenses, refunds, net };
  });
  const ticks = usdTicks(data.flatMap((d) => [d.payouts, d.expenses, d.refunds]));

  return (
    <ChartContainer config={CONFIG} role="group" aria-label="Settled cash receipts and costs chart" className="h-[210px] min-[851px]:h-[240px]">
      <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barGap={2} barCategoryGap="28%">
        <CartesianGrid vertical={false} strokeOpacity={0.7} />
        <XAxis dataKey="name" tickMargin={8} interval={0} {...AXIS} />
        <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickFormatter={formatUsdAxis} width={56} {...AXIS} />
        <ReferenceLine y={0} stroke="var(--muted)" strokeOpacity={0.45} />
        <ChartTooltip
          cursor={{ fill: "var(--subtle)", fillOpacity: 0.6, stroke: "none" }}
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              config={CONFIG}
              formatLabel={(name) => `${name} · Net ${formatUsd(data.find((d) => d.name === name)?.net, true)}`}
              formatValue={(value) => formatUsd(value, true)}
            />
          }
        />
        {SERIES.map((key) => (
          <Bar key={key} dataKey={key} fill={`var(--color-${key})`} maxBarSize={22} radius={[3, 3, 0, 0]} isAnimationActive={false} />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
