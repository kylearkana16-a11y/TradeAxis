"use client";

import { reportingCurrency } from "@/lib/finance/reporting";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { DataTable } from "@/components/common/data-table";
import { LedgerTable } from "@/components/common/ledger-table";
import { Metric, MetricGrid } from "@/components/common/metrics";
import { PageFooter, PageHeader, PanelHead, SectionTitle, StatLine } from "@/components/common/primitives";
import { TradeTable } from "@/components/common/trade-table";
import { Button, ButtonLink } from "@/components/ui/button";
import { addDays, isValidIsoDate, longDate } from "@/lib/dates";
import { activityFor, type Activity } from "@/lib/finance/activity";
import { accountsInScope, scopeLabel } from "@/lib/finance/scope";
import { tradeStats, winLossText } from "@/lib/finance/trading";
import { formatPercent, formatRatio, formatUsd, toneOf } from "@/lib/format";
import { safeReturnPath } from "@/state/use-open";
import { usePathValue, useQueryState } from "@/state/use-query-state";
import { useUi } from "@/state/ui-store";
import { useTaggedWorkspace, type Workspace } from "@/state/workspace-store";

/** An amount, or an em dash when nothing of that kind was recorded. */
const recorded = (has: boolean, value: number | null, signed = false) => (has ? formatUsd(value, signed) : "—");

export function CalendarDayView({ date: requestedDate }: { date: string }) {
  const [date, setDate] = usePathValue(requestedDate, isValidIsoDate);
  const [params, update] = useQueryState();
  const { environment } = useUi("environment");
  const { workspace, strategy } = useTaggedWorkspace(params.get("strategy"));
  const { accounts, hydrated } = workspace;
  const requested = params.get("scope") ?? "all";
  const known = ["all", "prop", "live"].includes(requested) || accounts.some((a) => a.id === requested);
  // Owner-added accounts are known only after browser storage has loaded.
  if (!known && !hydrated) return null;
  const scope = known ? requested : "all";
  const activity = activityFor(date, scope, workspace, environment);
  const stats = tradeStats(activity.trades);
  const ofType = (type: "prop" | "live") => activityFor(date, type, { ...workspace, trades: activity.trades }, environment);

  // Replaces the history entry, so the browser's Back button also returns to the calendar.
  const moveDate = (delta: number) => setDate((current) => addDays(current, delta));

  return (
    <>
      <ButtonLink size="small" className="back-button" href={safeReturnPath(params.get("from"), "/calendar")}>
        <Glyph char="‹" /> Back to calendar
      </ButtonLink>
      <PageHeader
        title={longDate(date)}
        description={`Daily overview · ${scopeLabel(accounts, scope)}${strategy ? ` · ${strategy} trades` : ""} · Asia/Manila`}
        actions={
          <div className="date-nav">
            <Button aria-label="Previous date" onClick={() => moveDate(-1)}>
              <Glyph char="‹" /> Previous
            </Button>
            <Button aria-label="Next date" onClick={() => moveDate(1)}>
              Next <Glyph char="›" />
            </Button>
          </div>
        }
      />
      <SectionTitle title="Trading performance">
        <small>{`Closed trades · ${reportingCurrency()}`}</small>
      </SectionTitle>
      <MetricGrid className="day-stat-grid">
        <Metric
          label="Net realized P&L"
          value={recorded(stats.count > 0, stats.net, true)}
          hint={stats.count ? "After execution costs" : "No trades recorded"}
          tone={toneOf(stats.net)}
        />
        <Metric label="Closed trades" value={stats.count} hint={winLossText(stats)} context={`${stats.wins}W · ${stats.losses}L · ${stats.breakEven}BE`} />
        <Metric label="Win rate" value={formatPercent(stats.winRate)} hint="Includes break-even trades" />
        <Metric label="Profit factor" value={formatRatio(stats.profitFactor)} hint="Closed trades only" />
      </MetricGrid>
      <DaySummary activity={activity} fees={stats.fees} prop={ofType("prop")} live={ofType("live")} />
      <AccountBreakdown workspace={workspace} date={date} scope={scope} onSelect={(id) => update({ scope: id })} />
      <Card className="panel page-panel">
        <PanelHead title="Closed trade history" description="Open a trade to inspect its execution, journal notes and screenshots." />
        <TradeTable trades={activity.trades} />
      </Card>
      <FinancialActivity activity={activity} />
      <PageFooter>TradeAxis · Daily sample records.</PageFooter>
    </>
  );
}

