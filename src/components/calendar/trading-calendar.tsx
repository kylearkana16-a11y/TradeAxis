"use client";

import type { ReactNode } from "react";
import { LegendItem } from "@/components/charts/chart-panel";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/ui/glyph";
import { NativeSelect, type SelectOption } from "@/components/ui/native-select";
import { monthWeeks, type CalendarWeek, type MonthTotals, type SpanResult } from "@/lib/analytics/calendar";
import { DEMO_TODAY, isoDate, monthLayout, monthTitle, shortDate, WEEKDAYS } from "@/lib/dates";
import { isPartialR, type RSummary } from "@/lib/finance/r-multiple";
import { formatGain, formatNumber, formatR, formatUsd, plural, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";
import { setResultDisplay, useUi, type ResultDisplay } from "@/state/ui-store";

const DISPLAY_OPTIONS: SelectOption[] = [
  { value: "usd", label: "Net P&L" },
  { value: "r", label: "Realized R" },
  { value: "both", label: "P&L and R" },
  { value: "gain", label: "Gain %" },
];

/** Saved preference shared by every trading calendar. Cash flow has no R or gain, so the choice is off there. */
export function ResultDisplaySelect({ disabled }: { disabled?: boolean }) {
  const { resultDisplay } = useUi("resultDisplay");
  return (
    <div className="shrink-0">
      <NativeSelect
        aria-label="Calendar result display"
        className="h-8 text-xs"
        value={resultDisplay}
        options={DISPLAY_OPTIONS}
        disabled={disabled}
        onValueChange={(v) => setResultDisplay(v as ResultDisplay)}
      />
    </div>
  );
}

const usesUsd = (display: ResultDisplay) => display === "usd" || display === "both";
export const usesR = (display: ResultDisplay) => display === "r" || display === "both";

/** Figure that decides the tone of a cell. A missing R or gain has none. */
const shownValue = ({ stats, gain }: SpanResult, display: ResultDisplay) =>
  display === "r" ? stats.r.total : display === "gain" ? gain : stats.net;

const Amount = ({ value, children }: { value: number | null; children: ReactNode }) => (
  <span className={cn("calendar-amount whitespace-nowrap", value === null ? "text-muted-foreground" : toneOf(value))}>{children}</span>
);

export const CellAmount = ({ value, prefix }: { value: number; prefix?: string }) => (
  <span className="flex max-w-full flex-wrap items-baseline gap-x-1">
    {prefix && <CellNote>{`${prefix} `}</CellNote>}
    <Amount value={value}>{formatUsd(value, true)}</Amount>
  </span>
);

export const CellNote = ({ className, children }: { className?: string; children: ReactNode }) => (
  <span className={cn("calendar-note", className)}>{children}</span>
);

/** Figures a weekly total adds to the chosen display. A missing one is left out, because the display itself already explains it. */
const otherFigures = ({ stats: { net, r }, gain }: SpanResult, display: ResultDisplay): string[] =>
  [
    !usesUsd(display) && formatUsd(net, true),
    !usesR(display) && r.total !== null && formatR(r.total),
    display !== "gain" && gain !== null && `${formatGain(gain)} gain`,
  ].filter((text) => text !== false);

interface TradingResultProps {
  result: SpanResult;
  display: ResultDisplay;
  prefix?: string;
  /** A weekly total: shows P&L, R and gain together, led by the chosen display. */
  week?: boolean;
}

/** Trading result of a day or a week in the chosen display, with the trade count. Incomplete R is always marked. */
export function TradingResult({ result, display, prefix, week }: TradingResultProps) {
  const { net, count, r } = result.stats;
  if (!count) return null;
  return (
    <>
      {usesUsd(display) && <CellAmount value={net} prefix={prefix} />}
      {usesR(display) && <Amount value={r.total}>{formatR(r.total)}</Amount>}
      {display === "gain" && <Amount value={result.gain}>{formatGain(result.gain)}</Amount>}
      {week && otherFigures(result, display).map((text) => <CellNote key={text}>{text}</CellNote>)}
      <CellNote>{plural(count, "trade")}</CellNote>
      {(usesR(display) || week) && r.total !== null && isPartialR(r) && <CellNote>{`R: ${r.covered} of ${r.count}`}</CellNote>}
    </>
  );
}

export type DayTone = "gain" | "loss" | "flat" | "none";

export const dayTone = (hasActivity: boolean, value: number): DayTone =>
  hasActivity ? (value > 0 ? "gain" : value < 0 ? "loss" : "flat") : "none";

export const tradingTone = (result: SpanResult, display: ResultDisplay) => dayTone(result.stats.count > 0, shownValue(result, display) ?? 0);

const TONES: Record<DayTone, string> = {
  gain: "bg-[var(--greenBg)]",
  loss: "bg-[var(--redBg)]",
  flat: "bg-subtle",
  none: "bg-transparent",
};

/** Spoken result of a trading day or week, always exact. */
export function tradingText(result: SpanResult, display: ResultDisplay, week = false): string {
  const { stats: { net, count, r }, gain } = result;
  if (!count) return "";
  const coverage = r.total !== null && isPartialR(r) ? ` from ${r.covered} of ${count} trades` : "";
  return [
    usesUsd(display) && formatUsd(net, true),
    usesR(display) && `${formatR(r.total)} realized R${coverage}`,
    display === "gain" && `${formatGain(gain)} gain`,
    ...(week ? otherFigures(result, display) : []),
    plural(count, "trade"),
  ]
    .filter(Boolean)
    .join(", ");
}

export function SummaryItem({ label, tone, children }: { label: string; tone?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 border-t border-l border-border px-3 py-2">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn("m-0 text-[15px] leading-tight font-semibold tabular-nums", tone)}>{children}</dd>
    </div>
  );
}

interface SummaryBox {
  label: string;
  value: ReactNode;
  tone?: string;
}

/** Month totals of the closed trades shown. The boxes follow the display, and a figure the scope cannot have is left out. */
export function TradingSummary({ totals, display, gainSupported }: { totals: MonthTotals; display: ResultDisplay; gainSupported: boolean }) {
  const { stats, gain, winR, lossR, days } = totals;
  const { r, net, count, grossProfit, grossLoss, plannedRr } = stats;
  const usd = (label: string, value: number): SummaryBox => ({ label, value: count ? formatUsd(value, true) : "—", tone: toneOf(value) });
  const inR = (label: string, value: number | null): SummaryBox => ({ label, value: formatR(value), tone: toneOf(value) });
  const partial = r.total !== null && isPartialR(r);
  const boxes: (SummaryBox | false)[] = [
    ...(usesUsd(display) ? [usd("Winning trades", grossProfit), usd("Losing trades", grossLoss)] : []),
    usesUsd(display) || display === "gain" ? usd("Net P&L", net) : false,
    ...(usesR(display) ? [inR("Winning R", winR.total), inR("Losing R", lossR.total)] : []),
    display !== "gain" && inR(partial && !usesR(display) ? `Realized R (${r.covered} of ${r.count})` : "Realized R", r.total),
    ...(usesR(display)
      ? [
          { label: "Average planned RR", value: plannedRr.average === null ? "N/A" : `1:${formatNumber(plannedRr.average)}` },
          { label: "Trades with risk", value: `${r.covered} of ${r.count}` },
        ]
      : []),
    gainSupported && display !== "r" && { label: "Monthly gain", value: formatGain(gain), tone: toneOf(gain) },
    { label: "Trading days", value: days.trading },
    { label: "Winning days", value: days.winning },
    { label: "Losing days", value: days.losing },
    days.breakEven > 0 && { label: "Breakeven days", value: days.breakEven },
    { label: "Closed trades", value: count },
  ];
  return boxes.map((box) => box && <SummaryItem key={box.label} label={box.label} tone={box.tone}>{box.value}</SummaryItem>);
}

const coverageText = (r: RSummary) =>
  r.covered
    ? `Realized R covers ${r.covered} of ${r.count} trades this month. Trades without an initial risk are left out, not counted as 0R.`
    : "Realized R is N/A: no trade this month has an initial risk. Add it in the trade’s details.";

/** What the chosen display cannot show this month, if anything. `noGain` is the reason the scope has no percentage gain. */
export function displayNote({ stats }: SpanResult, display: ResultDisplay, noGain: string | null): string | null {
  if (usesR(display) && isPartialR(stats.r)) return coverageText(stats.r);
  return display === "gain" && noGain ? `Gain % is N/A. ${noGain}` : null;
}

export interface CalendarCell {
  tone: DayTone;
  /** Accessible name. */
  label: string;
  content: ReactNode;
}

interface TradingCalendarProps {
  year: number;
  month: number;
  onMoveMonth: (delta: number) => void;
  controls: ReactNode;
  summary: ReactNode;
  note?: string | null;
  renderDay: (date: string) => CalendarCell;
  /** Total of one row. It covers only the days of the visible month. */
  renderWeek: (week: CalendarWeek) => CalendarCell;
  onOpenDay: (date: string) => void;
}

const COLUMNS = "grid grid-cols-8 [&>*]:border-l [&>*]:border-border [&>*:nth-child(8n+1)]:border-l-0";
const CELL = "flex min-h-[76px] min-w-0 flex-col items-start justify-start gap-0.5 border-t p-1.5 text-left min-[601px]:min-h-[88px] min-[1201px]:p-2";

/** Month view shared by every trading calendar: one continuous Monday-first grid with a weekly total, then the month's summary boxes. */
export function TradingCalendar({ year, month, onMoveMonth, controls, summary, note, renderDay, renderWeek, onOpenDay }: TradingCalendarProps) {
  const { leadingBlanks, days } = monthLayout(year, month);
  const title = monthTitle(year, month);
  const dayCell = (day: number) => {
    if (day < 1 || day > days) return <div key={`blank-${day}`} aria-hidden="true" className={cn(CELL, "bg-subtle/40")} />;
    const date = isoDate(year, month, day);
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
          CELL,
          "calendar-day cursor-pointer rounded-none border-r-0 border-b-0 hover:shadow-[inset_0_0_0_1px_var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
          TONES[tone],
        )}
      >
        <span
          className={cn(
            "text-[11px] leading-[18px] font-medium text-muted-foreground min-[601px]:text-xs min-[601px]:leading-[18px]",
            today && "min-w-[18px] rounded-full bg-primary px-1 text-center text-primary-foreground",
          )}
        >
          {day}
        </span>
        {content}
      </button>
    );
  };
  return (
    <div className="trading-calendar px-3 pb-3 min-[601px]:px-4 min-[851px]:px-5 min-[851px]:pb-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-1">
          <Button size="small" className="size-8 min-h-0 p-0" aria-label="Previous month" onClick={() => onMoveMonth(-1)}>
            <Glyph char="‹" />
          </Button>
          <strong className="min-w-[124px] text-center text-[13px] font-semibold" aria-live="polite">
            {title}
          </strong>
          <Button size="small" className="size-8 min-h-0 p-0" aria-label="Next month" onClick={() => onMoveMonth(1)}>
            <Glyph char="›" />
          </Button>
        </div>
        <div className="flex min-w-0 items-center gap-2 max-[600px]:w-full">{controls}</div>
      </div>
      {note && <p className="mt-0 mb-3 text-xs text-warn">{note}</p>}
      {/* Phones keep all eight columns and scroll this box, never the page. */}
      <div className="calendar-scroll overflow-x-auto rounded-lg border border-border">
        <div className="min-w-[704px] min-[601px]:min-w-0">
          <div className={COLUMNS}>
            {[...WEEKDAYS, "Weekly total"].map((d) => (
              <div key={d} className="py-1.5 text-center text-[11px] font-medium text-muted-foreground">
                {d}
              </div>
            ))}
          </div>
          <div className={cn("calendar-grid auto-rows-fr", COLUMNS)}>
            {monthWeeks(year, month).flatMap((week, row) => {
              const { label, content } = renderWeek(week);
              const span = `${shortDate(week.from)} to ${shortDate(week.to)}`;
              return [
                ...Array.from({ length: 7 }, (_, i) => dayCell(row * 7 + i + 1 - leadingBlanks)),
                <div key={`week-${week.from}`} role="group" aria-label={`Week total, ${span}${week.partial ? ", partial week" : ""}: ${label}`} className={cn(CELL, "calendar-week bg-subtle/60")}>
                  <CellNote className="leading-[18px]">{week.partial ? "Partial week" : "Week"}</CellNote>
                  {content}
                </div>,
              ];
            })}
          </div>
        </div>
      </div>
      <h3 className="mt-4 mb-2 text-[13px] font-semibold">Monthly summary</h3>
      <div className="overflow-hidden rounded-lg border border-border">
        <dl
          aria-label={`Monthly summary, ${title}`}
          className="calendar-summary -mt-px mb-0 -ml-px flex flex-wrap [&>*]:grow [&>*]:basis-[45%] min-[601px]:[&>*]:basis-[19%]"
        >
          {summary}
        </dl>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <LegendItem swatch="green">Positive</LegendItem>
        <LegendItem swatch="red">Negative</LegendItem>
        <span>Asia/Manila · USD</span>
        <span>Weekly totals count only the days of this month</span>
      </div>
    </div>
  );
}
