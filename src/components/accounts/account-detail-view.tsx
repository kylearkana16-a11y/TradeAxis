"use client";

import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import type { ReactNode } from "react";
import { ActivityCalendar, CalendarModeButtons } from "@/components/calendar/activity-calendar";
import { DataTable } from "@/components/common/data-table";
import { PageFilters } from "@/components/common/filters";
import { FirmIcon } from "@/components/common/firm-icon";
import { LedgerTable } from "@/components/common/ledger-table";
import { LiveFundingMetrics, Metric, MetricGrid } from "@/components/common/metrics";
import { Badge, DetailPair, Notice, PageFooter, PageHeader, PanelHead, Tabs } from "@/components/common/primitives";
import { TradeTable } from "@/components/common/trade-table";
import { Button, ButtonLink } from "@/components/ui/button";
import { isProp, type Account, type Trade } from "@/lib/domain/types";
import { accountData, type AccountData } from "@/lib/finance/account";
import { byDateDesc, monthsDesc, tradeStats } from "@/lib/finance/trading";
import { formatPercent, formatRatio, formatUsd, toneOf } from "@/lib/format";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { oneOf, useQueryState } from "@/state/use-query-state";
import { useWorkspace } from "@/state/workspace-store";
import { AccountPerformance } from "./account-performance";
import { AccountStrategies } from "./account-strategies";

const TABS = [
  ["overview", "Overview"],
  ["history", "Trade history"],
  ["positions", "Open positions"],
  ["monthly", "Monthly analysis"],
  ["cash", "Account cash & costs"],
  ["connection", "Connection"],
] as const;
type Tab = (typeof TABS)[number][0];
const TAB_IDS = TABS.map(([id]) => id);

export function AccountDetailView({ accountId }: { accountId: string }) {
  const { period } = useUi();
  const { accounts, trades, cash, hydrated } = useWorkspace();
  const [params, update] = useQueryState();
  const account = accounts.find((a) => a.id === accountId);

  if (!account) {
    // Owner-added accounts are known only after browser storage has loaded.
    if (!hydrated) return null;
    return (
      <PageHeader
        title="Account not found"
        description="This account does not exist."
        actions={<ButtonLink href="/accounts">Back to Accounts</ButtonLink>}
      />
    );
  }

  const data = accountData(account, { trades, cash, period });
  const tab = oneOf(params.get("tab"), TAB_IDS, "overview");
  const setTab = (next: Tab) => update({ tab: next === "overview" ? null : next });
  const actions = <FinancialActions account={account} onShowFinances={() => setTab("cash")} />;

  return (
    <>
      <ButtonLink size="small" className="back-button" href="/accounts">
        <Glyph char="‹" /> All accounts
      </ButtonLink>
      <div className="heading">
        <div className="acct-overview-top">
          <FirmIcon account={account} />
          <div>
            <h1>{account.label}</h1>
            <div className="account-meta">
              <span>{account.name}</span>
              <span>{`${account.platform} · #${account.login}`}</span>
              <span>USD</span>
              <Badge label={account.status} />
              {account.archivedAt && <Badge label="Archived" tone="neutral" />}
            </div>
          </div>
        </div>
        <PageFilters trades={data.trades} withAccount={false} fileName={`axis-${account.id}-sample-trades.csv`} />
      </div>
      <Notice>
        <b>Read-only preview</b> Sample account data.{" "}
        {account.observedAt ? `As of ${account.observedAt} · not live.` : "No current snapshot available."}
      </Notice>
      {tab !== "cash" && actions}
      <MetricGrid className="account-summary">
        <Metric label="Balance" value={formatUsd(account.balance)} hint="Latest account balance" context="Latest snapshot" />
        <Metric label="Equity" value={formatUsd(account.equity)} hint="Latest account equity" context="Latest snapshot" />
        <Metric label="Floating P&L" value={formatUsd(data.floating, true)} hint="Equity minus balance" context="Equity minus balance" tone={toneOf(data.floating)} />
        <Metric label="Realized net P&L" value={formatUsd(data.stats.net, true)} hint="Selected period · net costs" context="Selected period, after costs" tone={toneOf(data.stats.net)} />
      </MetricGrid>
      <Tabs label="Account sections" variant="underline" items={TABS} value={tab} onChange={setTab} />
      {tab === "overview" && <OverviewTab data={data} onShowHistory={() => setTab("history")} />}
      {tab === "history" && (
        <Card className="panel">
          <PanelHead title="Closed trade history">
            <Badge label={`${data.stats.count} sample trades`} tone="neutral" />
          </PanelHead>
          <TradeTable trades={data.trades} />
        </Card>
      )}
      {tab === "positions" && (
        <Card className="panel info-card">
          <h2>Open positions</h2>
          <p>
            Position data has not been supplied for this preview. Live positions, volume, entry price, stop loss, take profit and floating P&L
            will require a connected read-only account.
          </p>
        </Card>
      )}
      {tab === "monthly" && <MonthlyPerformance trades={data.allTrades} />}
      {tab === "cash" && <CashTab data={data} actions={actions} />}
      {tab === "connection" && <ConnectionTab account={account} />}
      <PageFooter>TradeAxis · All account data is synthetic. No live integration.</PageFooter>
    </>
  );
}

