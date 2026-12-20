"use client";

import { accountOptions } from "@/components/common/filters";
import { Tabs } from "@/components/common/primitives";
import { NativeSelect } from "@/components/ui/native-select";
import { isoDate } from "@/lib/dates";
import type { AccountScope } from "@/lib/domain/types";
import { activityFor, type Activity } from "@/lib/finance/activity";
import { scopeLabel } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { formatUsd, formatUsdCompact, toneOf } from "@/lib/format";
import { moveMonth, setUi, useUi, type CalendarMode } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";
import {
  CellAmount,
  CellNote,
  dayTone,
  ResultDisplaySelect,
  SummaryItem,
  TradingCalendar,
  TradingResult,
  TradingSummary,
  tradingText,
  tradingTone,
} from "./trading-calendar";

const MODES: [CalendarMode, string][] = [
  ["trading", "Trading P&L"],
  ["cash", "Cash flow"],
  ["both", "Both"],
];

export function CalendarModeButtons() {
  const { calendarMode } = useUi();
  return <Tabs label="Calendar mode" items={MODES} value={calendarMode} onChange={(mode) => setUi({ calendarMode: mode })} />;
}

/** Cash activity of one day, always in dollars and apart from trading P&L. */
function CashResult({ activity: { prop, live, overhead, overheadRefunds, has }, prefix }: { activity: Activity; prefix?: string }) {
  return (
    <>
      {has.prop && (
        <>
          <CellAmount value={prop.net} prefix={prefix} />
          <CellNote className={prefix && "max-[600px]:hidden"}>Prop cash</CellNote>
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

/** Trading and cash activity of the accounts in scope. */
export function ActivityCalendar({ scope, showScopeFilter }: { scope: AccountScope; showScopeFilter?: boolean }) {
  const { year, month, calendarMode: mode, resultDisplay: display } = useUi();
  const workspace = useWorkspace();
  const open = useOpen();
  const scopeName = scopeLabel(workspace.accounts, scope);
  const monthActivity = activityFor(isoDate(year, month, 1).slice(0, 7), scope, workspace);
  const monthStats = tradeStats(monthActivity.trades);
  const trading = mode !== "cash";
  const cash = mode !== "trading";

  return (
    <TradingCalendar
      year={year}
      month={month}
      onMoveMonth={moveMonth}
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
          {trading && <TradingSummary stats={monthStats} display={display} />}
          {cash && <CashSummary activity={monthActivity} />}
        </>
      }
      coverage={trading && display !== "usd" ? monthStats.r : undefined}
      onOpenDay={(date) => open.day(date, scope)}
      renderDay={(date) => {
        const activity = activityFor(date, scope, workspace);
        const stats = tradeStats(activity.trades);
        const spoken = [
          trading && tradingText(stats, display),
          cash && activity.has.prop && `${formatUsd(activity.prop.net, true)} prop cash`,
        ].filter(Boolean);
        return {
          tone: trading ? tradingTone(stats, display) : dayTone(activity.has.prop, activity.prop.net),
          label: `View ${date} details for ${scopeName}${spoken.length ? `: ${spoken.join("; ")}` : ""}`,
          content: (
            <>
              {trading && <TradingResult stats={stats} display={display} prefix={cash ? "P&L " : ""} />}
              {cash && <CashResult activity={activity} prefix={trading ? "Cash " : ""} />}
            </>
          ),
        };
      }}
    />
  );
}
