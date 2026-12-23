"use client";

import { GroupTable } from "@/components/analytics/group-report";
import { AllFinanceMetrics, LiveTradingMetrics, PropCashMetrics, TradingMetrics } from "@/components/common/metrics";
import { Missing, PageFooter, PageHeader, PanelHead, SectionTitle, StatLine } from "@/components/common/primitives";
import { TradeExplorer } from "@/components/common/trade-explorer";
import { realizedRText } from "@/components/common/trade-statistics";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import { groupByInstrument, groupBySession, groupByStrategy } from "@/lib/analytics/groups";
import { monthRange, parseMonth } from "@/lib/analytics/monthly";
import { analyze } from "@/lib/analytics/query";
import { inRange } from "@/lib/analytics/returns";
import { dayStreaks, tradeStreaks, type Streak } from "@/lib/analytics/streaks";
import { DEMO_TODAY, monthTitle, shiftMonth } from "@/lib/dates";
import { isLive, isProp } from "@/lib/domain/types";
import { cashInScope, scopeLabel } from "@/lib/finance/scope";
import { financialSummary } from "@/lib/finance/summary";
import { formatDuration, formatGain, formatPercent, formatUsd, plural, toneOf } from "@/lib/format";
import { safeReturnPath } from "@/state/use-open";
import { usePathValue, useQueryState } from "@/state/use-query-state";
import { useUi } from "@/state/ui-store";
import { useTaggedWorkspace } from "@/state/workspace-store";
import { ActivityCalendar, CalendarModeButtons } from "./activity-calendar";

const longest = (streak: Streak | null, noun: string) => (streak ? plural(streak.length, noun) : "None");

/** Everything recorded in one month for one account scope. */
export function CalendarMonthView({ month: requestedMonth }: { month: string }) {
  const [id, setMonth] = usePathValue(requestedMonth, parseMonth);
  const [params] = useQueryState();
  const { environment } = useUi("environment");
  const { workspace, strategy, strategyId } = useTaggedWorkspace(params.get("strategy"));
  const { accounts, strategies, hydrated } = workspace;
  const requested = params.get("scope") ?? "all";
  const known = ["all", "prop", "live"].includes(requested) || accounts.some((a) => a.id === requested);
  // Owner-added accounts are known only after browser storage has loaded.
  if (!known && !hydrated) return null;
  const scope = known ? requested : "all";
  const { year, month } = parseMonth(id)!;
  const range = monthRange(id);
  const analysis = analyze(workspace, { scope, strategyId, environment, ...range });
  const { trades, stats, returns, unavailable } = analysis;
  const cash = inRange(cashInScope(workspace.cash, accounts, scope), range);
  const summary = financialSummary(cash);
  const account = accounts.find((a) => a.id === scope);
  const streaks = { trades: tradeStreaks(trades), days: dayStreaks(trades) };
  const gainGap = returns ? UNAVAILABLE.noTrades : UNAVAILABLE[unavailable ?? "noBase"];

  // Replaces the history entry, so the browser's Back button also returns to where the month was opened.
  const move = (delta: number) =>
    setMonth((current) => {
      const from = parseMonth(current)!;
      const next = shiftMonth(from.year, from.month, delta);
      return `${next.year}-${String(next.month + 1).padStart(2, "0")}`;
    });

  return (
    <>
      <ButtonLink size="small" className="back-button" href={safeReturnPath(params.get("from"), "/calendar")}>
        <Glyph char="‹" /> Back
      </ButtonLink>
      <PageHeader
        title={monthTitle(year, month)}
        description={`Monthly overview · ${scopeLabel(accounts, scope)}${strategy ? ` · ${strategy} trades` : ""} · Asia/Manila${range.to > DEMO_TODAY && range.from <= DEMO_TODAY ? " · month in progress" : ""}`}
      />
      <TradingMetrics stats={stats} netLabel="Net P&L" />
      <Card className="panel page-panel">
        <PanelHead title="Trading calendar">
          <CalendarModeButtons />
        </PanelHead>
        <ActivityCalendar scope={scope} strategyId={strategyId} visible={{ year, month, onMove: move }} />
      </Card>
      <div className="cash-separated">
        <Card className="panel info-card">
          <h2>Month statistics</h2>
          <StatLine label="Gain" tone={toneOf(returns?.gain)} value={returns?.gain == null ? <Missing reason={gainGap} /> : formatGain(returns.gain)} />
          <StatLine label="Max drawdown" value={returns?.drawdown ? formatPercent(returns.drawdown.max, 2) : <Missing reason={gainGap} />} />
          <StatLine label="Realized R" value={realizedRText(stats)} />
          <StatLine label="Profit retention" value={stats.profitRetention === null ? <Missing reason={stats.count ? UNAVAILABLE.noWins : UNAVAILABLE.noTrades} /> : formatPercent(stats.profitRetention)} />
          <StatLine label="Expectancy per trade" value={stats.expectancy === null ? "N/A" : formatUsd(stats.expectancy, true)} />
          <StatLine label="Average duration" value={stats.duration.average === null ? "N/A" : formatDuration(stats.duration.average)} />
        </Card>
        <Card className="panel info-card">
          <h2>Streaks in this month</h2>
          <StatLine label="Longest winning streak" value={longest(streaks.trades.wins.longest, "trade")} />
          <StatLine label="Longest losing streak" value={longest(streaks.trades.losses.longest, "trade")} />
          <StatLine label="Most winning days in a row" value={longest(streaks.days.wins.longest, "day")} />
          <StatLine label="Most losing days in a row" value={longest(streaks.days.losses.longest, "day")} />
          <StatLine label="Trading days" value={new Set(trades.map((t) => t.date)).size} />
        </Card>
      </div>
      <SectionTitle title="Financial summary">
        <small>Not added to trading P&L</small>
      </SectionTitle>
      {scope === "prop" || (account && isProp(account)) ? (
        <PropCashMetrics cash={summary.prop} expensesLabel="Paid prop expenses" />
      ) : scope === "live" || (account && isLive(account)) ? (
        <LiveTradingMetrics funding={summary.live} stats={stats} />
      ) : (
        <AllFinanceMetrics summary={summary} />
      )}
      {([
        ["Strategy breakdown", "Strategy", groupByStrategy(trades, strategies)],
        ["Instrument breakdown", "Instrument", groupByInstrument(trades)],
        ["Session breakdown", "Session", groupBySession(trades).filter((g) => g.stats.count)],
      ] as const).map(([title, group, rows]) => (
        <Card key={title} className="panel page-panel">
          <PanelHead title={title} />
          <GroupTable group={group} rows={rows} />
        </Card>
      ))}
      <div className="page-panel">
        <TradeExplorer id="month" title="Closed trades" description="Open a trade to inspect its execution, journal notes and screenshots." trades={trades} />
      </div>
      <PageFooter>TradeAxis · Monthly sample records.</PageFooter>
    </>
  );
}
