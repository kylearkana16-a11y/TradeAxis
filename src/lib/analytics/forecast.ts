import { roundCents } from "@/lib/finance/money";

/**
 * - fixed: the same USD amount on every trade
 * - simple: a percentage of the starting balance, so the amount never changes
 * - compound: a percentage of the current balance
 */
export type RiskMode = "fixed" | "simple" | "compound";
export const RISK_MODES: Record<RiskMode, string> = {
  fixed: "Fixed amount",
  simple: "Percent of starting balance (non-compounding)",
  compound: "Percent of current balance (compounding)",
};

export interface ForecastInput {
  balance: number;
  /** Percent of all trades. The rest, after breakeven, are losses. */
  winRate: number;
  breakEvenRate: number;
  averageWinR: number;
  /** Size of the average loss, above zero. */
  averageLossR: number;
  trades: number;
  mode: RiskMode;
  /** USD for "fixed", percent otherwise. */
  risk: number;
  /** USD taken out after every `withdrawEvery` trades; zero for none. */
  withdrawal: number;
  withdrawEvery: number;
  /** Balance to reach; zero for none. */
  goal: number;
}

export interface Forecast {
  /** Average result of one trade in R. */
  expectancyR: number;
  /** Win rate at which the average result is zero, with the same breakeven share; null when breakeven fills everything. */
  breakEvenWinRate: number;
  /** Balance after each trade, led by the starting one. */
  balances: number[];
  withdrawn: number;
  /** Ending balance plus withdrawals, minus the starting balance. */
  profit: number;
  /** First trade at which the goal is reached within the plan; null when it is not. */
  goalTrade: number | null;
  /** Trade at which the balance could no longer cover the risk; null when it always could. */
  stoppedAt: number | null;
}

const LIMITS: readonly (readonly [keyof ForecastInput, string, number, number])[] = [
  ["balance", "Starting balance", 1, 100_000_000],
  ["winRate", "Win rate", 0, 100],
  ["breakEvenRate", "Breakeven rate", 0, 100],
  ["averageWinR", "Average win", 0, 100],
  ["averageLossR", "Average loss", 0.01, 100],
  ["trades", "Number of trades", 1, 1000],
  ["risk", "Risk per trade", 0.01, 100_000_000],
  ["withdrawal", "Withdrawal", 0, 100_000_000],
  ["withdrawEvery", "Withdrawal interval", 1, 1000],
  ["goal", "Balance goal", 0, 1_000_000_000],
];

/** First problem of the assumptions; null when they can be calculated. */
export function forecastError(input: ForecastInput): string | null {
  for (const [key, label, min, max] of LIMITS) {
    const value = input[key] as number;
    if (!Number.isFinite(value) || value < min || value > max) return `${label} must be from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}.`;
  }
  if (!Number.isInteger(input.trades) || !Number.isInteger(input.withdrawEvery)) return "Trade counts must be whole numbers.";
  if (input.winRate + input.breakEvenRate > 100) return "Win rate and breakeven rate cannot be above 100% together.";
  if (input.mode !== "fixed" && input.risk > 100) return "Risk per trade cannot be above 100% of the balance.";
  return null;
}

/**
 * Average path of the owner's own assumptions: every trade earns the expected R. It is arithmetic, not a simulation or a prediction,
 * and real results vary around it in both directions.
 */
export function forecast(input: ForecastInput): Forecast {
  const { balance, winRate, breakEvenRate, averageWinR, averageLossR, trades, mode, risk, withdrawal, withdrawEvery, goal } = input;
  const decided = 100 - breakEvenRate;
  const expectancyR = (winRate * averageWinR - (decided - winRate) * averageLossR) / 100;
  let current = balance;
  let withdrawn = 0;
  let goalTrade: number | null = goal > 0 && goal <= balance ? 0 : null;
  let stoppedAt: number | null = null;
  const balances = [balance];
  for (let n = 1; n <= trades; n++) {
    const amount = mode === "fixed" ? risk : ((mode === "simple" ? balance : current) * risk) / 100;
    if (amount > current || current <= 0) {
      stoppedAt = n;
      break;
    }
    current += amount * expectancyR;
    if (goal > 0 && goalTrade === null && current >= goal) goalTrade = n;
    // A withdrawal never takes more than the balance holds.
    if (withdrawal > 0 && n % withdrawEvery === 0) {
      const taken = Math.min(withdrawal, current);
      current -= taken;
      withdrawn += taken;
    }
    balances.push(roundCents(current));
  }
  return {
    expectancyR,
    breakEvenWinRate: (decided * averageLossR) / (averageWinR + averageLossR),
    balances,
    withdrawn: roundCents(withdrawn),
    profit: roundCents(balances[balances.length - 1] + withdrawn - balance),
    goalTrade,
    stoppedAt,
  };
}
