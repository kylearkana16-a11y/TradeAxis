"use client";

import { Card, CardContent } from "@/components/ui/card";
import { CashBarChart } from "@/components/charts/cash-bar-chart";
import { ChartPanel, LegendItem } from "@/components/charts/chart-panel";
import { UsdAreaChart } from "@/components/charts/area-chart";
import { OutcomeBar } from "@/components/charts/outcome-bar";
import { PageFilters } from "@/components/common/filters";
import { TradingMetrics } from "@/components/common/metrics";
import { PerformanceTable } from "@/components/common/performance-table";
import { Badge, PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { TradeStatistics } from "@/components/common/trade-statistics";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { analyticsData, byInstrument, byMonth, instrumentsOf, UNASSIGNED } from "@/lib/finance/analytics";
import { cumulativeByDate } from "@/lib/finance/trading";
import { formatUsd, toneOf } from "@/lib/format";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";

const NO_TRADES = "No matching trades.";

export function AnalyticsView() {
  const { period, accountFilter, analyticsInstrument, analyticsStrategy } = useUi();
  const workspace = useWorkspace();
  const data = analyticsData(workspace, {
    period,
    accountId: accountFilter,
    instrument: analyticsInstrument,
    strategyId: analyticsStrategy,
  });
  const { stats, prop, trades } = data;
  const tradeFiltered = analyticsInstrument !== "all" || analyticsStrategy !== "all";

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Compare realized results by strategy and account."
        actions={
          <PageFilters trades={trades}>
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
      <TradingMetrics stats={stats} dashWhenEmpty={false} />
      <div className="chart-grid">
        <ChartPanel
          title="Realized trading P&L"
          description="Cumulative net result in USD"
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
          description={tradeFiltered ? "Account and period only · not split by instrument or strategy" : "Settled financial activity in USD"}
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
      <PageFooter>TradeAxis · Synthetic analytics.</PageFooter>
    </>
  );
}