function FinancialActions({ account, onShowFinances }: { account: Account; onShowFinances: () => void }) {
  const open = useOpen();
  return (
    <div className="financial-actions" style={{ margin: "0 0 14px" }}>
      {!account.archivedAt && (
        <Button variant="primary" onClick={() => open.financeEntry(account.id)}>
          <Glyph char="+" /> Financial record
        </Button>
      )}
      <Button onClick={onShowFinances}>Account finances</Button>
    </div>
  );
}

function OverviewTab({ data, onShowHistory }: { data: AccountData; onShowHistory: () => void }) {
  return (
    <>
      <AccountPerformance data={data} />
      <MonthlyPerformance trades={data.allTrades} />
      <AccountStrategies data={data} />
      <Card className="panel page-panel">
        <PanelHead title="Account calendar" description="Only this account’s recorded trades and cash activity. Select any date for its daily overview.">
          <CalendarModeButtons />
        </PanelHead>
        <ActivityCalendar scope={data.account.id} />
      </Card>
      <Card className="panel page-panel">
        <PanelHead title="Recent closed trades" description="Click a trade to inspect its recorded result.">
          <Button size="small" onClick={onShowHistory}>
            Full history <Glyph char="›" />
          </Button>
        </PanelHead>
        <TradeTable trades={byDateDesc(data.trades).slice(0, 6)} />
      </Card>
    </>
  );
}

/** Always covers every month, whatever period is selected. */
function MonthlyPerformance({ trades }: { trades: readonly Trade[] }) {
  const rows = monthsDesc(trades).map((month) => ({ month, stats: tradeStats(trades.filter((t) => t.date.startsWith(month))) }));
  return (
    <Card className="panel page-panel">
      <PanelHead title="Monthly performance" description="All sample months · realized USD" />
      <DataTable
        rows={rows}
        rowKey={(r) => r.month}
        empty="No closed trades."
        columns={[
          { header: "Month", cell: (r) => r.month },
          { header: "Trades", cell: (r) => r.stats.count },
          { header: "Win rate", cell: (r) => formatPercent(r.stats.winRate) },
          { header: "Profit factor", cell: (r) => formatRatio(r.stats.profitFactor) },
          { header: "Net P&L", numeric: true, tone: (r) => toneOf(r.stats.net), cell: (r) => formatUsd(r.stats.net, true) },
        ]}
      />
    </Card>
  );
}

function CashTab({ data: { account, cash, prop, live }, actions }: { data: AccountData; actions: ReactNode }) {
  return (
    <>
      {actions}
      {isProp(account) ? (
        <MetricGrid className="v7-metrics">
          <Metric label="Paid prop expenses" value={formatUsd(prop.expenses)} hint="Actual paid fees" context="Settled costs" />
          <Metric label="Received payouts" value={formatUsd(prop.payouts)} hint="Settled cash" tone={toneOf(prop.payouts)} context={`${formatUsd(prop.pending)} pending, excluded`} />
          <Metric label="Net prop cash" value={formatUsd(prop.net, true)} hint={`${formatUsd(prop.refunds)} refunds`} tone={toneOf(prop.net)} context={`${formatUsd(prop.refunds)} in refunds`} />
          <Metric label="Prop ROI" value={formatPercent(prop.roi)} hint={`${formatUsd(prop.pending)} pending, excluded`} tone={toneOf(prop.roi)} context="Return on paid expenses" />
        </MetricGrid>
      ) : (
        <LiveFundingMetrics funding={live} className="v7-metrics" broker />
      )}
      <Card className="panel page-panel">
        <PanelHead title="Account financial records" />
        <LedgerTable records={cash} showAccount={false} />
      </Card>
    </>
  );
}

function ConnectionTab({ account }: { account: Account }) {
  return (
    <Card className="panel info-card">
      <h2>MT5 connection</h2>
      <p>This sample account is not connected. Connection identity and broker/server support must be verified before sync.</p>
      <DetailPair label="Provider" value={account.broker} />
      <DetailPair label="Trading login" value={account.login} />
      <DetailPair label="Server" value={account.server} />
      <DetailPair label="Platform" value={account.platform} />
      <DetailPair label="Permission model" value="Read-only" />
      <DetailPair label="Sync state" value={<Badge label="Not connected" tone="neutral" />} />
      <ButtonLink variant="primary" style={{ marginTop: 15 }} href="/accounts/connections">
        Manage connections <Glyph char="›" />
      </ButtonLink>
    </Card>
  );
}
