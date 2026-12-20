import { Glyph } from "@/components/ui/glyph";
import { Fragment, type ReactNode } from "react";
import { isoDate, monthLayout, monthTitle, WEEKDAYS } from "@/lib/dates";
import { Button } from "@/components/ui/button";

export function MonthSwitcher({ year, month, onMove }: { year: number; month: number; onMove: (delta: number) => void }) {
  return (
    <div className="v3-cal-controls">
      <Button size="small" variant="ghost" aria-label="Previous month" onClick={() => onMove(-1)}>
        <Glyph char="‹" />
      </Button>
      <strong>{monthTitle(year, month)}</strong>
      <Button size="small" variant="ghost" aria-label="Next month" onClick={() => onMove(1)}>
        <Glyph char="›" />
      </Button>
    </div>
  );
}

/** Monday-first month layout; `renderDay` supplies each day cell. */
export function MonthGrid({ year, month, renderDay }: { year: number; month: number; renderDay: (date: string, day: number) => ReactNode }) {
  const { leadingBlanks, days } = monthLayout(year, month);
  return (
    <div className="v3-calendar-grid">
      {WEEKDAYS.map((d) => (
        <div key={d} className="weekday">
          {d}
        </div>
      ))}
      {Array.from({ length: leadingBlanks }, (_, i) => (
        <div key={`blank-${i}`} className="v3-cal-day blank" />
      ))}
      {Array.from({ length: days }, (_, i) => {
        const date = isoDate(year, month, i + 1);
        return <Fragment key={date}>{renderDay(date, i + 1)}</Fragment>;
      })}
    </div>
  );
}

export const dayTone = (hasActivity: boolean, value: number) =>
  hasActivity ? (value > 0 ? "hasgain" : value < 0 ? "hasloss" : "flat") : "";
