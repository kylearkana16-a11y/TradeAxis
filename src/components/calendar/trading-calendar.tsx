"use client";

import type { ReactNode } from "react";
import { LegendItem } from "@/components/charts/chart-panel";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/ui/glyph";
import { NativeSelect, type SelectOption } from "@/components/ui/native-select";
import { DEMO_TODAY, isoDate, monthLayout, monthTitle, WEEKDAYS } from "@/lib/dates";
import { isPartialR, type RSummary } from "@/lib/finance/r-multiple";
import type { TradeStats } from "@/lib/finance/trading";
import { formatR, formatUsd, formatUsdShort, plural, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";
import { setResultDisplay, useUi, type ResultDisplay } from "@/state/ui-store";

const RESULT_DISPLAYS: SelectOption[] = [
  { value: "usd", label: "P&L ($)" },
  { value: "r", label: "Realized R" },
  { value: "both", label: "Both" },
];

/** Saved preference shared by every trading calendar. Cash flow has no R, so the choice is off there. */
export function ResultDisplaySelect({ disabled }: { disabled?: boolean }) {
  const { resultDisplay } = useUi();
  return (
    <NativeSelect
      aria-label="Calendar result display"
      className="h-8 text-xs"
      value={resultDisplay}
      options={RESULT_DISPLAYS}
      disabled={disabled}
      onValueChange={(v) => setResultDisplay(v as ResultDisplay)}
    />
  );
}

const usesR = (display: ResultDisplay) => display !== "usd";

/** Exact dollars; phones show whole dollars so that seven columns stay readable. */
export function CellAmount({ value, prefix = "" }: { value: number; prefix?: string }) {
  return (
    <span className={cn("calendar-amount", toneOf(value))}>
      {prefix}
      <span className="whitespace-nowrap max-[600px]:hidden">{formatUsd(value, true)}</span>
      <span className="whitespace-nowrap min-[601px]:hidden">{formatUsdShort(value)}</span>
    </span>
  );
}

export const CellNote = ({ className, children }: { className?: string; children: ReactNode }) => (
  <span className={cn("calendar-note", className)}>{children}</span>
);

type DayResult = Pick<TradeStats, "net" | "count" | "r">;

/** Trading result of one day in the chosen display, with the trade count. Incomplete R is always marked. */
export function TradingResult({ stats: { net, count, r }, display, prefix }: { stats: DayResult; display: ResultDisplay; prefix?: string }) {
  if (!count) return null;
  return (
    <>
      <span className="flex max-w-full flex-wrap items-baseline gap-x-1">
        {display !== "r" && <CellAmount value={net} prefix={prefix} />}
        {display === "both" && <span className="text-muted-foreground max-[600px]:hidden">/</span>}
        {usesR(display) && <span className={cn("calendar-amount", r.total === null ? "text-muted-foreground" : toneOf(r.total))}>{formatR(r.total)}</span>}
      </span>
      <CellNote>{plural(count, "trade")}</CellNote>
      {usesR(display) && r.total !== null && isPartialR(r) && <CellNote>{`R: ${r.covered} of ${r.count}`}</CellNote>}
    </>
  );
}

export type DayTone = "gain" | "loss" | "flat" | "none";

export const dayTone = (hasActivity: boolean, value: number): DayTone =>
  hasActivity ? (value > 0 ? "gain" : value < 0 ? "loss" : "flat") : "none";

/** Background of a trading day. It follows the figure on display: dollars, or R when only R is shown. */
export const tradingTone = ({ net, count, r }: DayResult, display: ResultDisplay) => dayTone(count > 0, display === "r" ? (r.total ?? 0) : net);

const TONES: Record<DayTone, string> = {
  gain: "border-positive/20 bg-[var(--greenBg)]",
  loss: "border-negative/20 bg-[var(--redBg)]",
  flat: "border-border bg-subtle",
  none: "border-border bg-transparent",
};

/** Spoken result of a trading day, always exact. */
export function tradingText({ net, count, r }: DayResult, display: ResultDisplay): string {
  if (!count) return "";
  const coverage = r.total !== null && isPartialR(r) ? ` from ${r.covered} of ${count} trades` : "";
  return [
    display !== "r" && formatUsd(net, true),
    usesR(display) && `${formatR(r.total)} realized R${coverage}`,
    plural(count, "trade"),
  ]
    .filter(Boolean)
    .join(", ");
}

export function SummaryItem({ label, tone, children }: { label: string; tone?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn("text-[15px] leading-tight font-semibold tabular-nums", tone)}>{children}</div>
    </div>
  );
}

/** Month totals of the closed trades shown. */
export function TradingSummary({ stats, display }: { stats: TradeStats; display: ResultDisplay }) {
  const { r, net, count, wins, losses, breakEven } = stats;
  return (
    <>
      {display !== "r" && (
        <SummaryItem label="Realized P&L" tone={toneOf(net)}>
          {count ? formatUsd(net, true) : "—"}
        </SummaryItem>
      )}
      {usesR(display) && (
        <SummaryItem label="Realized R" tone={toneOf(r.total)}>
          {formatR(r.total)}
        </SummaryItem>
      )}
      <SummaryItem label="Trades">{count}</SummaryItem>
      <SummaryItem label="Win / loss / BE">{`${wins} / ${losses} / ${breakEven}`}</SummaryItem>
    </>
  );
}

