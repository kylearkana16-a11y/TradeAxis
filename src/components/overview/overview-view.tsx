"use client";

import { ChevronRight, Download, Plus } from "lucide-react";
import { AccountActions } from "@/components/accounts/account-actions";
import { AccountNotice } from "@/components/accounts/account-notice";
import { ActivityCalendar, CalendarModeButtons } from "@/components/calendar/activity-calendar";
import { UsdAreaChart } from "@/components/charts/area-chart";
import { ChartPanel } from "@/components/charts/chart-panel";
import { DataTable, type Column } from "@/components/common/data-table";
import { accountOptions, PeriodSelect } from "@/components/common/filters";
import { LiveFundingMetrics, PropCashMetrics, TradingMetrics } from "@/components/common/metrics";
import { Badge, PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect, type SelectOption } from "@/components/ui/native-select";
import { isActive } from "@/lib/domain/types";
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
              aria-label="Overview account"
              value={data.selected}
              options={accountOptions(data.choices, "All accounts")}
              onValueChange={selectAccount}
            />
            <Button onClick={() => open.report(data.scope)}>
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
              onValueChange={selectType}
            />
          </h2>
          <Button
            aria-label="Add financial entry"
            disabled={!data.accounts.length}
            onClick={() => open.financeEntry((data.accounts.find((r) => isActive(r.account)) ?? data.accounts[0]).account.id)}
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
        <h2 className="mt-5 mb-3">Trading performance</h2>
        <TradingMetrics stats={data.stats} netLabel="Net P&L" />
      <OverviewCharts data={data} type={type} />
      <AccountNotice className="mt-4" />
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
        <Card>
          <PanelHead title="Accounts">
            <ButtonLink size="small" variant="ghost" href="/accounts">
              View all
              <ChevronRight aria-hidden="true" />
            </ButtonLink>
          </PanelHead>
          <AccountTable rows={data.accounts} onOpen={open.account} />
        </Card>
        <Card>
          <PanelHead title="Trading calendar">
            <CalendarModeButtons />
          </PanelHead>
          <ActivityCalendar scope={data.scope} />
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
    <div className="mt-4 grid gap-4 min-[851px]:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
      <ChartPanel
        title="Realized P&L"
        description="Cumulative, after execution costs"
        value={stats.count ? formatUsd(stats.net, true) : "—"}
        valueTone={toneOf(stats.net)}
      >
        <UsdAreaChart label="Realized P&L chart" series="Net P&L" points={data.pnlPoints} />
      </ChartPanel>
      <ChartPanel
        title={prop ? "Prop cash flow" : "Broker funding"}
        description={prop ? "Cumulative settled prop cash" : "Cumulative net broker funding"}
        value={data.accounts.length ? formatUsd(cashNet, true) : "—"}
        valueTone={toneOf(cashNet)}
      >
        <UsdAreaChart label="Cash activity chart" series={prop ? "Prop cash" : "Funding"} points={data.cashPoints} />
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
  { header: "Actions", numeric: true, cell: ({ account }) => <AccountActions account={account} /> },
];

function AccountTable({ rows, onOpen }: { rows: AccountRow[]; onOpen: (id: string) => void }) {
  return (
    <>
      <DataTable columns={ACCOUNT_COLUMNS} rows={rows} rowKey={(r) => r.account.id} empty="No matching accounts." onOpen={(r) => onOpen(r.account.id)} />
      <div className="px-4 py-3 text-[11px] text-muted-foreground min-[851px]:px-5">*Latest illustrative equity snapshot</div>
    </>
  );
}
