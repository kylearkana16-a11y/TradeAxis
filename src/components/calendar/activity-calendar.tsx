"use client";

import { memo, useMemo } from "react";
import { accountOptions } from "@/components/common/filters";
import { Tabs } from "@/components/common/primitives";
import { NativeSelect } from "@/components/ui/native-select";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import { monthTotals, monthWeeks, spanResult, type SpanResult } from "@/lib/analytics/calendar";
import { UNASSIGNED } from "@/lib/analytics/query";
import { portfolioDailyReturns } from "@/lib/analytics/returns";
import { isLive, type AccountScope } from "@/lib/domain/types";
import { activityFor, type Activity } from "@/lib/finance/activity";
import { cashFlowNet, type FinanceType } from "@/lib/finance/overview";
import { accountsInScope, mixesEnvironments, scopeLabel } from "@/lib/finance/scope";
import { formatUsd, toneOf } from "@/lib/format";
import { moveMonth, setUi, useUi, type CalendarMode } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";
import {
  CellAmount,
  cellTone,
  displayNote,
  ResultDisplaySelect,
  shownValues,
  SummaryItem,
  TradingCalendar,
  TradingResult,
  TradingSummary,
  tradingText,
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

interface ActivityCalendarProps {
  scope: AccountScope;
  /** Decides what "cash flow" means, as on the Overview cards. By default it follows the scope. */
  type?: FinanceType;
  showScopeFilter?: boolean;
  /** "all", "unassigned" or a strategy id. Trades count by their own tag; cash has no strategy and keeps the account scope. */
  strategyId?: string;
  /** Month chosen by the page. Without it the calendars share one visible month. */
  visible?: { year: number; month: number; onMove: (delta: number) => void };
}

/** Trading and cash activity of the accounts in scope. */
export const ActivityCalendar = memo(function ActivityCalendar({ scope, type, showScopeFilter, strategyId = "all", visible }: ActivityCalendarProps) {
  const { calendarMode: mode, resultDisplay: display, environment, ...shared } = useUi("calendarMode", "resultDisplay", "environment", "year", "month");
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
  const monthActivity = activityFor(range, scope, workspace, environment);
  const { accounts, trades, cash: ledger } = workspace;
  const returns = useMemo(() => {
    const shown = accountsInScope(accounts, scope, environment);
    // Demo and real capital are never combined.
    return split || mixesEnvironments(shown) ? null : portfolioDailyReturns(shown, { trades, cash: ledger });
  }, [split, accounts, trades, ledger, scope, environment]);
  const totals = monthTotals(monthActivity.trades, returns, range);
  const noGain = returns ? null : UNAVAILABLE[split ? "tradeFilter" : "noBase"];
  const trading = mode !== "cash";
  const cash = mode !== "trading";
  const shown = accounts.filter((a) => a.id === scope);
  const cashType = type ?? (scope === "all" || scope === "prop" || scope === "live" ? scope : shown.some(isLive) ? "live" : "prop");
  const flowOf = (activity: Activity) => (cash ? cashFlowNet(cashType, activity.cash) : null);
  const monthFlow = flowOf(monthActivity);
  const cell = (activity: Activity, result: SpanResult, empty: string, week = false): CalendarCell => {
    const flow = flowOf(activity);
    return {
      tone: cellTone(...(trading ? shownValues(result, display) : flow === null ? [] : [flow])),
      label: [trading && tradingText(result, display, week), flow !== null && `${formatUsd(flow, true)} cash flow`].filter(Boolean).join("; ") || empty,
      content: (
        <>
          {trading && <TradingResult result={result} display={display} prefix={cash ? "P&L" : undefined} week={week} />}
          {flow !== null && <CellAmount value={flow} prefix={trading ? "Cash" : undefined} />}
        </>
      ),
    };
  };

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
          {trading && <TradingSummary totals={totals} display={display} />}
          {cash && (
            <SummaryItem label="Monthly net cash flow" tone={toneOf(monthFlow)}>
              {monthFlow === null ? "—" : formatUsd(monthFlow, true)}
            </SummaryItem>
          )}
        </>
      }
      note={trading ? displayNote(totals, display, noGain) : null}
      renderWeek={(week) => {
        const activity = activityFor(week, scope, workspace, environment);
        const result = spanResult(activity.trades, returns, week);
        return cell(activity, result, "no activity", true);
      }}
      onOpenDay={(date) => open.day(date, scope, strategyId)}
      dayIntent={(date) => open.intent.day(date, scope, strategyId)}
      renderDay={(date) => {
        const activity = activityFor(date, scope, workspace, environment);
        const day = cell(activity, spanResult(activity.trades, returns, { from: date, to: date }), "");
        return { ...day, label: `View ${date} details for ${scopeName}${day.label && `: ${day.label}`}` };
      }}
    />
  );
});
