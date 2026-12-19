"use client";

import { ActivityCalendar, CalendarModeButtons } from "@/components/calendar/activity-calendar";
import { ChartPanel, LegendItem } from "@/components/charts/chart-panel";
import { CumulativeChart } from "@/components/charts/line-chart";
import { DataTable, type Column } from "@/components/common/data-table";
import { accountOptions, PeriodSelect } from "@/components/common/filters";
import { LiveFundingMetrics, PropCashMetrics, TradingMetrics } from "@/components/common/metrics";
import { Badge, PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { NativeSelect, type SelectOption } from "@/components/ui/native-select";
import { overviewData, type FinanceType, type OverviewData } from "@/lib/finance/overview";
import { formatUsd, toneOf } from "@/lib/format";
import { setUi, useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";

const FINANCE_TYPES: SelectOption[] = [
  { value: "prop", label: "Prop Firm Finances" },
  { value: "live", label: "Live Trading Finances" },
];

const selectType = (type: string) => setUi({ overviewType: type as FinanceType, overviewAccount: "all", accountFilter: "all" });
const selectAccount = (id: string) => setUi({ overviewAccount: id, accountFilter: "all" });

export function OverviewView() {
  const { period, overviewType: type, overviewAccount } = useUi();
  const { accounts, trades, cash } = useWorkspace();
  const open = useOpen();
  const data = overviewData({ accounts, trades, cash, period, type, accountId: overviewAccount });

  return (
    <div className="axis-overview-clean">
      <PageHeader
        title="Overview"
        description=""
        actions={
          <div className="ov-filter-bar">
            <PeriodSelect label="Overview period" />
            <NativeSelect
              className="ov-account-select"
              aria-label="Overview account"
              value={data.selected}
              options={accountOptions(data.choices, "All accounts")}
              onValueChange={selectAccount}
            />
            <Button onClick={() => open.report(data.scope)}>↓ Portfolio report</Button>
          </div>
        }
      />
      <div className="ov-finance-title">
        <h2 className="ov-finance-heading">
          <NativeSelect className="ov-finance-select" aria-label="Finance type" value={type} options={FINANCE_TYPES} onValueChange={selectType} />
        </h2>
        <Button size="small" disabled={!data.accounts.length} onClick={() => open.financeEntry(data.accounts[0].account.id)}>
          + Entry
        </Button>
      </div>
      {data.accounts.length ? (
        <div className="ov-finance-box">
          {type === "prop" ? (
            <PropCashMetrics cash={data.prop} className="ov-clean-metrics" expensesLabel="Paid prop expenses" />
          ) : (
            <LiveFundingMetrics funding={data.live} className="ov-clean-metrics" />
          )}
        </div>
      ) : (
        <div className="panel info-card">No accounts connected.</div>
      )}
      <div className="ov-trading-heading">
        <h2>Trading performance</h2>
      </div>
      <TradingMetrics stats={data.stats} className="ov-clean-metrics" netLabel="Net P&L" />
      <OverviewCharts data={data} type={type} />
      <div className="lower">
        <div className="panel">
          <PanelHead title="Accounts">
            <ButtonLink size="small" variant="ghost" href="/accounts">
              View all ›
            </ButtonLink>
          </PanelHead>
          <AccountTable rows={data.accounts} onOpen={open.account} />
        </div>
        <div className="panel">
          <PanelHead title="Trading calendar">
            <CalendarModeButtons />
          </PanelHead>
          <ActivityCalendar scope={data.scope} compact />
        </div>
      </div>
      <PageFooter>
        TradeAxis · Interactive design preview. All figures, account records and transactions are synthetic; no broker or Supabase connection.
      </PageFooter>
    </div>
  );
}

function OverviewCharts({ data, type }: { data: OverviewData; type: FinanceType }) {
  const prop = type === "prop";
  const { stats } = data;
  const cashNet = prop ? data.prop.net : data.live.net;
  const usd = <span className="muted">USD</span>;
  return (
    <div className="chart-grid">
      <ChartPanel title="Realized P&L" aside={usd} value={stats.count ? formatUsd(stats.net, true) : "—"} valueTone={toneOf(stats.net)}>
        <CumulativeChart label="Realized P&L chart" points={data.pnlPoints} step={500} area />
      </ChartPanel>
      <ChartPanel
        title={prop ? "Prop cash flow" : "Broker funding"}
        aside={usd}
        value={data.accounts.length ? formatUsd(cashNet, true) : "—"}
        valueTone={toneOf(cashNet)}
        legend={<LegendItem color={prop ? undefined : "green"}>{prop ? "Settled prop cash" : "Net broker funding"}</LegendItem>}
      >
        <CumulativeChart
          label="Cash activity chart"
          points={data.cashPoints}
          step={250}
          color={prop ? "accent" : "positive"}
          dotRadius={3}
          tooltipPrefix={prop ? "Prop " : "Funding "}
        />
      </ChartPanel>
    </div>
  );
}

type AccountRow = OverviewData["accounts"][number];

const ACCOUNT_COLUMNS: Column<AccountRow>[] = [
  { header: "Account", cell: ({ account }) => <><strong>{account.label}</strong><span className="subcell">{account.type} · USD</span></> },
  { header: "Status", cell: ({ account }) => <Badge label={account.status} /> },
  { header: "Equity*", numeric: true, cell: ({ account }) => formatUsd(account.equity) },
  { header: "Net P&L", numeric: true, tone: ({ stats }) => toneOf(stats.net), cell: ({ stats }) => (stats.count ? formatUsd(stats.net, true) : "—") },
];

function AccountTable({ rows, onOpen }: { rows: AccountRow[]; onOpen: (id: string) => void }) {
  return (
    <>
      <DataTable columns={ACCOUNT_COLUMNS} rows={rows} rowKey={(r) => r.account.id} empty="No matching accounts." onOpen={(r) => onOpen(r.account.id)} />
      <div className="px-[15px] py-[9px] text-[10px] text-muted">*Latest illustrative equity snapshot</div>
    </>
  );
}
