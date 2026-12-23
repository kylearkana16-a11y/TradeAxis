"use client";

import { memo, useMemo, useState, type ReactNode } from "react";
import { PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { NativeSelect } from "@/components/ui/native-select";
import { monthlyGap, monthlyValues, MONTHLY_METRICS, recordYears, type MonthlyMetric } from "@/lib/analytics/monthly";
import { DEMO_TODAY } from "@/lib/dates";
import type { AccountScope } from "@/lib/domain/types";
import type { FinanceType } from "@/lib/finance/overview";
import { formatGain, formatPercent, formatR, formatRatio, formatUsd, formatUsdAxis } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";
import { CategoryBarChart } from "./category-bar-chart";

const FORMATS: Record<MonthlyMetric, { format: (v: number) => string; tick: (v: number) => string; minRange: number }> = {
  gain: { format: formatGain, tick: (v) => formatPercent(v), minRange: 1 },
  net: { format: (v) => formatUsd(v, true), tick: formatUsdAxis, minRange: 100 },
  r: { format: formatR, tick: formatR, minRange: 1 },
  count: { format: String, tick: String, minRange: 10 },
  winRate: { format: (v) => formatPercent(v), tick: (v) => formatPercent(v, 0), minRange: 100 },
  expenses: { format: (v) => formatUsd(v), tick: formatUsdAxis, minRange: 100 },
  cash: { format: (v) => formatUsd(v, true), tick: formatUsdAxis, minRange: 100 },
  profitFactor: { format: formatRatio, tick: formatRatio, minRange: 1 },
  retention: { format: (v) => formatPercent(v), tick: (v) => formatPercent(v, 0), minRange: 10 },
  balance: { format: (v) => formatUsd(v), tick: formatUsdAxis, minRange: 100 },
  margin: { format: (v) => formatPercent(v), tick: (v) => formatPercent(v, 0), minRange: 10 },
};

const DESCRIPTIONS: Partial<Record<MonthlyMetric, string>> = {
  expenses: "Paid expenses by payment month",
  cash: "Settled cash flow by payment month",
  balance: "Account balance at month end. Firm-funded balances are not owned capital",
  margin: "Net financial result ÷ received payouts. Not a trading return",
  retention: "Net P&L ÷ gross winning-trade profit, after costs",
};

/** Metrics of one trading account, and of one strategy, which has no capital or cash of its own. */
export const ACCOUNT_MONTHLY: readonly MonthlyMetric[] = ["net", "gain", "r", "winRate", "count", "profitFactor", "retention", "balance", "cash"];
export const STRATEGY_MONTHLY: readonly MonthlyMetric[] = ["net", "r", "winRate", "count", "profitFactor", "retention"];
const ALL_METRICS = Object.keys(MONTHLY_METRICS) as MonthlyMetric[];

interface MonthlyChartProps {
  title: string;
  scope: AccountScope;
  /** Decides what "cash flow" means, as on the Overview cards. */
  type: FinanceType;
  strategyId?: string;
  metrics?: readonly MonthlyMetric[];
  className?: string;
  /** Shown under the chart, in the same card. */
  children?: ReactNode;
}

/**
 * Twelve months of one metric for one scope. A click on a month opens it. On touch screens the first tap selects the month and shows its
 * value, so that it can be read before it is opened. Keyboards and
 * screen readers get a month list instead, which is visible only while it has the focus.
 */
export const MonthlyChart = memo(function MonthlyChart({ title, scope, type, strategyId = "all", metrics = ALL_METRICS, className, children }: MonthlyChartProps) {
  const { accounts, trades, cash } = useWorkspace();
  const open = useOpen();
  const [metric, setMetric] = useState<MonthlyMetric>("net");
  const [year, setYear] = useState(Number(DEMO_TODAY.slice(0, 4)));
  const [pick, setPick] = useState<{ id: string; context: string } | null>(null);
  const { environment } = useUi("environment");
  const input = useMemo(() => ({ accounts, trades, cash, scope, type, strategyId, environment }), [accounts, trades, cash, scope, type, strategyId, environment]);
  const months = useMemo(() => monthlyValues(metric, year, input), [metric, year, input]);
  const years = useMemo(() => recordYears([...trades, ...cash]), [trades, cash]);
  const { format, tick, minRange } = FORMATS[metric];
  const started = months.filter((m) => !m.future);
  // A choice made for another scope or year is dropped. The current month comes first, then the latest one with a value.
  const context = `${scope}/${strategyId}/${year}`;
  const picked = pick?.context === context ? pick.id : null;
  const setPicked = (id: string) => setPick({ id, context });
  const chosen = started.find((m) => m.id === picked) ?? started.findLast((m) => m.value !== null) ?? started.at(-1);
  const openMonth = (id: string) => open.month(id, scope, strategyId);

  const choose = (id: string, touch: boolean) => {
    if (!started.some((m) => m.id === id)) return;
    if (touch && id !== picked) setPicked(id);
    else openMonth(id);
  };

  return (
    <Card className={cn("relative mt-4", className)} data-testid="monthly-analytics">
      <PanelHead title={title} description={DESCRIPTIONS[metric]}>
        <div className="flex items-center gap-2">
          <NativeSelect
            aria-label="Monthly metric"
            className="h-8 text-xs"
            value={metric}
            options={metrics.map((value) => ({ value, label: MONTHLY_METRICS[value] }))}
            onValueChange={(v) => setMetric(v as MonthlyMetric)}
          />
          <NativeSelect
            aria-label="Monthly analytics year"
            className="h-8 text-xs"
            value={String(year)}
            options={years.map((y) => ({ value: String(y), label: String(y) }))}
            onValueChange={(v) => setYear(Number(v))}
          />
        </div>
      </PanelHead>
      <div className="px-1.5 pb-3">
        <CategoryBarChart
          label="Monthly analytics chart"
          measure={MONTHLY_METRICS[metric]}
          items={months}
          format={format}
          formatTick={tick}
          minRange={minRange}
          labels
          allNames
          defer
          empty={monthlyGap(metric, input)}
          onSelect={choose}
          onPoint={(id) => {
            const intent = open.intent.month(id ?? "", scope, strategyId);
            if (started.some((m) => m.id === id)) intent.onPointerEnter();
            else intent.onPointerLeave();
          }}
          selected={picked ?? undefined}
          className="h-[230px] min-[851px]:h-[280px]"
        />
      </div>
      {chosen && (
        <div className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:top-14 focus-within:right-4 focus-within:z-10 focus-within:flex focus-within:items-center focus-within:gap-2 focus-within:rounded-lg focus-within:border focus-within:border-border focus-within:bg-popover focus-within:p-2">
          <NativeSelect
            aria-label="Month"
            className="h-8 text-xs"
            value={chosen.id}
            options={started.map((m) => ({ value: m.id, label: `${m.name} ${year}: ${m.value === null ? "no value" : format(m.value)}` }))}
            onValueChange={setPicked}
          />
          <Button size="small" onClick={() => openMonth(chosen.id)} {...open.intent.month(chosen.id, scope, strategyId)}>
            Open month <Glyph char="›" />
          </Button>
        </div>
      )}
      {children}
    </Card>
  );
});
