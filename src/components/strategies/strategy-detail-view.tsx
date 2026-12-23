"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useEffect, useState, type ReactNode } from "react";
import { ChartPanel, LegendItem } from "@/components/charts/chart-panel";
import { MonthlyChart, STRATEGY_MONTHLY } from "@/components/charts/monthly-chart";
import { UsdAreaChart } from "@/components/charts/area-chart";
import { DataTable } from "@/components/common/data-table";
import { accountOptions, EnvironmentSelect, PeriodSelect } from "@/components/common/filters";
import { TradingMetrics } from "@/components/common/metrics";
import { PerformanceTable } from "@/components/common/performance-table";
import { Badge, Notice, PageHeader, PanelHead, Tabs } from "@/components/common/primitives";
import { TradeStatistics } from "@/components/common/trade-statistics";
import { TradeTable } from "@/components/common/trade-table";
import { Button, ButtonLink } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { isValidIsoDate } from "@/lib/dates";
import type { Account, Trade } from "@/lib/domain/types";
import { byInstrument, byMonth } from "@/lib/finance/analytics";
import { isAssigned, relevantAccounts, taggedTrades } from "@/lib/finance/attribution";
import { accountChoices, accountsInScope, forAccounts, inPeriod, mixesEnvironments } from "@/lib/finance/scope";
import { byDateDesc, cumulativeByDate, tradeStats } from "@/lib/finance/trading";
import { formatPercent, formatRatio, formatUsd, toneOf } from "@/lib/format";
import { useIntent, useNavigate } from "@/state/navigation";
import { setUi, useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { oneOf, useQueryState } from "@/state/use-query-state";
import { useWorkspace } from "@/state/workspace-store";
import { SimulatedNotice } from "@/components/common/simulated-notice";
import { isDemo } from "@/lib/accounts/environment";
import { StrategyCalendar } from "./strategy-calendar";
import { StrategyForm } from "./strategy-form";
import { StrategyFooter, StrategyIcon } from "./strategy-parts";
import { StrategyRules } from "./strategy-rules";

const TABS = [
  ["overview", "Overview"],
  ["calendar", "Calendar"],
  ["journal", "Trade history"],
  ["rules", "Strategy rules"],
] as const;
const TAB_IDS = TABS.map(([id]) => id);
const SCOPES = ["all", "prop", "live"] as const;

function StrategyMetrics({ trades }: { trades: readonly Trade[] }) {
  return <TradingMetrics className="strategy-stat-bar" netLabel="Strategy net P&L" stats={tradeStats(trades)} />;
}

/** Full-page strategy results. Account, scope, tab and day live in the URL. */
export function StrategyDetailView({ strategyId }: { strategyId: string }) {
  const navigate = useNavigate();
  const intent = useIntent();
  const open = useOpen();
  const { period, strategyNotice, environment } = useUi("period", "strategyNotice", "environment");
  const workspace = useWorkspace();
  const [params, update] = useQueryState();
  const [editing, setEditing] = useState(false);
  const strategy = workspace.strategies.find((s) => s.id === strategyId);

  if (!strategy) {
    // Owner-created strategies are known only after browser storage has loaded.
    if (!workspace.hydrated) return null;
    return (
      <PageHeader
        title="Strategy not found"
        description="This strategy does not exist."
        actions={<ButtonLink href="/strategies">Back to Strategies</ButtonLink>}
      />
    );
  }

  const scope = oneOf(params.get("scope"), SCOPES, "all");
  const tab = oneOf(params.get("tab"), TAB_IDS, "overview");
  const choices = accountChoices(relevantAccounts(strategyId, workspace), scope);
  const accountId = oneOf(params.get("account"), choices.map((a) => a.id), "all");
  const shown = accountsInScope(choices, accountId, environment);
  const allTrades = forAccounts(taggedTrades(workspace.trades, strategyId), shown);
  const trades = inPeriod(allTrades, period);

  const hrefForDay = (date: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (date) next.set("date", date);
    else next.delete("date");
    const query = next.toString();
    return `/strategies/${strategyId}${query ? `?${query}` : ""}`;
  };
  const date = params.get("date");
  if (date && isValidIsoDate(date)) {
    return <StrategyDay name={strategy.name} date={date} trades={allTrades.filter((t) => t.date === date)} backHref={hrefForDay(null)} />;
  }

  const setAccount = (id: string) => update({ account: id === "all" ? null : id });
  const calendar = <StrategyCalendar trades={allTrades} onOpenDay={(day) => navigate?.(hrefForDay(day))} dayIntent={(day) => intent(() => hrefForDay(day))} />;

  return (
    <>
      <ButtonLink size="small" className="strat-back" href="/strategies">
        <Glyph char="‹" /> All strategies
      </ButtonLink>
      <div className="heading">
        <div className="strategy-detail-header">
          <StrategyIcon name={strategy.name} />
          <div>
            <h1>{strategy.name}</h1>
            <div className="muted">{strategy.description || "Trading strategy"}</div>
          </div>
        </div>
        <Button
          size="small"
          onClick={() => {
            setUi({ strategyNotice: null });
            setEditing(true);
          }}
        >
          Edit strategy
        </Button>
      </div>
      <div className="strategy-account-filter">
        <EnvironmentSelect label="Strategy environment" />
        <PeriodSelect label="Strategy reporting period" />
        <NativeSelect
          aria-label="Strategy account type"
          value={scope}
          options={[
            { value: "all", label: "All accounts" },
            { value: "prop", label: "Prop firm accounts" },
            { value: "live", label: "Live trading accounts" },
          ]}
          onValueChange={(v) => update({ scope: v === "all" ? null : v, account: null })}
        />
        <NativeSelect
          aria-label="Strategy specific account"
          value={accountId}
          options={accountOptions(choices, "All assigned / historical accounts")}
          onValueChange={setAccount}
        />
        <Button onClick={() => open.report(accountId === "all" ? scope : accountId, strategyId)}><Glyph char="↓" /> Portfolio report</Button>
      </div>
      <SimulatedNotice simulated={shown.some(isDemo)} mixed={mixesEnvironments(shown)} />
      {strategyNotice?.strategyId === strategyId && (
        <Notice className="page-panel">
          <span role="status">{strategyNotice.text}</span>
        </Notice>
      )}
      {editing && (
        <StrategyForm
          strategy={strategy}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            // Show the whole strategy again, as assignments may have changed.
            update({ scope: null, account: null, tab: null });
          }}
        />
      )}
      <Tabs
        label="Strategy sections"
        variant="underline"
        items={TABS}
        value={tab}
        onChange={(v) => update({ tab: v === "overview" ? null : v })}
      />
      {tab === "rules" && <StrategyRules strategy={strategy} />}
      {tab === "calendar" && calendar}
      {tab === "journal" && (
        <>
          <StrategyMetrics trades={trades} />
          <TradesPanel title="Tagged trade history" trades={trades} />
        </>
      )}
      {tab === "overview" && (
        <>
          <StrategyMetrics trades={trades} />
          <StrategyPerformance trades={trades} />
          <AccountBreakdown strategyId={strategyId} accounts={shown} trades={trades} filtered={accountId !== "all"} onSelect={setAccount} />
          <MonthlyChart
            title="Monthly results"
            className="panel page-panel"
            scope={accountId === "all" ? scope : accountId}
            type={scope}
            strategyId={strategyId}
            metrics={STRATEGY_MONTHLY}
          />
          <div className="cash-separated">
            <Card className="panel">
              <PanelHead title="Performance by instrument" />
              <PerformanceTable rows={byInstrument(trades)} />
            </Card>
            <Card className="panel">
              <PanelHead title="Monthly performance" />
              <PerformanceTable rows={byMonth(trades)} />
            </Card>
          </div>
          {calendar}
          <TradesPanel title="Recent tagged trades" trades={byDateDesc(trades).slice(0, 6)}>
            <Button size="small" onClick={() => update({ tab: "journal" })}>
              View history <Glyph char="›" />
            </Button>
          </TradesPanel>
        </>
      )}
      <StrategyFooter />
    </>
  );
}