/** `prop` and `live` split the day's scoped trades by account type. */
function DaySummary({ activity, fees, prop, live }: { activity: Activity; fees: number | null; prop: Activity; live: Activity }) {
  const { has } = activity;
  return (
    <div className="cash-separated">
      <Card className="panel info-card">
        <h2>Trading by account type</h2>
        <StatLine label="Prop firm P&L" value={recorded(prop.trades.length > 0, prop.net, true)} />
        <StatLine label="Personal live P&L" value={recorded(live.trades.length > 0, live.net, true)} />
        <StatLine label="Execution costs" value={recorded(activity.trades.length > 0, fees)} />
      </Card>
      <Card className="panel info-card">
        <h2>Daily cash activity</h2>
        <StatLine label="Settled prop cash" value={recorded(has.prop, activity.prop.net, true)} />
        <StatLine label="Personal transfers" value={recorded(has.transfers, activity.live.net, true)} />
        <StatLine label="Live account expenses" value={recorded(has.liveExpenses, activity.live.expenses)} />
        <StatLine label="General overhead" value={recorded(has.overhead, activity.overhead)} />
        <StatLine label="Pending payouts (excluded)" value={recorded(activity.prop.pending > 0, activity.prop.pending)} />
      </Card>
    </div>
  );
}

function AccountBreakdown({ workspace, date, scope, onSelect }: { workspace: Workspace; date: string; scope: string; onSelect: (accountId: string) => void }) {
  const { environment } = useUi("environment");
  const rows = accountsInScope(workspace.accounts, scope, environment)
    .map((account) => ({ account, day: activityFor(date, account.id, workspace) }))
    .filter(({ day }) => day.trades.length > 0 || day.cash.length > 0);
  return (
    <Card className="panel page-panel">
      <PanelHead title="Daily account breakdown" />
      <DataTable
        rows={rows}
        rowKey={(r) => r.account.id}
        empty="No account activity recorded for this date."
        columns={[
          {
            header: "Account",
            cell: ({ account }) => <><strong>{account.label}</strong><span className="subcell">{`${account.platform} #${account.login}`}</span></>,
          },
          { header: "Type", cell: (r) => r.account.type },
          { header: "Closed trades", cell: (r) => r.day.trades.length },
          {
            header: "Realized P&L",
            numeric: true,
            tone: (r) => toneOf(r.day.net),
            cell: (r) => recorded(r.day.trades.length > 0, r.day.net, true),
          },
          {
            header: "Settled prop cash",
            numeric: true,
            tone: (r) => toneOf(r.day.prop.net),
            cell: (r) => recorded(r.day.has.prop, r.day.prop.net, true),
          },
          {
            header: "",
            cell: ({ account }) => (
              <Button size="small" aria-label={`View day for ${account.label}`} onClick={() => onSelect(account.id)}>
                View day <Glyph char="›" />
              </Button>
            ),
          },
        ]}
      />
    </Card>
  );
}

function FinancialActivity({ activity: { prop, cash } }: { activity: Activity }) {
  return (
    <>
      <SectionTitle title="Financial activity">
        <small>Not added to trading P&L</small>
      </SectionTitle>
      <MetricGrid className="day-stat-grid">
        <Metric label="Paid prop expenses" value={formatUsd(prop.expenses)} hint="Settled costs" />
        <Metric label="Received payouts" value={formatUsd(prop.payouts)} hint="Received cash" tone={toneOf(prop.payouts)} />
        <Metric label="Received refunds" value={formatUsd(prop.refunds)} hint="Refunds" />
        <Metric label="Net settled prop cash" value={formatUsd(prop.net, true)} hint="Payouts + refunds − expenses" tone={toneOf(prop.net)} />
      </MetricGrid>
      <Card className="panel page-panel">
        <PanelHead title="Daily cash records" />
        <LedgerTable records={cash} />
      </Card>
    </>
  );
}