const coverageText = (r: RSummary) =>
  r.covered
    ? `Realized R covers ${r.covered} of ${r.count} trades this month. Trades without an initial risk are left out, not counted as 0R.`
    : "Realized R is N/A: no trade this month has an initial risk. Add it in the trade’s details.";

export interface CalendarDay {
  tone: DayTone;
  /** Accessible name of the day button. */
  label: string;
  content: ReactNode;
}

interface TradingCalendarProps {
  year: number;
  month: number;
  onMoveMonth: (delta: number) => void;
  controls: ReactNode;
  summary: ReactNode;
  /** Month R coverage, when R is on display. */
  coverage?: RSummary;
  renderDay: (date: string) => CalendarDay;
  onOpenDay: (date: string) => void;
}

/** Month view shared by every trading calendar: navigation, month summary and a Monday-first grid of equal cells. */
export function TradingCalendar({ year, month, onMoveMonth, controls, summary, coverage, renderDay, onOpenDay }: TradingCalendarProps) {
  const { leadingBlanks, days } = monthLayout(year, month);
  const trailingBlanks = (7 - ((leadingBlanks + days) % 7)) % 7;
  const blanks = (count: number, side: string) =>
    Array.from({ length: count }, (_, i) => <div key={`${side}-${i}`} aria-hidden="true" className="rounded-md bg-subtle/40" />);
  return (
    <div className="trading-calendar px-1 pb-3 min-[601px]:px-4 min-[851px]:px-5 min-[851px]:pb-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 min-[601px]:px-0">
        <div className="flex items-center gap-1">
          <Button size="small" className="size-8 min-h-0 p-0" aria-label="Previous month" onClick={() => onMoveMonth(-1)}>
            <Glyph char="‹" />
          </Button>
          <strong className="min-w-[124px] text-center text-[13px] font-semibold" aria-live="polite">
            {monthTitle(year, month)}
          </strong>
          <Button size="small" className="size-8 min-h-0 p-0" aria-label="Next month" onClick={() => onMoveMonth(1)}>
            <Glyph char="›" />
          </Button>
        </div>
        <div className="flex min-w-0 items-center gap-2 max-[600px]:w-full">{controls}</div>
      </div>
      <div className="calendar-summary my-3 flex flex-wrap gap-x-7 gap-y-2.5 rounded-lg border border-border px-3.5 py-2.5 max-[600px]:mx-3">
        {summary}
      </div>
      {coverage && isPartialR(coverage) && (
        <p className="mx-3 mt-0 mb-3 text-xs text-warn min-[601px]:mx-0">{coverageText(coverage)}</p>
      )}
      <div className="grid grid-cols-7 gap-0.5 min-[601px]:gap-1.5">
        {WEEKDAYS.map((d) => (
          <div key={d} className="pb-1 text-center text-[11px] font-medium text-muted-foreground">
            {d}
          </div>
        ))}
      </div>
      <div className="calendar-grid grid auto-rows-fr grid-cols-7 gap-0.5 min-[601px]:gap-1.5">
        {blanks(leadingBlanks, "lead")}
        {Array.from({ length: days }, (_, i) => {
          const date = isoDate(year, month, i + 1);
          const { tone, label, content } = renderDay(date);
          const today = date === DEMO_TODAY;
          return (
            <button
              key={date}
              type="button"
              data-tone={tone}
              aria-label={label}
              aria-current={today ? "date" : undefined}
              onClick={() => onOpenDay(date)}
              className={cn(
                "calendar-day flex min-h-[68px] min-w-0 cursor-pointer flex-col items-start justify-start gap-0.5 rounded-md border px-0.5 py-1 text-left hover:border-muted-foreground/60 focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-ring min-[601px]:min-h-[88px] min-[601px]:gap-1 min-[601px]:p-2",
                TONES[tone],
              )}
            >
              <span
                className={cn(
                  "text-[11px] leading-[18px] font-medium text-muted-foreground min-[601px]:text-xs min-[601px]:leading-[18px]",
                  today && "min-w-[18px] rounded-full bg-primary px-1 text-center text-primary-foreground",
                )}
              >
                {i + 1}
              </span>
              {content}
            </button>
          );
        })}
        {blanks(trailingBlanks, "trail")}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-3 text-[11px] text-muted-foreground min-[601px]:px-0">
        <LegendItem swatch="green">Positive</LegendItem>
        <LegendItem swatch="red">Negative</LegendItem>
        <span>Asia/Manila · USD</span>
        <span className="min-[601px]:hidden">Daily amounts rounded to whole dollars</span>
      </div>
    </div>
  );
}