function TradesPanel({ title, trades, children }: { title: string; trades: readonly Trade[]; children?: ReactNode }) {
  return (
    <Card className="panel page-panel">
      <PanelHead title={title}>{children}</PanelHead>
      <TradeTable trades={trades} />
    </Card>
  );
}

function StrategyPerformance({ trades }: { trades: readonly Trade[] }) {
  const stats = tradeStats(trades);
  return (
    <div className="strategy-chart-layout">
      <ChartPanel
        title="Realized strategy P&L"
        description="Cumulative tagged trades across selected accounts"
        value={stats.count ? formatUsd(stats.net, true) : "—"}
        valueTone={toneOf(stats.net)}
        legend={<LegendItem>Realized net P&L (USD)</LegendItem>}
      >
        <UsdAreaChart label="Strategy cumulative P&L" series="Net P&L" points={cumulativeByDate(trades, (t) => t.net)} />
      </ChartPanel>
      <Card className="panel">
        <PanelHead title="Advanced statistics" />
        <CardContent>
          <TradeStatistics stats={stats} />
        </CardContent>
      </Card>
    </div>
  );
}

interface AccountBreakdownProps {
  strategyId: string;
  accounts: readonly Account[];
  trades: readonly Trade[];
  /** Whether one specific account is selected. */
  filtered: boolean;
  onSelect: (accountId: string) => void;
}

