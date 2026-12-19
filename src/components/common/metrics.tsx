import type { ReactNode } from "react";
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
}

/** Compact KPI card: short label and value only. */
export function Metric({ label, value, hint, tone }: MetricProps) {
  return (
    <div className="metric" role="group" title={hint} aria-label={`${label}: ${value}${hint ? `. ${hint}` : ""}`}>
      <div className="metric-label">{label}</div>
      <div className={cn("metric-val", tone)}>{value}</div>
    </div>
  );
}

export function MetricGrid({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("metric-grid", className)}>{children}</div>;
}

export function PropCashMetrics({ cash, className, expensesLabel = "Paid expenses" }: { cash: PropCash; className?: string; expensesLabel?: string }) {
  return (
    <MetricGrid className={className}>
      <Metric label={expensesLabel} value={formatUsd(cash.expenses)} hint="Settled prop firm costs" />
      <Metric
        label="Payouts received"
        value={formatUsd(cash.payouts)}
        hint={`Received payouts only. Pending: ${formatUsd(cash.pending)}`}
        tone="positive"
      />
      <Metric
        label="Net prop cash"
        value={formatUsd(cash.net, true)}
        hint={`Received payouts + refunds (${formatUsd(cash.refunds)}) − paid expenses`}
        tone={toneOf(cash.net)}
      />
      <Metric
        label="Prop ROI"
        value={formatPercent(cash.roi)}
        hint="Net prop cash ÷ paid prop expenses × 100; N/A when expenses are zero"
        tone={toneOf(cash.roi)}
      />
    </MetricGrid>
  );
}

export function LiveFundingMetrics({ funding, className, broker = false }: { funding: LiveFunding; className?: string; broker?: boolean }) {
  return (
    <MetricGrid className={className}>
      <Metric label={broker ? "Broker deposits" : "Deposits"} value={formatUsd(funding.deposits)} hint="Personal capital transferred in" />
      <Metric label={broker ? "Broker withdrawals" : "Withdrawals"} value={formatUsd(funding.withdrawals)} hint="Personal capital transferred out" />
      <Metric label="Account expenses" value={formatUsd(funding.expenses)} hint="Account expenses, excluding execution fees" />
      <Metric
        label={broker ? "Net broker funding" : "Net funding"}
        value={formatUsd(funding.net, true)}
        hint="Deposits minus withdrawals; not trading profit"
        tone={broker ? "" : toneOf(funding.net)}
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
      />
      <Metric label="Win rate" value={formatPercent(stats.winRate)} hint={winLossText(stats)} />
      <Metric label="Profit factor" value={formatRatio(stats.profitFactor)} hint="Winning ÷ absolute losing P&L" />
      <Metric label="Closed trades" value={stats.count} hint="Includes break-even trades" />
    </MetricGrid>
  );
}
