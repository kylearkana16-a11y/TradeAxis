"use client";

import { ChevronRight, Download, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { ActivityCalendar, CalendarModeButtons } from "@/components/calendar/activity-calendar";
import { UsdAreaChart } from "@/components/charts/area-chart";
import { DataTable, type Column } from "@/components/common/data-table";
import { accountOptions, PeriodSelect } from "@/components/common/filters";
import { LiveFundingMetrics, MetricCards, PropCashMetrics, TradingMetrics } from "@/components/common/metrics";
import { Badge, PageFooter, PageHeader } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect, type SelectOption } from "@/components/ui/native-select";
import { overviewData, type FinanceType, type OverviewData } from "@/lib/finance/overview";
import { formatUsd, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";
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
            <PeriodSelect styled label="Overview period" />
            <NativeSelect
              styled
              aria-label="Overview account"
              value={data.selected}
              options={accountOptions(data.choices, "All accounts")}
              onValueChange={selectAccount}
            />
            <Button variant="outline" size="sm" className="min-h-[34px]" onClick={() => open.report(data.scope)}>
              <Download aria-hidden="true" />
              Portfolio report
            </Button>
          </div>
        }
      />
      <MetricCards>
        <div className="mb-2.5 flex items-center justify-between gap-3">
          <h2>
            <NativeSelect
              styled
              className="text-[13px] font-bold"
              aria-label="Finance type"
              value={type}
              options={FINANCE_TYPES}
              onValueChange={selectType}
            />
          </h2>
          <Button
            variant="outline"
            size="sm"
            aria-label="Add financial entry"
            disabled={!data.accounts.length}
            onClick={() => open.financeEntry(data.accounts[0].account.id)}
          >
            <Plus aria-hidden="true" />
            Entry
          </Button>
        </div>
        {data.accounts.length ? (
          <div className="ov-finance-box m-0">
            {type === "prop" ? <PropCashMetrics cash={data.prop} expensesLabel="Paid prop expenses" /> : <LiveFundingMetrics funding={data.live} />}
          </div>
        ) : (
          <Card className="p-4 text-muted-foreground">No accounts connected.</Card>
        )}
        <h2 className="mt-4 mb-2.5">Trading performance</h2>
        <TradingMetrics stats={data.stats} netLabel="Net P&L" />
      </MetricCards>
      <OverviewCharts data={data} type={type} />
      <div className="mt-3 grid gap-3 min-[1201px]:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="self-center">Accounts</CardTitle>
            <CardAction className="row-span-1">
              <ButtonLink size="sm" variant="ghost" href="/accounts">
                View all
                <ChevronRight aria-hidden="true" />
              </ButtonLink>
            </CardAction>
          </CardHeader>
          <AccountTable rows={data.accounts} onOpen={open.account} />
        </Card>
        <Card>
          <CardHeader className="border-b border-border max-[400px]:grid-cols-1!">
            <CardTitle className="self-center">Trading calendar</CardTitle>
            <CardAction className="row-span-1 max-[400px]:col-start-1 max-[400px]:row-start-2 max-[400px]:mt-1 max-[400px]:justify-self-start">
              <CalendarModeButtons />
            </CardAction>
          </CardHeader>
          <ActivityCalendar scope={data.scope} compact />
        </Card>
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
  return (
    <div className="mt-3 grid gap-3 min-[851px]:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
      <ChartCard
        title="Realized P&L"
        description="Cumulative, after execution costs"
        value={stats.count ? formatUsd(stats.net, true) : "—"}
        tone={toneOf(stats.net)}
      >
        <UsdAreaChart label="Realized P&L chart" series="Net P&L" points={data.pnlPoints} />
      </ChartCard>
      <ChartCard
        title={prop ? "Prop cash flow" : "Broker funding"}
        description={prop ? "Cumulative settled prop cash" : "Cumulative net broker funding"}
        value={data.accounts.length ? formatUsd(cashNet, true) : "—"}
        tone={toneOf(cashNet)}
      >
        <UsdAreaChart label="Cash activity chart" series={prop ? "Prop cash" : "Funding"} points={data.cashPoints} />
      </ChartCard>
    </div>
  );
}

interface ChartCardProps {
  title: string;
  description: string;
  value: string;
  tone: string;
  children: ReactNode;
}

function ChartCard({ title, description, value, tone, children }: ChartCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction className="self-start text-[11px] text-muted-foreground">USD</CardAction>
      </CardHeader>
      <CardContent className="chart-summary pb-1.5">
        <strong className={cn("text-[23px] leading-tight font-bold tabular-nums", tone)}>{value}</strong>
      </CardContent>
      <CardContent className="px-2 pb-3">{children}</CardContent>
    </Card>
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
