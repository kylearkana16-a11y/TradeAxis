"use client";

import { accountCurrency } from "@/lib/finance/fx";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useState, type ReactNode } from "react";
import { ActivityCalendar, CalendarModeButtons } from "@/components/calendar/activity-calendar";
import { ACCOUNT_MONTHLY, MonthlyChart } from "@/components/charts/monthly-chart";
import { GoalsSection } from "@/components/analytics/goals-section";
import { DataTable } from "@/components/common/data-table";
import { PageFilters } from "@/components/common/filters";
import { FirmIcon } from "@/components/common/firm-icon";
import { LedgerTable } from "@/components/common/ledger-table";
import { LiveFundingMetrics, Metric, MetricGrid } from "@/components/common/metrics";
import { Badge, DetailPair, Notice, PageFooter, PageHeader, PanelHead, Tabs } from "@/components/common/primitives";
import { PeriodPerformance } from "@/components/common/period-performance";
import { TradeActivity } from "@/components/common/trade-explorer";
import { TradeTable } from "@/components/common/trade-table";
import { Button, ButtonLink } from "@/components/ui/button";
import { isProp, type Account, type Trade } from "@/lib/domain/types";
import { syncTime } from "@/lib/connector/state";
import { syncSecond } from "@/lib/connector/live-format";
import { LiveBroker } from "./live-broker";
import { CaptureSettings } from "./capture-settings";
import { Mt5ConnectDialog } from "./connect-mt5";
import { canConnect, ConnectorActions } from "./mt5-connect";
import { connectionLabel, isDemo } from "@/lib/accounts/environment";
import { PERSONAL } from "@/lib/mode";
import { accountData, type AccountData } from "@/lib/finance/account";
import { currentValueText } from "@/lib/finance/current-value";
import { byDateDesc, monthsDesc, tradeStats } from "@/lib/finance/trading";
import { formatPercent, formatRatio, formatUsd, toneOf } from "@/lib/format";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { oneOf, useQueryState } from "@/state/use-query-state";
import { useLiveAccount, useSync } from "@/state/live-store";
import { useWorkspace } from "@/state/workspace-store";
import { AccountPerformance } from "./account-performance";
import { AccountStrategies } from "./account-strategies";
import { DemoBadge } from "./demo-badge";

const TABS = [
  ["overview", "Overview"],
  ["history", "Trade history"],
  ["monthly", "Monthly analysis"],
  ["cash", "Account cash & costs"],
  ["goals", "Goals"],
  ["connection", "Connection"],
] as const;
type Tab = (typeof TABS)[number][0];
const TAB_IDS = TABS.map(([id]) => id);

export function AccountDetailView({ accountId }: { accountId: string }) {
  const { period } = useUi("period");
  const { accounts, trades, cash, hydrated, accountsStatus } = useWorkspace();
  const [params, update] = useQueryState();
  const account = accounts.find((a) => a.id === accountId);

  if (!account) {
    // Owner-added accounts are known only after browser storage has loaded. An unread personal workspace is not proof of absence.
    if (!hydrated || accountsStatus !== "ready") return null;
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
  const setTab = (next: Tab) => update({ tab: next === "overview" ? null : next, connect: null });
  // ?tab=connection&connect=1 opens the pairing panel for this saved account (a linkable path; never creates an account).
  const connectOpen = PERSONAL && tab === "connection" && params.get("connect") === "1";
  const setConnectOpen = (open: boolean) => update({ tab: "connection", connect: open ? "1" : null });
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
              <span>{accountCurrency(account)}</span>
              <Badge label={account.status} />
              {account.archivedAt && <Badge label="Archived" tone="neutral" />}
              <DemoBadge account={account} />
            </div>
          </div>
        </div>
        <PageFilters trades={data.trades} withAccount={false} fileName={PERSONAL ? `tradeaxis-${account.id}-trades.csv` : `axis-${account.id}-sample-trades.csv`} />
      </div>
      {PERSONAL ? (
        <ConnectionNotice account={account} onConnect={tab === "connection" ? undefined : () => setConnectOpen(true)} />
      ) : (
        <Notice>
          <b>Read-only preview</b> Sample account data.{" "}
          {account.observedAt ? `As of ${account.observedAt} · not live.` : "No current snapshot available."}
        </Notice>
      )}
      {tab !== "cash" && actions}
      <AccountSummary account={account} data={data} />
      <Tabs label="Account sections" variant="underline" items={TABS} value={tab} onChange={setTab} />
      {tab === "overview" && <OverviewTab data={data} onShowHistory={() => setTab("history")} />}
      {tab === "history" && (
        <TradeActivity
          id={`account-${account.id}`}
          title="Closed trade history"
          trades={data.trades}
          aside={<Badge label={`${data.stats.count} ${PERSONAL ? "saved" : "sample"} trades`} tone="neutral" />}
        />
      )}
      {tab === "monthly" && <MonthlyPerformance account={account} trades={data.allTrades} />}
      {tab === "cash" && <CashTab data={data} actions={actions} />}
      {tab === "goals" && <GoalsSection accountId={account.id} />}
      {tab === "connection" && <ConnectionTab account={account} connectOpen={connectOpen} onConnectOpen={setConnectOpen} />}
      <PageFooter>TradeAxis · All account data is synthetic. No live integration.</PageFooter>
    </>
  );
}

