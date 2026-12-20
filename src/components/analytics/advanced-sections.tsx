"use client";

import { useState } from "react";
import { PerformanceChart } from "@/components/charts/performance-chart";
import { DataTable, type Column } from "@/components/common/data-table";
import { Missing, PanelHead, StatLine, Tabs } from "@/components/common/primitives";
import { realizedRText } from "@/components/common/trade-statistics";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import { groupByInstrument, groupBySession, groupByStrategy, overlapStats } from "@/lib/analytics/groups";
import type { Analysis } from "@/lib/analytics/query";
import { SESSIONS, sessionOf } from "@/lib/analytics/sessions";
import type { ChartMetric, ChartSeries } from "@/lib/analytics/series";
import { byClose, dayStreaks, outcomeOf, tradeStreaks, type Outcome, type Streak } from "@/lib/analytics/streaks";
import type { Strategy, Trade } from "@/lib/domain/types";
import { formatNumber, formatPercent, formatR, formatRatio, formatUsd, plural, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";
import { GroupReport, GroupTable } from "./group-report";

const pad = (h: number) => `${String(h).padStart(2, "0")}:00`;

export function SessionsSection({ trades, strategies }: { trades: readonly Trade[]; strategies: readonly Strategy[] }) {
  const [session, setSession] = useState("all");
  const groups = groupBySession(trades);
  const overlap = overlapStats(trades);
  const chosen = session === "all" ? trades : trades.filter((t) => sessionOf(t) === session);
  return (
    <>
      <GroupReport title="Trading sessions" description="By opening time. Session hours are local business hours and follow daylight saving." group="Session" rows={groups}>
        <p className="mx-4 mt-0 mb-3 text-xs text-muted-foreground min-[851px]:mx-5">
          {SESSIONS.map((s) => `${s.name} ${pad(s.open)}–${pad(s.close)} local`).join(" · ")}.{" "}
          {overlap.count
            ? `${plural(overlap.count, "trade")} opened in an overlap (${formatUsd(overlap.net, true)}). Each one counts once, in the session that opened last.`
            : "No trade opened in an overlap."}
        </p>
      </GroupReport>
      <Card className="panel page-panel">
        <PanelHead title="Session breakdown" description={`${plural(chosen.length, "closed trade")} by instrument and strategy`}>
          <NativeSelect
            aria-label="Session filter"
            className="h-8 text-xs"
            value={session}
            options={[{ value: "all", label: "All sessions" }, ...groups.map((g) => ({ value: g.id, label: g.name }))]}
            onValueChange={setSession}
          />
        </PanelHead>
        <GroupTable group="Instrument" rows={groupByInstrument(chosen)} />
        <div className="h-4" />
        <GroupTable group="Strategy" rows={groupByStrategy(chosen, strategies)} />
      </Card>
    </>
  );
}

const MARKS: Record<Outcome, readonly [string, string]> = {
  win: ["W", "bg-[var(--greenBg)] text-positive"],
  loss: ["L", "bg-[var(--redBg)] text-negative"],
  breakeven: ["B", "bg-subtle text-muted-foreground"],
};
const RECENT = 30;

const streakLength = (streak: Streak | null, noun: string) => (streak ? `${plural(streak.length, noun)} · ${formatUsd(streak.net, true)}` : "None");

export function StreaksSection({ trades }: { trades: readonly Trade[] }) {
  const [unit, setUnit] = useState<"trade" | "day">("trade");
  const [outcome, setOutcome] = useState("all");
  const { current, history, wins, losses } = unit === "trade" ? tradeStreaks(trades) : dayStreaks(trades);
  const shown = history.map((s, i) => ({ ...s, id: String(i) })).filter((s) => outcome === "all" || s.outcome === outcome).reverse();
  const average = (value: number | null) => (value === null ? "N/A" : `${formatNumber(value)} ${unit}s`);
  const columns: Column<Streak & { id: string }>[] = [
    { header: "Type", cell: (s) => (s.outcome === "win" ? "Winning" : "Losing") },
    { header: "Length", numeric: true, cell: (s) => plural(s.length, unit) },
    { header: "From", cell: (s) => s.from },
    { header: "To", cell: (s) => s.to },
    { header: "Realized R", numeric: true, cell: (s) => formatR(s.r.total) },
    { header: "Net P&L", numeric: true, tone: (s) => toneOf(s.net), cell: (s) => formatUsd(s.net, true) },
  ];
  return (
    <>
      <Card className="panel page-panel">
        <PanelHead title="Streaks" description={unit === "trade" ? "Trades in closing order. A breakeven trade ends a streak." : "Trading days by net result. Days without trades are skipped."}>
          <Tabs label="Streak unit" items={[["trade", "Trades"], ["day", "Days"]] as const} value={unit} onChange={setUnit} />
        </PanelHead>
        <div className="stats-grid">
          <StatLine label="Current streak" value={current ? `${current.outcome === "win" ? "Winning" : "Losing"} · ${streakLength(current, unit)}` : "None"} />
          <StatLine label="Streaks on record" value={history.length} />
          <StatLine label="Longest winning streak" value={streakLength(wins.longest, unit)} />
          <StatLine label="Longest losing streak" value={streakLength(losses.longest, unit)} />
          <StatLine label="Average winning streak" value={average(wins.average)} />
          <StatLine label="Average losing streak" value={average(losses.average)} />
        </div>
      </Card>
      <Card className="panel page-panel">
        <PanelHead title="Recent outcomes" description={`Last ${Math.min(RECENT, trades.length)} closed trades, oldest first`} />
        <ol className="m-0 flex list-none flex-wrap gap-1 px-4 pb-4 min-[851px]:px-5">
          {byClose(trades).slice(-RECENT).map((t) => {
            const [mark, tone] = MARKS[outcomeOf(t)];
            const text = `${t.date} · ${t.id} · ${formatUsd(t.net, true)}`;
            return (
              <li key={t.id} title={text} className={cn("grid size-7 place-items-center rounded-md text-xs font-semibold", tone)}>
                <span aria-hidden="true">{mark}</span>
                <span className="sr-only">{`${outcomeOf(t)}, ${text}`}</span>
              </li>
            );
          })}
        </ol>
      </Card>
      <Card className="panel page-panel" data-testid="streak-history">
        <PanelHead title="Streak history" description="Newest first">
          <NativeSelect
            aria-label="Streak type"
            className="h-8 text-xs"
            value={outcome}
            options={[{ value: "all", label: "All streaks" }, { value: "win", label: "Winning" }, { value: "loss", label: "Losing" }]}
            onValueChange={setOutcome}
          />
        </PanelHead>
        <DataTable columns={columns} rows={shown} rowKey={(s) => s.id} empty="No matching streaks." />
      </Card>
    </>
  );
}

const RISK_CHARTS: readonly ChartMetric[] = ["drawdown", "growth"];

export function RiskSection({ analysis, chart }: { analysis: Analysis; chart: (metric: ChartMetric) => ChartSeries }) {
  const [metric, setMetric] = useState<ChartMetric>("drawdown");
  const { stats, returns, unavailable, pnlDrawdown, recoveryFactor } = analysis;
  const noReturns = returns ? UNAVAILABLE.days : UNAVAILABLE[unavailable ?? "noBase"];
  const or = (value: number | null | undefined, format: (v: number) => string, reason: string) => (value == null ? <Missing reason={reason} /> : format(value));
  return (
    <>
      <PerformanceChart title="Drawdown and growth" label="Risk" metrics={RISK_CHARTS} series={chart(metric)} onMetricChange={setMetric} />
      <Card className="panel page-panel" data-testid="risk-metrics">
        <PanelHead title="Risk metrics" description="Closed trades only. Percentages combine the accounts in scope as one portfolio" />
        <div className="stats-grid">
          <StatLine label="Max drawdown" value={or(returns?.drawdown?.max, (v) => formatPercent(v, 2), returns ? UNAVAILABLE.noTrades : noReturns)} />
          <StatLine label="Current drawdown" value={or(returns?.drawdown?.current, (v) => formatPercent(v, 2), returns ? UNAVAILABLE.noTrades : noReturns)} />
          <StatLine label="Largest P&L fall" value={or(pnlDrawdown, (v) => formatUsd(v), UNAVAILABLE.noTrades)} />
          <StatLine label="Recovery factor" value={or(recoveryFactor, formatRatio, "No fall from a profit peak in this selection.")} />
          <StatLine label="Daily return variability" value={or(returns?.variability, (v) => formatPercent(v, 2), noReturns)} />
          <StatLine label="Sharpe ratio (daily, not annualized)" value={or(returns?.sharpe, formatRatio, noReturns)} />
          <StatLine label="Average initial risk" value={or(stats.initialRisk.average, (v) => formatUsd(v), UNAVAILABLE.risk)} />
          <StatLine label="Realized R" value={realizedRText(stats)} />
          <StatLine label="Expectancy per trade" value={or(stats.expectancy, (v) => formatUsd(v, true), UNAVAILABLE.noTrades)} />
          <StatLine label="Worst trade" value={or(stats.worst, (v) => formatUsd(v, true), UNAVAILABLE.noTrades)} />
          <StatLine label="Risk of ruin" value={<Missing reason={UNAVAILABLE.riskOfRuin} />} />
          <StatLine label="Equity drawdown" value={<Missing reason={UNAVAILABLE.equity} />} />
        </div>
      </Card>
    </>
  );
}
