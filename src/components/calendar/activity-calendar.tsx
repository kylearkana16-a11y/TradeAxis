"use client";

import { LegendItem } from "@/components/charts/chart-panel";
import { accountOptions } from "@/components/common/filters";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { isoDate } from "@/lib/dates";
import type { AccountScope } from "@/lib/domain/types";
import { activityFor, type Activity } from "@/lib/finance/activity";
import { scopeLabel } from "@/lib/finance/scope";
import { formatUsd, formatUsdCompact, plural, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";
import { moveMonth, setUi, useUi, type CalendarMode } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";
import { dayTone, MonthGrid, MonthSwitcher } from "./month-grid";

const MODES: [CalendarMode, string][] = [
  ["trading", "Trading P&L"],
  ["cash", "Cash flow"],
  ["both", "Both"],
];

export function CalendarModeButtons() {
  const { calendarMode } = useUi();
  return (
    <div className="pillnav" role="group" aria-label="Calendar mode">
      {MODES.map(([mode, name]) => (
        <Button
          key={mode}
          size="small"
          variant={calendarMode === mode ? "primary" : "default"}
          aria-pressed={calendarMode === mode}
          onClick={() => setUi({ calendarMode: mode })}
        >
          {name}
        </Button>
      ))}
    </div>
  );
}

function DayContent({ activity, mode }: { activity: Activity; mode: CalendarMode }) {
  const { net, trades, prop, live, overhead, has } = activity;
  const both = mode === "both";
  return (
    <>
      {mode !== "cash" && trades.length > 0 && (
        <>
          <span className={cn("cal-amount", toneOf(net))}>{(both ? "P&L " : "") + formatUsdCompact(net, true)}</span>
          <span className="cal-distinct">{plural(trades.length, "trade")}</span>
        </>
      )}
      {mode !== "trading" && (
        <>
          {has.prop && (
            <>
              <span className={cn("cal-amount", toneOf(prop.net))}>{(both ? "Cash " : "") + formatUsdCompact(prop.net, true)}</span>
              <span className="cal-distinct">Prop cash</span>
            </>
          )}
          {has.transfers && <span className="cal-distinct">{`Transfer ${formatUsdCompact(live.net, true)}`}</span>}
          {has.overhead && <span className="cal-distinct">{`Overhead −${formatUsdCompact(overhead)}`}</span>}
          {has.liveExpenses && <span className="cal-distinct">{`Live costs −${formatUsdCompact(live.expenses)}`}</span>}
          {prop.pending > 0 && <span className="cal-distinct text-warn">{`Pending ${formatUsdCompact(prop.pending)}`}</span>}
        </>
      )}
    </>
  );
}

function MonthSummary({ activity, mode }: { activity: Activity; mode: CalendarMode }) {
  const { net, trades, prop, live, overhead } = activity;
  return (
    <div className="v3-cal-legend">
      {mode !== "cash" && (
        <span>
          <b>Realized P&L: </b>
          <strong className={toneOf(net)}>{trades.length ? formatUsd(net, true) : "—"}</strong>
          {` · ${trades.length} trades`}
        </span>
      )}
      {mode !== "trading" && (
        <>
          <span>
            <b>Settled prop cash: </b>
            <strong className={toneOf(prop.net)}>{formatUsd(prop.net, true)}</strong>
          </span>
          <span>{`Personal transfers: ${formatUsd(live.net, true)}`}</span>
          <span>{`Overhead: ${formatUsd(overhead)}`}</span>
          <span>{`Live account costs: ${formatUsd(live.expenses)}`}</span>
          <span>{`Pending payouts: ${formatUsd(prop.pending)} (excluded)`}</span>
        </>
      )}
    </div>
  );
}

interface ActivityCalendarProps {
  scope: AccountScope;
  compact?: boolean;
  showScopeFilter?: boolean;
}

export function ActivityCalendar({ scope, compact, showScopeFilter }: ActivityCalendarProps) {
  const { year, month, calendarMode: mode } = useUi();
  const workspace = useWorkspace();
  const open = useOpen();
  const scopeName = scopeLabel(workspace.accounts, scope);

  return (
    <div className={compact ? "cal-compact" : undefined}>
      <div className="v3-cal-header">
        <MonthSwitcher year={year} month={month} onMove={moveMonth} />
        <div className="v3-cal-controls">
          {showScopeFilter ? (
            <NativeSelect
              aria-label="Calendar account scope"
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
            <span className="portfolio-sub">{scopeName}</span>
          )}
        </div>
      </div>
      <MonthSummary activity={activityFor(isoDate(year, month, 1).slice(0, 7), scope, workspace)} mode={mode} />
      <MonthGrid
        year={year}
        month={month}
        renderDay={(date, day) => {
          const activity = activityFor(date, scope, workspace);
          const tone =
            mode === "cash" ? dayTone(activity.has.prop, activity.prop.net) : dayTone(activity.trades.length > 0, activity.net);
          return (
            <button type="button" className={cn("v3-cal-day", tone)} aria-label={`View ${date} details for ${scopeName}`} onClick={() => open.day(date, scope)}>
              <span className="date">{day}</span>
              <DayContent activity={activity} mode={mode} />
            </button>
          );
        }}
      />
      <div className="v3-cal-legend">
        <LegendItem color="green"> Positive</LegendItem>
        <LegendItem color="red"> Negative</LegendItem>
        <span>Blank = no recorded activity</span>
        <span>Asia/Manila · USD</span>
      </div>
    </div>
  );
}
