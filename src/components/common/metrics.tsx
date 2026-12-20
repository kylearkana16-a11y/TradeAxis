"use client";

import { createContext, use, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { formatPercent, formatRatio, formatUsd, toneOf } from "@/lib/format";
import type { LiveFunding, PropCash } from "@/lib/finance/cash";
import { winLossText, type TradeStats } from "@/lib/finance/trading";
import { cn } from "@/lib/utils";

interface MetricProps {
  label: string;
  value: string | number;
  /** Definition exposed as a tooltip and to assistive tech; never printed in the card. */
  hint?: string;
  tone?: string;
  /** One line of supporting context, printed only inside a `MetricCards` group. */
  context?: string;
}

const ContextCards = createContext(false);

/** Renders the metric groups inside it as V16 cards: label, value and one line of context. */
export function MetricCards({ children }: { children: ReactNode }) {
  return <ContextCards value={true}>{children}</ContextCards>;
}

/** Compact KPI card: short label and value, plus context inside `MetricCards`. */
export function Metric({ label, value, hint, tone, context }: MetricProps) {
  const group = { role: "group", title: hint, "aria-label": `${label}: ${value}${hint ? `. ${hint}` : ""}` };
  if (use(ContextCards)) {
    return (
      <Card className="metric gap-1 px-3.5 py-3 min-[851px]:px-4 min-[851px]:py-3.5" {...group}>
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className={cn("metric-val m-0 text-[21px] leading-tight font-bold wrap-anywhere tabular-nums min-[1201px]:text-[26px]", tone)}>{value}</div>
        {context && <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground tabular-nums">{context}</div>}
      </Card>
    );
  }
  return (
    <div className="metric" {...group}>
      <div className="metric-label">{label}</div>
      <div className={cn("metric-val", tone)}>{value}</div>
    </div>
  );
}

export function MetricGrid({ className, children }: { className?: string; children: ReactNode }) {
  if (use(ContextCards)) {
    return <div className={cn("grid grid-cols-2 gap-2 min-[851px]:grid-cols-4 min-[851px]:gap-3", className)}>{children}</div>;
  }
  return <div className={cn("metric-grid", className)}>{children}</div>;
}

export function PropCashMetrics({ cash, className, expensesLabel = "Paid expenses" }: { cash: PropCash; className?: string; expensesLabel?: string }) {
  return (
    <MetricGrid className={className}>
      <Metric label={expensesLabel} value={formatUsd(cash.expenses)} hint="Settled prop firm costs" context="Settled costs" />
      <Metric
        label="Payouts received"
        value={formatUsd(cash.payouts)}
        hint={`Received payouts only. Pending: ${formatUsd(cash.pending)}`}
        tone="positive"
        context={`${formatUsd(cash.pending)} pending`}
      />
      <Metric
        label="Net prop cash"
        value={formatUsd(cash.net, true)}
        hint={`Received payouts + refunds (${formatUsd(cash.refunds)}) − paid expenses`}
        tone={toneOf(cash.net)}
        context={`${formatUsd(cash.refunds)} in refunds`}
      />
      <Metric
        label="Prop ROI"
        value={formatPercent(cash.roi)}
        hint="Net prop cash ÷ paid prop expenses × 100; N/A when expenses are zero"
        tone={toneOf(cash.roi)}
        context="Return on paid expenses"
      />
    </MetricGrid>
  );
}

export function LiveFundingMetrics({ funding, className, broker = false }: { funding: LiveFunding; className?: string; broker?: boolean }) {
  return (
    <MetricGrid className={className}>
      <Metric label={broker ? "Broker deposits" : "Deposits"} value={formatUsd(funding.deposits)} hint="Personal capital transferred in" context="Capital transferred in" />
      <Metric label={broker ? "Broker withdrawals" : "Withdrawals"} value={formatUsd(funding.withdrawals)} hint="Personal capital transferred out" context="Capital transferred out" />
      <Metric label="Account expenses" value={formatUsd(funding.expenses)} hint="Account expenses, excluding execution fees" context="Excludes execution fees" />
      <Metric
        label={broker ? "Net broker funding" : "Net funding"}
        value={formatUsd(funding.net, true)}
        hint="Deposits minus withdrawals; not trading profit"
        context="Not trading profit"
      />
    </MetricGrid>
  );
}

interface TradingMetricsProps {
  stats: TradeStats;
  className?: string;
  netLabel?: string;
  /** Show an em dash instead of $0.00 when there are no trades. */
  dashWhenEmpty?: boolean;
}

export function TradingMetrics({ stats, className, netLabel = "Realized net P&L", dashWhenEmpty = true }: TradingMetricsProps) {
  return (
    <MetricGrid className={className}>
      <Metric
        label={netLabel}
        value={stats.count || !dashWhenEmpty ? formatUsd(stats.net, true) : "—"}
        hint="Realized after execution costs"
        tone={toneOf(stats.net)}
        context="After execution costs"
      />
      <Metric label="Win rate" value={formatPercent(stats.winRate)} hint={winLossText(stats)} context={`${stats.wins}W · ${stats.losses}L · ${stats.breakEven}BE`} />
      <Metric label="Profit factor" value={formatRatio(stats.profitFactor)} hint="Winning ÷ absolute losing P&L" context="Gross profit / loss" />
      <Metric label="Closed trades" value={stats.count} hint="Includes break-even trades" context="Includes break-even" />
    </MetricGrid>
  );
}