/** The saved account's real connection state. Nothing here comes from the broker until a synchronization succeeds. */
function ConnectionNotice({ account: saved, onConnect }: { account: Account; onConnect?: () => void }) {
  const sync = useSync(saved);
  const account = sync ? { ...saved, connection: { ...saved.connection!, sync } } : saved;
  return (
    <Notice>
      <b>{connectionLabel(account).label}</b>{" "}
      {connectionLabel(account).synced
        ? connectionLabel(account).current === false
          ? `Last synchronized ${syncTime(connectionLabel(account).at ?? null)}. These figures are not current until the connector reports again.`
          : "Balance and equity come from the broker's latest snapshot."
        : account.observedAt
          ? "Balance, equity and margin come from the latest imported MT5 report, not a live connection."
          : "Nothing is synchronized from the broker. Balance and equity stay unavailable until a real synchronization or a report import."}
      {canConnect(account) && onConnect && (
        <>
          {" "}
          <Button size="small" variant="primary" onClick={onConnect}>
            Connect MT5
          </Button>
        </>
      )}
    </Notice>
  );
}

/** P2J-R1-R: balance, equity and floating P&L of the newest live message (else the saved snapshot). Only these cards re-render with it. */
function AccountSummary({ account: saved, data }: { account: Account; data: AccountData }) {
  const { book, reportingCurrency } = useWorkspace();
  const account = useLiveAccount(saved);
  const floating = account === saved ? data.floating : (account.floating ?? null);
  // P2I-R2: an imported MT5 report is a dated broker snapshot, never a live value.
  const current = (value: number | null | undefined, signed = false) => currentValueText(value, account, book, reportingCurrency, signed);
  const snapshotContext = !account.observedAt ? "No broker snapshot"
    : account === saved ? `Snapshot ${account.observedAt.slice(0, 16).replace("T", " ")} UTC` : `Received ${syncSecond(account.observedAt)}`;
  return (
    <MetricGrid className="account-summary">
      <Metric label="Balance" value={current(account.balance)} hint="Latest account balance" context={snapshotContext} />
      <Metric
        label="Equity"
        value={current(account.equity)}
        hint="Latest account equity"
        context={account.margin != null ? `Margin ${current(account.margin)}` : snapshotContext}
      />
      <Metric
        label="Floating P&L"
        value={current(floating, true)}
        hint="Open positions' profit as the broker reported it"
        context={floating === null ? "Not reported by the broker" : PERSONAL && account.observedAt ? `Reported ${syncSecond(account.observedAt)}` : "Reported by the broker"}
        tone={toneOf(floating)}
      />
      <Metric label="Realized net P&L" value={formatUsd(data.stats.net, true)} hint="Selected period · net costs" context="Selected period, after costs" tone={toneOf(data.stats.net)} />
    </MetricGrid>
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
      <PeriodPerformance query={{ scope: data.account.id }} />
      <MonthlyPerformance account={data.account} trades={data.allTrades} />
      <AccountStrategies data={data} />
      <Card className="panel page-panel">
        <PanelHead title="Account calendar" description="Only this account’s recorded trades and cash activity. Select any date for its daily overview.">
          {!isDemo(data.account) && <CalendarModeButtons />}
        </PanelHead>
        <ActivityCalendar scope={data.account.id} tradingOnly={isDemo(data.account)} />
      </Card>
      {/* P2J-R: the connector's live picture follows the account calendar; nothing above it moves when it loads or refreshes. */}
      {PERSONAL && data.account.connection?.sync && <LiveBroker account={data.account} />}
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

/** Always covers every month, whatever period is selected. The chart and the table count the same trades. */
function MonthlyPerformance({ account, trades }: { account: Account; trades: readonly Trade[] }) {
  const rows = monthsDesc(trades).map((month) => ({ month, stats: tradeStats(trades.filter((t) => t.date.startsWith(month))) }));
  return (
    <MonthlyChart title="Monthly performance" className="panel page-panel" scope={account.id} type={isProp(account) ? "prop" : "live"} metrics={ACCOUNT_MONTHLY}>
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
    </MonthlyChart>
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

function ConnectionTab({ account, connectOpen, onConnectOpen }: { account: Account; connectOpen: boolean; onConnectOpen: (open: boolean) => void }) {
  const [message, setMessage] = useState("");
  const sync = account.connection?.sync;
  const text = !PERSONAL
    ? "This sample account is not connected. Connection identity and broker/server support must be verified before sync."
    : sync?.state === "disconnected"
      ? "Disconnected. Synchronized records stay. Connect MT5 again to resume synchronization for this same account."
      : canConnect(account)
        ? "Not connected. Connect MT5 pairs the read-only connector with this saved account. No password is stored and no new account is created."
        : "Synchronized through the read-only MT5 connector. No password is stored.";
  return (
    <>
      <Card className="panel info-card">
        <h2>MT5 connection</h2>
        <p>{text}</p>
        <DetailPair label="Provider" value={account.broker} />
        <DetailPair label="Trading login" value={account.login} />
        <DetailPair label="Server" value={account.server} />
        <DetailPair label="Platform" value={account.platform} />
        <DetailPair label={PERSONAL ? "Setup" : "Permission model"} value={PERSONAL ? (canConnect(account) ? "Manual" : "MT5 connector (read-only)") : "Read-only"} />
        <DetailPair label="Sync state" value={<Badge label={connectionLabel(account).label} tone="neutral" />} />
        <div role="status">{message && <Notice>{message}</Notice>}</div>
        <div className="financial-actions" style={{ marginTop: 15 }}>
          {PERSONAL && canConnect(account) && !connectOpen && (
            <Button variant="primary" onClick={() => onConnectOpen(true)}>
              Connect MT5
            </Button>
          )}
          {PERSONAL && <ConnectorActions account={account} onMessage={setMessage} />}
          <ButtonLink variant={PERSONAL ? "default" : "primary"} href="/accounts/connections">
            Manage connections <Glyph char="›" />
          </ButtonLink>
        </div>
      </Card>
      {connectOpen && <Mt5ConnectDialog account={account} onClose={() => onConnectOpen(false)} />}
      {PERSONAL && <CaptureSettings account={account} />}
    </>
  );
}
