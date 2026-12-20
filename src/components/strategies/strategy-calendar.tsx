"use client";

import {
  ResultDisplaySelect,
  TradingCalendar,
  TradingResult,
  TradingSummary,
  tradingText,
  tradingTone,
} from "@/components/calendar/trading-calendar";
import { PanelHead } from "@/components/common/primitives";
import { Card } from "@/components/ui/card";
import { isoDate } from "@/lib/dates";
import type { Trade } from "@/lib/domain/types";
import { tradeStats } from "@/lib/finance/trading";
import { moveStrategyMonth, useUi } from "@/state/ui-store";

/** Daily results of one strategy. The visible month replaces the reporting period. */
export function StrategyCalendar({ trades, onOpenDay }: { trades: readonly Trade[]; onOpenDay: (date: string) => void }) {
  const { strategyMonth, resultDisplay: display } = useUi();
  const month = isoDate(strategyMonth.year, strategyMonth.month, 1).slice(0, 7);
  const monthStats = tradeStats(trades.filter((t) => t.date.startsWith(month)));
  return (
    <Card className="panel page-panel">
      <PanelHead title="Strategy calendar" description="Tagged closed trades only · selected account scope · visible month" />
      <TradingCalendar
        {...strategyMonth}
        onMoveMonth={moveStrategyMonth}
        controls={<ResultDisplaySelect />}
        summary={<TradingSummary stats={monthStats} display={display} />}
        coverage={display !== "usd" ? monthStats.r : undefined}
        onOpenDay={onOpenDay}
        renderDay={(date) => {
          const stats = tradeStats(trades.filter((t) => t.date === date));
          const spoken = tradingText(stats, display);
          return {
            tone: tradingTone(stats, display),
            label: `View ${date} strategy results${spoken ? `: ${spoken}` : ""}`,
            content: <TradingResult stats={stats} display={display} />,
          };
        }}
      />
    </Card>
  );
}
