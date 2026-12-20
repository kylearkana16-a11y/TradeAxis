"use client";

import { memo, useMemo } from "react";
import { accountOptions } from "@/components/common/filters";
import { Tabs } from "@/components/common/primitives";
import { NativeSelect } from "@/components/ui/native-select";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import { monthTotals, monthWeeks, spanResult, type SpanResult } from "@/lib/analytics/calendar";
import { UNASSIGNED } from "@/lib/analytics/query";
import { portfolioDailyReturns } from "@/lib/analytics/returns";
import type { AccountScope } from "@/lib/domain/types";
import { activityFor, type Activity } from "@/lib/finance/activity";
import { accountsInScope, scopeLabel } from "@/lib/finance/scope";
import { formatUsd, formatUsdCompact, toneOf } from "@/lib/format";
import { moveMonth, setUi, useUi, type CalendarMode } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";
import {
  CellAmount,
  CellNote,
  dayTone,
  displayNote,
  ResultDisplaySelect,
  SummaryItem,
  TradingCalendar,
  TradingResult,
  TradingSummary,
  tradingText,
  tradingTone,
  type CalendarCell,
} from "./trading-calendar";

const MODES: [CalendarMode, string][] = [
  ["trading", "Trading P&L"],
  ["cash", "Cash flow"],
  ["both", "Both"],
];

export function CalendarModeButtons() {
  const { calendarMode } = useUi("calendarMode");
  return <Tabs label="Calendar mode" items={MODES} value={calendarMode} onChange={(mode) => setUi({ calendarMode: mode })} />;
}

/** Cash activity of one day, always in dollars and apart from trading P&L. */
function CashResult({ activity: { prop, live, overhead, overheadRefunds, has }, prefix }: { activity: Activity; prefix?: string }) {
  return (
    <>
      {has.prop && (
        <>
          <CellAmount value={prop.net} prefix={prefix} />
          <CellNote>Prop cash</CellNote>
        </>
      )}
      {has.transfers && <CellNote>{`Transfer ${formatUsdCompact(live.net, true)}`}</CellNote>}
      {has.overhead && <CellNote>{`Overhead −${formatUsdCompact(overhead)}`}</CellNote>}
      {overheadRefunds > 0 && <CellNote>{`Refund ${formatUsdCompact(overheadRefunds, true)}`}</CellNote>}
      {has.liveExpenses && <CellNote>{`Live costs −${formatUsdCompact(live.expenses)}`}</CellNote>}
      {prop.pending > 0 && <CellNote className="text-warn">{`Pending ${formatUsdCompact(prop.pending)}`}</CellNote>}
    </>
  );
}

function CashSummary({ activity: { prop, live, overhead } }: { activity: Activity }) {
  return (
    <>
      <SummaryItem label="Settled prop cash" tone={toneOf(prop.net)}>
        {formatUsd(prop.net, true)}
      </SummaryItem>
      <SummaryItem label="Personal transfers">{formatUsd(live.net, true)}</SummaryItem>
      <SummaryItem label="Overhead">{formatUsd(overhead)}</SummaryItem>
      <SummaryItem label="Live account costs">{formatUsd(live.expenses)}</SummaryItem>
      <SummaryItem label="Pending payouts (excluded)">{formatUsd(prop.pending)}</SummaryItem>
    </>
  );
}

interface ActivityCalendarProps {
  scope: AccountScope;
  showScopeFilter?: boolean;
  /** "all", "unassigned" or a strategy id. Trades count by their own tag; cash has no strategy and keeps the account scope. */
  strategyId?: string;
  /** Month chosen by the page. Without it the calendars share one visible month. */
  visible?: { year: number; month: number; onMove: (delta: number) => void };
}

/** Trading and cash activity of the accounts in scope. */
export const ActivityCalendar = memo(function ActivityCalendar({ scope, showScopeFilter, strategyId = "all", visible }: ActivityCalendarProps) {
  const { calendarMode: mode, resultDisplay: display, ...shared } = useUi("calendarMode", "resultDisplay", "year", "month");
  const { year, month } = visible ?? shared;
  const records = useWorkspace();
  const split = strategyId !== "all";
  const workspace = useMemo(
    () => (split ? { ...records, trades: records.trades.filter((t) => (t.strategyId ?? UNASSIGNED) === strategyId) } : records),
    [records, split, strategyId],
  );
  const open = useOpen();
  const scopeName = scopeLabel(workspace.accounts, scope);
  const weeks = monthWeeks(year, month);
  const range = { from: weeks[0].from, to: weeks[weeks.length - 1].to };
  const monthActivity = activityFor(range, scope, workspace);
  const { accounts, trades, cash: ledger } = workspace;
  const returns = useMemo(() => (split ? null : portfolioDailyReturns(accountsInScope(accounts, scope), { trades, cash: ledger })), [split, accounts, trades, ledger, scope]);
  const totals = monthTotals(monthActivity.trades, returns, range);
  const noGain = returns ? null : UNAVAILABLE[split ? "tradeFilter" : "noBase"];
  const trading = mode !== "cash";
  const cash = mode !== "trading";
  const cell = (activity: Activity, result: SpanResult, empty: string, week = false): CalendarCell => ({
    tone: trading ? tradingTone(result, display) : dayTone(activity.has.prop, activity.prop.net),
    label:
      [trading && tradingText(result, display, week), cash && activity.has.prop && `${formatUsd(activity.prop.net, true)} prop cash`]
        .filter(Boolean)
        .join("; ") || empty,
    content: (
      <>
        {trading && <TradingResult result={result} display={display} prefix={cash ? "P&L" : undefined} week={week} />}
        {cash && <CashResult activity={activity} prefix={trading ? "Cash" : undefined} />}
      </>
    ),
  });

  return (
    <TradingCalendar
      year={year}
      month={month}
      onMoveMonth={visible?.onMove ?? moveMonth}
      controls={
        <>
          {showScopeFilter ? (
            <NativeSelect
              aria-label="Calendar account scope"
              className="h-8 text-xs"
              value={scope}
              onValueChange={(v) => setUi({ calendarScope: v })}
              options={[
                { value: "all", label: "All accounts" },
                { value: "prop", label: "Prop firm accounts" },
                { value: "live", label: "Live trading accounts" },
                ...accountOptions(workspace.accounts),
              ]}
            />
          ) : (
            <span className="text-xs text-muted-foreground">{scopeName}</span>
          )}
          <ResultDisplaySelect disabled={!trading} />
        </>
      }
      summary={
        <>
          {trading && <TradingSummary totals={totals} display={display} gainSupported={returns !== null} />}
          {cash && <CashSummary activity={monthActivity} />}
        </>
      }
      note={trading ? displayNote(totals, display, noGain) : null}
      renderWeek={(week) => {
        const activity = activityFor(week, scope, workspace);
        const result = spanResult(activity.trades, returns, week);
        return cell(activity, result, "no activity", true);
      }}
      onOpenDay={(date) => open.day(date, scope, strategyId)}
      renderDay={(date) => {
        const activity = activityFor(date, scope, workspace);
        const day = cell(activity, spanResult(activity.trades, returns, { from: date, to: date }), "");
        return { ...day, label: `View ${date} details for ${scopeName}${day.label && `: ${day.label}`}` };
      }}
    />
  );
});
