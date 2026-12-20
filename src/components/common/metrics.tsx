import type { ReactNode } from "react";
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
  /** At most one printed line of supporting context. */
  context?: string;
}

/** KPI card: short label, value and at most one line of context. The class names also style the exported report. */
export function Metric({ label, value, hint, tone, context }: MetricProps) {
  return (
    <Card
      className="metric px-4 py-3.5 min-[1201px]:px-5 min-[1201px]:py-4"
      role="group"
      title={hint}
      aria-label={`${label}: ${value}${hint ? `. ${hint}` : ""}`}
    >
      <div className="metric-label block text-[13px] leading-snug font-normal text-muted-foreground">{label}</div>
      <div className={cn("metric-val mt-1 text-[21px] leading-tight font-semibold whitespace-normal wrap-anywhere tabular-nums min-[1201px]:text-[28px]", tone)}>
        {value}
      </div>
      {context && <div className="metric-sub mt-1 text-xs leading-snug text-muted-foreground tabular-nums">{context}</div>}
    </Card>
  );
}

/** Two cards per row on small screens, four on wide ones. */
export function MetricGrid({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "metric-grid grid grid-cols-2 gap-2 overflow-visible rounded-none border-0 bg-transparent min-[851px]:grid-cols-4 min-[851px]:gap-3",
        className,
      )}
    >
      {children}
    </div>
  );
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
