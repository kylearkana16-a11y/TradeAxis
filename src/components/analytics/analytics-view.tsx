"use client";

import { reportingCurrency } from "@/lib/finance/reporting";
import { Card, CardContent } from "@/components/ui/card";
import { CashBarChart } from "@/components/charts/cash-bar-chart";
import { ChartPanel, LegendItem } from "@/components/charts/chart-panel";
import { UsdAreaChart } from "@/components/charts/area-chart";
import { OutcomeBar } from "@/components/charts/outcome-bar";
import { EnvironmentSelect, PageFilters } from "@/components/common/filters";
import { SimulatedNotice } from "@/components/common/simulated-notice";
import { isDemo } from "@/lib/accounts/environment";
import { TradingMetrics } from "@/components/common/metrics";
import { PerformanceTable } from "@/components/common/performance-table";
import { PeriodPerformance } from "@/components/common/period-performance";
import { Badge, PageFooter, PageHeader, PanelHead, Tabs } from "@/components/common/primitives";
import { TradeStatistics } from "@/components/common/trade-statistics";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import {
  groupByDirection, groupByDuration, groupByHour, groupByInstrument, groupByMonth, groupByStrategy, groupByWeekday,
} from "@/lib/analytics/groups";
import { analyze } from "@/lib/analytics/query";
import { chartSeries } from "@/lib/analytics/series";
import { analyticsData, byInstrument, byMonth, instrumentsOf, UNASSIGNED } from "@/lib/finance/analytics";
import { periodRange } from "@/lib/finance/scope";
import { cumulativeByDate } from "@/lib/finance/trading";
import { formatUsd, toneOf } from "@/lib/format";
import { setUi, useUi } from "@/state/ui-store";
import { oneOf, useQueryState } from "@/state/use-query-state";
import { useWorkspace } from "@/state/workspace-store";
import { RiskSection, SessionsSection, StreaksSection } from "./advanced-sections";
import { ForecastSection } from "./forecast-section";
import { GoalsSection } from "./goals-section";
import { GroupReport } from "./group-report";

const TABS = [
  ["summary", "Summary"],
  ["instruments", "Instruments"],
  ["strategies", "Strategies"],
  ["direction", "Long vs Short"],
  ["hourly", "Hourly"],
  ["daily", "Daily"],
  ["sessions", "Sessions"],
  ["streaks", "Streaks"],
  ["duration", "Trade Duration"],
  ["monthly", "Monthly"],
  ["risk", "Risk"],
  ["excursion", "MAE / MFE"],
  ["goals", "Goals"],
  ["forecast", "Forecast"],
] as const;
type Tab = (typeof TABS)[number][0];
const TAB_IDS = TABS.map(([id]) => id);

const NO_TRADES = "No matching trades.";

