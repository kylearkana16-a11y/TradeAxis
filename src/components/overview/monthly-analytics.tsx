"use client";

import { useState } from "react";
import { CategoryBarChart } from "@/components/charts/category-bar-chart";
import { PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { monthlyGap, monthlyValues, MONTHLY_METRICS, recordYears, type MonthlyMetric } from "@/lib/analytics/monthly";
import { DEMO_TODAY, monthTitle } from "@/lib/dates";
import type { AccountScope } from "@/lib/domain/types";
import type { FinanceType } from "@/lib/finance/overview";
import { formatGain, formatPercent, formatR, formatRatio, formatUsd, formatUsdAxis } from "@/lib/format";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";

const FORMATS: Record<MonthlyMetric, { format: (v: number) => string; tick: (v: number) => string; minRange: number }> = {
  gain: { format: formatGain, tick: (v) => formatPercent(v), minRange: 1 },
  net: { format: (v) => formatUsd(v, true), tick: formatUsdAxis, minRange: 100 },
  r: { format: formatR, tick: formatR, minRange: 1 },
  count: { format: String, tick: String, minRange: 10 },
  winRate: { format: (v) => formatPercent(v), tick: (v) => formatPercent(v, 0), minRange: 100 },
  expenses: { format: (v) => formatUsd(v), tick: formatUsdAxis, minRange: 100 },
  cash: { format: (v) => formatUsd(v, true), tick: formatUsdAxis, minRange: 100 },
  profitFactor: { format: formatRatio, tick: formatRatio, minRange: 1 },
  balance: { format: (v) => formatUsd(v), tick: formatUsdAxis, minRange: 100 },
  margin: { format: (v) => formatPercent(v), tick: (v) => formatPercent(v, 0), minRange: 10 },
};
const METRICS = Object.entries(MONTHLY_METRICS).map(([value, label]) => ({ value, label }));

const DESCRIPTIONS: Partial<Record<MonthlyMetric, string>> = {
  expenses: "Paid expenses by payment month",
  cash: "Settled cash flow, as in the cards above",
  balance: "Combined account balance at month end. Firm-funded balances are not owned capital",
  margin: "Net financial result ÷ received payouts",
};

/** Twelve months of one metric. A bar, or the month button below it, opens that month. */
export function MonthlyAnalytics({ scope, type, strategyId }: { scope: AccountScope; type: FinanceType; strategyId: string }) {
  const { accounts, trades, cash } = useWorkspace();
  const open = useOpen();
  const [metric, setMetric] = useState<MonthlyMetric>("net");
  const [year, setYear] = useState(Number(DEMO_TODAY.slice(0, 4)));
  const input = { accounts, trades, cash, scope, type, strategyId };
  const months = monthlyValues(metric, year, input);
  const { format, tick, minRange } = FORMATS[metric];
  return (
    <Card className="mt-4" data-testid="monthly-analytics">
      <PanelHead title="Monthly Analytics" description={`${DESCRIPTIONS[metric] ?? "Closed trades by closing month"}. Select a month for its details.`}>
        <div className="flex items-center gap-2">
          <NativeSelect aria-label="Monthly metric" className="h-8 text-xs" value={metric} options={METRICS} onValueChange={(v) => setMetric(v as MonthlyMetric)} />
          <NativeSelect
            aria-label="Monthly analytics year"
            className="h-8 text-xs"
            value={String(year)}
            options={recordYears([...trades, ...cash]).map((y) => ({ value: String(y), label: String(y) }))}
            onValueChange={(v) => setYear(Number(v))}
          />
        </div>
      </PanelHead>
      <div className="px-1.5">
        <CategoryBarChart
          label="Monthly analytics chart"
          measure={MONTHLY_METRICS[metric]}
          items={months}
          format={format}
          formatTick={tick}
          minRange={minRange}
          labels
          namesBelow
          empty={monthlyGap(metric, input)}
          onSelect={(id) => open.month(id, scope, strategyId)}
          className="h-[190px] min-[851px]:h-[220px]"
        />
      </div>
      <div className="grid grid-cols-6 gap-1 px-3 pt-1 pb-3 min-[851px]:-mt-7 min-[851px]:grid-cols-12 min-[851px]:pr-5 min-[851px]:pl-[62px]" role="group" aria-label={`Months of ${year}`}>
        {months.map((m, index) => {
          const text = m.future ? "not started" : m.value === null ? "no value" : format(m.value);
          return (
            <Button
              key={m.id}
              size="small"
              variant="ghost"
              className="h-auto min-h-8 min-w-0 flex-col gap-0 px-0.5 text-xs"
              disabled={m.future}
              aria-label={`Open ${monthTitle(year, index)}: ${text}`}
              onClick={() => open.month(m.id, scope, strategyId)}
            >
              {m.name}
              <span className="text-[10px] font-normal text-muted-foreground tabular-nums min-[851px]:hidden">{m.value === null ? "—" : compact(metric, m.value)}</span>
            </Button>
          );
        })}
      </div>
    </Card>
  );
}

/** Whole numbers under the month names on small screens, where the bars carry no labels. */
function compact(metric: MonthlyMetric, value: number): string {
  if (metric === "net" || metric === "cash" || metric === "expenses") return formatUsdAxis(Math.round(value));
  return FORMATS[metric].format(value);
}
