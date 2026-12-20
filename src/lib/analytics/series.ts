import type { CashRecord, Trade } from "@/lib/domain/types";
import { BASE_CURRENCY, currencyOf, signedAmount } from "@/lib/finance/cash";
import { sumBy } from "@/lib/finance/money";
import { financialSummary, marginCurve } from "@/lib/finance/summary";
import { cumulativeByDate, START } from "@/lib/finance/trading";
import { plural } from "@/lib/format";
import { UNAVAILABLE } from "./availability";
import type { Analysis } from "./query";
import { inRange, portfolioBalance, type DateRange } from "./returns";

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
  /** Why the scope has no business profit margin. Absent: the margin of the cash records in view. */
  noMargin?: string;
}

const led = (points: readonly { date: string; value: number }[]) => ({
  dates: points.length ? [START, ...points.map((p) => p.date)] : [],
  values: points.length ? [0, ...points.map((p) => p.value)] : [],
});

/** The one builder of performance charts. Every page asks it for a metric, so a figure looks the same everywhere. */
export function chartSeries(metric: ChartMetric, { analysis, data, range, cash, noMargin = UNAVAILABLE.marginAccount }: ChartInput): ChartSeries {
  const { trades, returns, accounts, unavailable } = analysis;
  const split = unavailable === "tradeFilter";
  const combined = accounts.length > 1;
  const partial = returns && returns.coverage.covered < returns.coverage.count ? ` · ${returns.coverage.covered} of ${returns.coverage.count} accounts have a base` : "";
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
      if (split) return missing(cash.description, UNAVAILABLE.cashSplit);
      const counted = cash.records.filter((r) => currencyOf(r) === BASE_CURRENCY);
      const value = counted.length ? sumBy(counted, signedAmount) : null;
      return { ...base, description: cash.description, ...led(cumulativeByDate(counted, signedAmount)), value, signed: cash.signed };
    }
    case "growth": {
      const description = combined
        ? `Realized growth on combined trading capital, adjusted for cash flow. Not equity growth or owned capital${partial}`
        : "Realized growth on closed trades, adjusted for cash flow. Not equity growth";
      if (!returns) return missing(description, UNAVAILABLE[unavailable ?? "noBase"], "percent");
      return { ...base, description, unit: "percent", ...led(returns.growth), value: returns.gain, signed: true };
    }
    case "drawdown": {
      const description = "Fall from the peak of closed-trade growth. Not equity drawdown or a firm limit";
      if (!returns) return missing(description, UNAVAILABLE[unavailable ?? "noBase"], "percent");
      return { ...base, description, unit: "percent", ...led(returns.drawdown?.series ?? []), value: returns.drawdown?.max ?? null };
    }
    case "balance": {
      if (split) return missing("Account balance after each active day", UNAVAILABLE.tradeFilter);
      const balance = portfolioBalance(accounts, data);
      if (!balance) return missing("Account balance after each active day", UNAVAILABLE.noBalance);
      const description = combined
        ? `Combined balance of ${balance.covered} of ${plural(accounts.length, "account")}, each from its first day. Firm-funded balances are not owned capital`
        : "Derived from the latest balance snapshot and recorded activity";
      const points = inRange(balance.points, range);
      return { ...base, description, dates: points.map((p) => p.date), values: points.map((p) => p.value), value: points.at(-1)?.value ?? null, fromZero: false };
    }
    case "equity":
      return missing("Account equity over time", UNAVAILABLE.equity);
    case "margin":
      return missing("Broker margin in use over time", UNAVAILABLE.margin);
    case "profitMargin": {
      const description = "Business margin to date: net financial result ÷ received payouts. Not trading or broker margin";
      if (split) return missing(description, UNAVAILABLE.cashSplit, "percent");
      if (noMargin) return missing(description, noMargin, "percent");
      const points = marginCurve(cash.records);
      if (!points.length) return missing(description, UNAVAILABLE.noIncome, "percent");
      return { ...base, description, unit: "percent", dates: points.map((p) => p.date), values: points.map((p) => p.value), value: financialSummary(cash.records).margin, signed: true };
    }
  }
}
