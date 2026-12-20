"use client";

import { Card } from "@/components/ui/card";
import { dayTone, MonthGrid, MonthSwitcher } from "@/components/calendar/month-grid";
import { PanelHead } from "@/components/common/primitives";
import type { Trade } from "@/lib/domain/types";
import { tradeStats } from "@/lib/finance/trading";
import { formatUsd, plural, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";
import { moveStrategyMonth, useUi } from "@/state/ui-store";

/** Daily results of one strategy. The visible month replaces the reporting period. */
export function StrategyCalendar({ trades, onOpenDay }: { trades: readonly Trade[]; onOpenDay: (date: string) => void }) {
  const { strategyMonth } = useUi();
  return (
    <Card className="panel page-panel">
      <PanelHead title="Strategy calendar" description="Tagged closed trades only · selected account scope · visible month" />
      <div className="v3-cal-header">
        <MonthSwitcher {...strategyMonth} onMove={moveStrategyMonth} />
      </div>
      <MonthGrid
        {...strategyMonth}
        renderDay={(date, day) => {
          const { count, net } = tradeStats(trades.filter((t) => t.date === date));
          return (
            <button
              type="button"
              className={cn("v3-cal-day strategy-day", dayTone(count > 0, net))}
              aria-label={`View ${date} strategy results${count ? `: ${formatUsd(net, true)}, ${plural(count, "trade")}` : ""}`}
              onClick={() => onOpenDay(date)}
            >
              <span className="date">{day}</span>
              {count > 0 && (
                <>
                  <span className={cn("cal-amount", toneOf(net))}>{formatUsd(net, true)}</span>
                  <span className="cal-distinct">{plural(count, "trade")}</span>
                </>
              )}
            </button>
          );
        }}
      />
    </Card>
  );
}
