"use client";

import { reportingCurrency } from "@/lib/finance/reporting";
import { useState } from "react";
import { TrendChart } from "@/components/charts/area-chart";
import { evenTicks } from "@/components/charts/axes";
import { ChartPanel } from "@/components/charts/chart-panel";
import { Badge, Notice, PanelHead, StatLine } from "@/components/common/primitives";
import { Card } from "@/components/ui/card";
import { Field, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { forecast, forecastError, RISK_MODES, type ForecastInput, type RiskMode } from "@/lib/analytics/forecast";
import { performanceDomain } from "@/lib/finance/chart-domain";
import type { TradeStats } from "@/lib/finance/trading";
import { formatPercent, formatR, formatUsd, formatUsdAxis, plural, toneOf } from "@/lib/format";

type Fields = Record<Exclude<keyof ForecastInput, "mode">, string>;

/** Example assumptions. They are not recorded results. */
const EXAMPLE: Fields = {
  balance: "10000", winRate: "50", breakEvenRate: "0", averageWinR: "2", averageLossR: "1", trades: "50", risk: "50", withdrawal: "0", withdrawEvery: "20", goal: "0",
};
const MODES = Object.entries(RISK_MODES).map(([value, label]) => ({ value, label }));

const INPUTS: readonly (readonly [keyof Fields, string])[] = [
  ["balance", "Starting balance ({currency})"],
  ["winRate", "Win rate (%)"],
  ["breakEvenRate", "Breakeven rate (%)"],
  ["averageWinR", "Average win (R)"],
  ["averageLossR", "Average loss (R)"],
  ["trades", "Number of trades"],
];
const CASH_INPUTS: readonly (readonly [keyof Fields, string])[] = [
  ["withdrawal", "Withdrawal ({currency}, 0 for none)"],
  ["withdrawEvery", "Withdraw after every … trades"],
  ["goal", "Balance goal ({currency}, 0 for none)"],
];

/** Calculator over the owner's assumptions. It reads no record and saves nothing. */
export function ForecastSection({ stats }: { stats: TradeStats }) {
  const [fields, setFields] = useState(EXAMPLE);
  const [mode, setMode] = useState<RiskMode>("fixed");
  const numbers = Object.fromEntries(Object.entries(fields).map(([key, text]) => [key, text.trim() === "" ? NaN : Number(text)])) as Record<keyof Fields, number>;
  const input: ForecastInput = { ...numbers, mode };
  const error = forecastError(input);
  const result = error ? null : forecast(input);
  const text = ([key, label]: readonly [keyof Fields, string]) => (
    <TextField key={key} id={`forecast-${key}`} label={label.replace("{currency}", reportingCurrency())} inputMode="decimal" value={fields[key]} onChange={(e) => setFields({ ...fields, [key]: e.target.value })} />
  );
  const changeMode = (next: string) => {
    setMode(next as RiskMode);
    // The risk changes its unit, so the old number would mean something else.
    if ((next === "fixed") !== (mode === "fixed")) setFields({ ...fields, risk: next === "fixed" ? EXAMPLE.risk : "1" });
  };
  const last = result?.balances.at(-1) ?? 0;

  return (
    <>
      <Notice>
        <b>Hypothetical</b> This is the average path of the numbers you enter. It is not a prediction, a guarantee or advice, and real results vary.
      </Notice>
      <Card className="panel form-block page-panel">
        <h2>Assumptions</h2>
        <p>
          The starting values are examples.
          {stats.count > 0 &&
            ` Recorded in the current selection: ${formatPercent(stats.winRate)} win rate, ${formatPercent((stats.breakEven / stats.count) * 100)} breakeven, realized R ${stats.r.total === null ? "not available" : `${formatR(stats.r.total)} in ${plural(stats.r.covered, "trade")}`}.`}
        </p>
        <div className="v7-form-grid">
          {INPUTS.map(text)}
          <Field label="Risk method" htmlFor="forecast-mode">
            <NativeSelect id="forecast-mode" value={mode} options={MODES} onValueChange={changeMode} />
          </Field>
          {text(["risk", mode === "fixed" ? `Risk per trade (${reportingCurrency()})` : "Risk per trade (%)"])}
          {CASH_INPUTS.map(text)}
        </div>
        <div role="alert" className="mt-2 text-xs text-negative">{error}</div>
      </Card>
      {result && (
        <div className="page-panel" data-testid="forecast-result">
          <ChartPanel
            title="Hypothetical balance"
            description={`${RISK_MODES[mode]} · average of the assumptions`}
            aside={<Badge label="Hypothetical" tone="neutral" />}
            value={formatUsd(last)}
            note={`after ${plural(result.balances.length - 1, "trade")}`}
          >
            <TrendChart
              label="Hypothetical balance chart"
              dates={result.balances.map((_, i) => String(i))}
              series={[{ name: "Hypothetical balance", values: result.balances }]}
              ticks={evenTicks(performanceDomain(result.balances, false, false))}
              formatTick={formatUsdAxis}
              formatValue={(v) => formatUsd(v)}
              formatLabel={(n) => (n === "0" ? "Start" : `Trade ${n}`)}
            />
          </ChartPanel>
          <Card className="panel page-panel">
            <PanelHead title="Hypothetical result" description="Calculated from the assumptions above" />
            <div className="stats-grid">
              <StatLine label="Ending balance" value={formatUsd(last)} />
              <StatLine label="Result incl. withdrawals" value={formatUsd(result.profit, true)} tone={toneOf(result.profit)} />
              <StatLine label="Total withdrawn" value={formatUsd(result.withdrawn)} />
              <StatLine label="Average result per trade" value={formatR(result.expectancyR)} />
              <StatLine label="Win rate needed to break even" value={formatPercent(result.breakEvenWinRate)} />
              <StatLine
                label="Balance goal"
                value={numbers.goal === 0 ? "None set" : result.goalTrade === null ? "Not reached in this plan" : result.goalTrade === 0 ? "Already reached" : `Reached at trade ${result.goalTrade}`}
              />
              {result.stoppedAt !== null && <StatLine label="Balance cannot cover the risk" value={`From trade ${result.stoppedAt}`} tone="negative" />}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
