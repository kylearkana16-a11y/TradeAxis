import type { CashRecord, Trade } from "@/lib/domain/types";
import { BASE_CURRENCY, currencyOf, signedAmount } from "@/lib/finance/cash";
import { sumBy } from "@/lib/finance/money";
import { cumulativeByDate, START } from "@/lib/finance/trading";
import { UNAVAILABLE } from "./availability";
import type { Analysis } from "./query";
import { balanceHistory, inRange, type DateRange } from "./returns";

export type ChartMetric = "growth" | "balance" | "equity" | "profit" | "profitMargin" | "pnl" | "cash" | "drawdown" | "margin";

export const CHART_LABELS: Record<ChartMetric, string> = {
  growth: "Growth",
  balance: "Balance",
  equity: "Equity",
  profit: "Profit",
  profitMargin: "Profit Margin",
  pnl: "Realized P&L",
  cash: "Cash Flow",
  drawdown: "Drawdown",
  margin: "Margin",
};

export interface ChartSeries {
  metric: ChartMetric;
  description: string;
  unit: "usd" | "percent";
  /** Dates, led by `START` in the cumulative charts. */
  dates: string[];
  values: number[];
  /** Headline figure; null when there is nothing to show. */
  value: number | null;
  /** Gains and losses are colored and signed. Balances, funding and drawdown stay neutral. */
  signed: boolean;
  /** Balances are the only series that may start above zero. */
  fromZero: boolean;
  /** Why the chart has no data although records may exist. */
  unavailable?: string;
}

interface ChartInput {
  analysis: Analysis;
  /** Every record of the workspace: a balance needs the history before the visible range. */
  data: { trades: readonly Trade[]; cash: readonly CashRecord[] };
  range: DateRange;
  /** Cash records in view, and what their running total means. */
  cash: { records: readonly CashRecord[]; description: string; signed: boolean };
}

const led = (points: readonly { date: string; value: number }[]) => ({
  dates: points.length ? [START, ...points.map((p) => p.date)] : [],
  values: points.length ? [0, ...points.map((p) => p.value)] : [],
});

/** The one builder of performance charts. Every page asks it for a metric, so a figure looks the same everywhere. */
export function chartSeries(metric: ChartMetric, { analysis, data, range, cash }: ChartInput): ChartSeries {
  const { trades, returns, account, unavailable } = analysis;
  const base: ChartSeries = { metric, description: "", unit: "usd", dates: [], values: [], value: null, signed: false, fromZero: true };
  const missing = (description: string, reason: string, unit: ChartSeries["unit"] = "usd"): ChartSeries => ({ ...base, description, unit, unavailable: reason });
  const net = analysis.stats.count ? analysis.stats.net : null;

  switch (metric) {
    case "profit":
      return { ...base, description: "Cumulative net profit, after execution costs", ...led(cumulativeByDate(trades, (t) => t.net)), value: net, signed: true };
    case "pnl": {
      const days = [...new Set(trades.map((t) => t.date))].sort();
      const values = days.map((date) => sumBy(trades.filter((t) => t.date === date), (t) => t.net));
      return { ...base, description: "Net realized result of each trading day", dates: days, values, value: net, signed: true };
    }
    case "cash": {
      const counted = cash.records.filter((r) => currencyOf(r) === BASE_CURRENCY);
      const value = counted.length ? sumBy(counted, signedAmount) : null;
      return { ...base, description: cash.description, ...led(cumulativeByDate(counted, signedAmount)), value, signed: cash.signed };
    }
    case "growth": {
      const description = "Cash-flow-adjusted gain, chain-linked by trading day";
      if (!returns) return missing(description, UNAVAILABLE[unavailable ?? "noBase"], "percent");
      return { ...base, description, unit: "percent", ...led(returns.growth), value: returns.gain, signed: true };
    }
    case "drawdown": {
      const description = "Fall from the peak of closed-trade growth. Not equity drawdown or a firm limit";
      if (!returns) return missing(description, UNAVAILABLE[unavailable ?? "noBase"], "percent");
      return { ...base, description, unit: "percent", ...led(returns.drawdown?.series ?? []), value: returns.drawdown?.max ?? null };
    }
    case "balance": {
      const description = "Derived from the latest balance snapshot and recorded activity";
      if (!account) return missing(description, "Select one account. Allocations and personal balances are not added up.");
      const points = inRange(balanceHistory(account, data)?.points ?? [], range);
      if (!balanceHistory(account, data)) return missing(description, UNAVAILABLE.noBase);
      return { ...base, description, dates: points.map((p) => p.date), values: points.map((p) => p.value), value: points.at(-1)?.value ?? null, fromZero: false };
    }
    case "equity":
      return missing("Account equity over time", UNAVAILABLE.equity);
    case "margin":
      return missing("Broker margin in use over time", UNAVAILABLE.margin);
    case "profitMargin":
      return missing("Profit relative to an agreed base", UNAVAILABLE.profitMargin, "percent");
  }
}