export function AnalyticsView() {
  const { period, accountFilter, analyticsInstrument, analyticsStrategy, environment } = useUi("period", "accountFilter", "analyticsInstrument", "analyticsStrategy", "environment");
  const workspace = useWorkspace();
  const data = analyticsData(workspace, {
    period,
    accountId: accountFilter,
    instrument: analyticsInstrument,
    strategyId: analyticsStrategy,
    environment,
  });
  const { stats, prop, trades } = data;
  const [params, updateParams] = useQueryState();
  const tab = oneOf(params.get("tab"), TAB_IDS, "summary");
  const query = { scope: accountFilter, instrument: analyticsInstrument, strategyId: analyticsStrategy, environment };
  const tradeFiltered = analyticsInstrument !== "all" || analyticsStrategy !== "all";
  const range = periodRange(period);
  const analysis = analyze(workspace, { ...query, ...range });

  const summary = (
    <>
      <div className="chart-grid">
        <ChartPanel
          title="Realized trading P&L"
          description={`Cumulative net result in ${reportingCurrency()}`}
          aside={<Badge label="Realized" tone="info" />}
          value={formatUsd(stats.net, true)}
          valueTone={toneOf(stats.net)}
          note={`${stats.count} closed trades`}
          legend={
            <>
              <LegendItem>Net realized P&L</LegendItem>
              <span>Trading performance only</span>
            </>
          }
        >
          <UsdAreaChart label="Cumulative realized P&L chart" series="Net P&L" points={cumulativeByDate(trades, (t) => t.net)} />
        </ChartPanel>
        <ChartPanel
          title="Prop business cash flow"
          description={tradeFiltered ? "Account and period only · not split by instrument or strategy" : `Settled financial activity in ${reportingCurrency()}`}
          aside={<Badge label="Cash only" tone="neutral" />}
          value={formatUsd(prop.net, true)}
          valueTone={toneOf(prop.net)}
          note={`${formatUsd(prop.pending)} pending (excluded)`}
          legend={
            <>
              <LegendItem swatch="payouts">Payouts</LegendItem>
              <LegendItem swatch="expenses">Expenses</LegendItem>
              <LegendItem swatch="refunds">Refunds</LegendItem>
            </>
          }
        >
          <CashBarChart records={data.cash} period={period} />
        </ChartPanel>
      </div>
      <Card className="panel page-panel">
        <PanelHead title="Strategy comparison" description="One primary tag per trade." />
        <PerformanceTable group="Strategy" strong rows={data.strategies} />
      </Card>
      <Card className="panel page-panel">
        <PanelHead title="Trade outcomes" description="Share of closed trades in view" />
        <CardContent>
          <OutcomeBar stats={stats} />
        </CardContent>
      </Card>
      <Card className="panel page-panel">
        <PanelHead title="Advanced statistics" />
        <div className="stats-grid">
          <TradeStatistics stats={stats} />
        </div>
      </Card>
      <Card className="panel page-panel">
        <PanelHead title="Performance by account" />
        <PerformanceTable group="Account" rows={data.accounts} empty={NO_TRADES} />
      </Card>
      <div className="cash-separated">
        <Card className="panel">
          <PanelHead title="Performance by instrument" />
          <PerformanceTable rows={byInstrument(trades)} empty={NO_TRADES} />
        </Card>
        <Card className="panel">
          <PanelHead title="Monthly performance" />
          <PerformanceTable rows={byMonth(trades)} empty={NO_TRADES} />
        </Card>
      </div>
      <PeriodPerformance query={query} />
    </>
  );

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Compare realized results by strategy and account."
        actions={
          <PageFilters trades={trades}>
            <EnvironmentSelect />
            <NativeSelect
              aria-label="Instrument filter"
              value={analyticsInstrument}
              options={[{ value: "all", label: "All instruments" }, ...toOptions(instrumentsOf(workspace.trades).sort())]}
              onValueChange={(v) => setUi({ analyticsInstrument: v })}
            />
            <NativeSelect
              aria-label="Strategy filter"
              value={analyticsStrategy}
              options={[
                { value: "all", label: "All strategies" },
                ...workspace.strategies.map((s) => ({ value: s.id, label: s.name })),
                { value: UNASSIGNED, label: "Unassigned" },
              ]}
              onValueChange={(v) => setUi({ analyticsStrategy: v })}
            />
          </PageFilters>
        }
      />
      <SimulatedNotice simulated={analysis.accounts.some(isDemo)} mixed={analysis.mixed} />
      <TradingMetrics stats={stats} dashWhenEmpty={false} />
      <Tabs label="Analytics sections" variant="underline" items={TABS} value={tab} onChange={(next: Tab) => updateParams({ tab: next === "summary" ? null : next })} />
      {tab === "summary" && summary}
      {tab === "instruments" && <GroupReport title="Instruments" description="One group per traded symbol" group="Instrument" rows={groupByInstrument(trades)} />}
      {tab === "strategies" && (
        <GroupReport title="Strategies" description="One primary tag per trade" group="Strategy" rows={groupByStrategy(trades, workspace.strategies)} />
      )}
      {tab === "direction" && <GroupReport title="Long vs Short" description="Buy and sell trades" group="Side" rows={groupByDirection(trades)} />}
      {tab === "hourly" && <GroupReport title="Hourly performance" description="By opening hour, Asia/Manila" group="Hour" rows={groupByHour(trades)} />}
      {tab === "daily" && <GroupReport title="Daily performance" description="By closing weekday, as in the calendar" group="Day" rows={groupByWeekday(trades)} />}
      {tab === "sessions" && <SessionsSection trades={trades} strategies={workspace.strategies} />}
      {tab === "streaks" && <StreaksSection trades={trades} />}
      {tab === "duration" && <GroupReport title="Trade duration" description="From opening to closing time" group="Duration" rows={groupByDuration(trades)} />}
      {tab === "monthly" && <GroupReport title="Monthly results" description="By closing month, in the selected date range" group="Month" rows={groupByMonth(trades)} />}
      {tab === "risk" && (
        <RiskSection
          analysis={analysis}
          chart={(metric) =>
            chartSeries(metric, { analysis, data: workspace, range, cash: { records: data.cash, description: "Account cash", signed: false } })
          }
        />
      )}
      {tab === "goals" && <GoalsSection />}
      {tab === "forecast" && <ForecastSection stats={stats} />}
      {tab === "excursion" && (
        <Card className="panel info-card page-panel">
          <h2>Maximum adverse and favorable excursion</h2>
          <p>{`Unavailable. ${UNAVAILABLE.excursion}`}</p>
        </Card>
      )}
      <PageFooter>TradeAxis · Synthetic analytics.</PageFooter>
    </>
  );
}
