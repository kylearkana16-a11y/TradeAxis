"use client";

import {
  cellTone,
  displayNote,
  ResultDisplaySelect,
  shownValues,
  TradingCalendar,
  TradingResult,
  TradingSummary,
  tradingText,
} from "@/components/calendar/trading-calendar";
import { PanelHead } from "@/components/common/primitives";
import { Card } from "@/components/ui/card";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import { monthTotals, monthWeeks, spanResult } from "@/lib/analytics/calendar";
import type { Trade } from "@/lib/domain/types";
import type { IntentProps } from "@/state/navigation";
import { moveStrategyMonth, useUi } from "@/state/ui-store";

/** Daily results of one strategy. The visible month replaces the reporting period. */
export function StrategyCalendar({ trades, onOpenDay, dayIntent }: { trades: readonly Trade[]; onOpenDay: (date: string) => void; dayIntent: (date: string) => IntentProps }) {
  const { strategyMonth, resultDisplay: display } = useUi("strategyMonth", "resultDisplay");
  const weeks = monthWeeks(strategyMonth.year, strategyMonth.month);
  const totals = monthTotals(trades, null, { from: weeks[0].from, to: weeks[weeks.length - 1].to });
  return (
    <Card className="panel page-panel">
      <PanelHead title="Strategy calendar" description="Tagged closed trades only · selected account scope · visible month" />
      <TradingCalendar
        {...strategyMonth}
        onMoveMonth={moveStrategyMonth}
        controls={<ResultDisplaySelect />}
        summary={<TradingSummary totals={totals} display={display} />}
        note={displayNote(totals, display, UNAVAILABLE.tradeFilter)}
        renderWeek={(week) => {
          const result = spanResult(trades, null, week);
          return { tone: cellTone(...shownValues(result, display)), label: tradingText(result, display, true) || "no trades", content: <TradingResult result={result} display={display} week /> };
        }}
        onOpenDay={onOpenDay}
        dayIntent={dayIntent}
        renderDay={(date) => {
          const result = spanResult(trades, null, { from: date, to: date });
          const spoken = tradingText(result, display);
          return {
            tone: cellTone(...shownValues(result, display)),
            label: `View ${date} strategy results${spoken ? `: ${spoken}` : ""}`,
            content: <TradingResult result={result} display={display} />,
          };
        }}
      />
    </Card>
  );
}