function AccountBreakdown({ strategyId, accounts, trades, filtered, onSelect }: AccountBreakdownProps) {
  const { assignments } = useWorkspace();
  const rows = accounts.map((account) => ({
    account,
    assigned: isAssigned(assignments, strategyId, account.id),
    stats: tradeStats(forAccounts(trades, [account])),
  }));
  return (
    <Card className="panel page-panel">
      <PanelHead title="Performance by account" description="Click an account to view only its trades tagged to this strategy.">
        {filtered && (
          <Button size="small" onClick={() => onSelect("all")}>
            All accounts
          </Button>
        )}
      </PanelHead>
      <DataTable
        rows={rows}
        rowKey={(r) => r.account.id}
        rowLabel={(r) => `Show ${r.account.label} only`}
        onOpen={(r) => onSelect(r.account.id)}
        empty="No assigned accounts match this filter."
        columns={[
          {
            header: "Account",
            cell: ({ account }) => (
              <>
                <strong>{account.label}</strong>
                <span className="subcell">{`${account.name} · MT5 #${account.login}`}</span>
              </>
            ),
          },
          {
            header: "Assignment",
            cell: (r) => <Badge label={r.assigned ? "Assigned" : "Historical"} tone={r.assigned ? "info" : "neutral"} />,
          },
          { header: "Trades", cell: (r) => r.stats.count },
          { header: "Win rate", cell: (r) => formatPercent(r.stats.winRate) },
          { header: "Profit factor", cell: (r) => formatRatio(r.stats.profitFactor) },
          {
            header: "Net P&L",
            numeric: true,
            tone: (r) => toneOf(r.stats.net),
            cell: (r) => (r.stats.count ? formatUsd(r.stats.net, true) : "—"),
          },
          {
            header: "",
            cell: ({ account }) => (
              <Button
                size="small"
                variant="ghost"
                aria-label={`View results for ${account.label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(account.id);
                }}
              >
                View results <Glyph char="›" />
              </Button>
            ),
          },
        ]}
      />
    </Card>
  );
}

function StrategyDay({ name, date, trades, backHref }: { name: string; date: string; trades: readonly Trade[]; backHref: string }) {
  // Braces matter: newer browsers return a promise from scrollTo, which React would treat as a cleanup function.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <>
      <ButtonLink size="small" className="strat-back" href={backHref}>
        <Glyph char="‹" /> Back to strategy
      </ButtonLink>
      <PageHeader title={`${name} · ${date}`} description="Daily tagged trading results" />
      <StrategyMetrics trades={trades} />
      <TradesPanel title="Trade history for this day" trades={trades} />
      <StrategyFooter />
    </>
  );
}
