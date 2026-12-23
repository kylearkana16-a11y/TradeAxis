"use client";

import { Download, Plus } from "lucide-react";
import { memo, useMemo } from "react";
import { ActivityCalendar, CalendarModeButtons } from "@/components/calendar/activity-calendar";
import { MonthlyChart } from "@/components/charts/monthly-chart";
import { PerformanceChart } from "@/components/charts/performance-chart";
import { RadialBreakdown } from "@/components/charts/radial-breakdown";
import { accountOptions, EnvironmentSelect, PeriodSelect } from "@/components/common/filters";
import { SimulatedNotice } from "@/components/common/simulated-notice";
import { AllFinanceMetrics, LiveTradingMetrics, PropCashMetrics, TradingMetrics } from "@/components/common/metrics";
import { PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NativeSelect, type SelectOption } from "@/components/ui/native-select";
import { breakdown, BREAKDOWNS, type BreakdownKind } from "@/lib/analytics/breakdown";
import { UNASSIGNED } from "@/lib/analytics/query";
import type { ChartMetric } from "@/lib/analytics/series";
import { isActive } from "@/lib/domain/types";
import { overviewData, type FinanceType, type OverviewData } from "@/lib/finance/overview";
import { setFinanceType, setUi, useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";

const FINANCE_TYPES: SelectOption[] = [
  { value: "all", label: "All Finances" },
  { value: "prop", label: "Prop Firm Finances" },
  { value: "live", label: "Live Trading Finances" },
];
const CHART_TITLES: Record<FinanceType, string> = { all: "Performance", prop: "Prop firm performance", live: "Live trading performance" };
const CHART_METRICS: ChartMetric[] = ["growth", "balance", "profit", "profitRetention", "pnl", "cash"];

const selectAccount = (id: string) => setUi({ overviewAccount: id, accountFilter: "all" });

export function OverviewView() {
  const { period, overviewType: type, overviewAccount, overviewStrategy, overviewChart, environment } = useUi(
    "period",
    "overviewType",
    "overviewAccount",
    "overviewStrategy",
    "overviewChart",
    "environment",
  );
  const { accounts, trades, cash, strategies } = useWorkspace();
  const open = useOpen();
  const strategyId = overviewStrategy === UNASSIGNED || strategies.some((s) => s.id === overviewStrategy) ? overviewStrategy : "all";
  const data = useMemo(
    () => overviewData({ accounts, trades, cash, period, type, accountId: overviewAccount, strategyId, environment }),
    [accounts, trades, cash, period, type, overviewAccount, strategyId, environment],
  );

  return (
    <div className="axis-overview-clean">
      <PageHeader
        title="Overview"
        description=""
        actions={
          <div className="ov-filter-bar">
            <PeriodSelect label="Overview period" />
            <EnvironmentSelect label="Overview environment" />
            <NativeSelect
              aria-label="Overview account"
              value={data.selected}
              options={accountOptions(data.choices, "All accounts")}
              onValueChange={selectAccount}
            />
            <NativeSelect
              aria-label="Overview strategy"
              value={strategyId}
              options={[
                { value: "all", label: "All strategies" },
                ...strategies.map((s) => ({ value: s.id, label: s.name })),
                { value: UNASSIGNED, label: "Unassigned" },
              ]}
              onValueChange={(v) => setUi({ overviewStrategy: v })}
            />
            <Button onClick={() => open.report(data.scope, strategyId)}>
              <Download aria-hidden="true" />
              Portfolio report
            </Button>
          </div>
        }
      />
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2>
          <NativeSelect
            className="font-semibold"
            aria-label="Finance type"
            value={type}
            options={FINANCE_TYPES}
            onValueChange={(value) => setFinanceType(value as FinanceType)}
          />
        </h2>
        <Button
          aria-label="Add financial entry"
          disabled={type !== "all" && !data.accounts.some(isActive)}
          onClick={() => open.financeEntry(data.accounts.find(isActive)?.id ?? "")}
        >
          <Plus aria-hidden="true" />
          Entry
        </Button>
      </div>
      {data.accounts.length || type === "all" ? (
        <div className="ov-finance-box m-0">
          {type === "all" && <AllFinanceMetrics summary={data.summary} />}
          {type === "prop" && <PropCashMetrics cash={data.summary.prop} expensesLabel="Paid prop expenses" />}
          {type === "live" && <LiveTradingMetrics funding={data.summary.live} stats={data.stats} />}
        </div>
      ) : (
        <Card className="p-4 text-muted-foreground">No accounts connected.</Card>
      )}
      <h2 className="mt-5 mb-3">Trading performance</h2>
      <SimulatedNotice simulated={data.simulated} mixed={data.mixed} />
      <TradingMetrics stats={data.stats} netLabel="Net P&L" />
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 min-[1101px]:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]">
        <PerformanceChart
          title={CHART_TITLES[type]}
          label="Performance"
          metrics={CHART_METRICS}
          series={data.chart(overviewChart)}
          onMetricChange={(metric) => setUi({ overviewChart: metric })}
        />
        <BreakdownCard data={data} whole={type === "all" && data.selected === "all"} />
      </div>
      <Card className="mt-4">
        <PanelHead title="Trading calendar">
          <CalendarModeButtons />
        </PanelHead>
        <ActivityCalendar scope={data.scope} type={type} strategyId={strategyId} />
      </Card>
      <MonthlyChart title="Monthly Analytics" scope={data.scope} type={type} strategyId={strategyId} />
      <PageFooter>
        TradeAxis · Interactive design preview. All figures, account records and transactions are synthetic; no broker or Supabase connection.
      </PageFooter>
    </div>
  );
}

const BreakdownCard = memo(function BreakdownCard({ data, whole }: { data: OverviewData; whole: boolean }) {
  const { overviewBreakdown: kind } = useUi("overviewBreakdown");
  const { strategies } = useWorkspace();
  const { accounts, trades, cash } = data;
  const [, name] = BREAKDOWNS.find(([id]) => id === kind)!;
  return (
    <Card className="flex flex-col">
      <PanelHead title="Performance Breakdown">
        <NativeSelect
          aria-label="Breakdown"
          className="h-8 text-xs"
          value={kind}
          options={BREAKDOWNS.map(([value, label]) => ({ value, label }))}
          onValueChange={(v) => setUi({ overviewBreakdown: v as BreakdownKind })}
        />
      </PanelHead>
      <CardContent className="flex flex-1 flex-col">
        <RadialBreakdown label={name} data={breakdown(kind, { accounts, trades, cash, strategies, whole })} />
      </CardContent>
    </Card>
  );
});
