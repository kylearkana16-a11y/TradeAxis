import { isProp, type Account, type CashRecord, type Trade } from "@/lib/domain/types";
import { inGroup, signedAmount } from "@/lib/finance/cash";
import { roundCents, sumBy } from "@/lib/finance/money";

/** Inclusive ISO dates. A missing bound is open. */
export interface DateRange {
  from?: string;
  to?: string;
}

export const inRange = <T extends { date: string }>(records: readonly T[], { from, to }: DateRange): T[] =>
  records.filter((r) => (!from || r.date >= from) && (!to || r.date <= to));

const datesOf = (records: readonly { date: string }[]) => [...new Set(records.map((r) => r.date))].sort();
const onDay = <T extends { date: string }>(records: readonly T[], date: string) => records.filter((r) => r.date === date);

export interface DailyReturn {
  date: string;
  pnl: number;
  /** Capital at work that day. */
  base: number;
  /** pnl ÷ base. */
  value: number;
}

export interface DatedValue {
  date: string;
  value: number;
}

interface AccountRecords {
  trades: readonly Trade[];
  cash: readonly CashRecord[];
}

/** Broker transfers move a live balance. Prop payouts and fees are business cash and are never applied to the account balance. */
const recordsOf = (account: Account, { trades, cash }: AccountRecords) => ({
  trades: trades.filter((t) => t.account === account.id),
  flows: isProp(account) ? [] : inGroup(cash, "transfer").filter((r) => r.account === account.id),
});

/**
 * Balance after each active day, derived from the latest balance snapshot by undoing the recorded trades and transfers. It is
 * arithmetic on recorded data, not a broker history. Null without a snapshot.
 */
export function balanceHistory(account: Account, data: AccountRecords): { opening: number; points: DatedValue[] } | null {
  if (account.balance === null || !account.observedAt) return null;
  const { trades, flows } = recordsOf(account, data);
  const snapshotDate = account.observedAt.slice(0, 10);
  const changeUntil = (date: string) =>
    sumBy(inRange(trades, { to: date }), (t) => t.net) + sumBy(inRange(flows, { to: date }), signedAmount);
  const opening = roundCents(account.balance - changeUntil(snapshotDate));
  return { opening, points: datesOf([...trades, ...flows]).map((date) => ({ date, value: roundCents(opening + changeUntil(date)) })) };
}

/** Highest derived balance with its date, the snapshot included. */
export function highestBalance(account: Account, data: AccountRecords): DatedValue | null {
  const history = balanceHistory(account, data);
  if (!history || account.balance === null || !account.observedAt) return null;
  const points = [...history.points, { date: account.observedAt.slice(0, 10), value: account.balance }];
  return points.reduce((best, p) => (p.value > best.value ? p : best));
}

interface ReturnHistory {
  returns: DailyReturn[];
  /** Balance or allocation after each active day, led by the opening one. */
  capital: DatedValue[];
  flows: CashRecord[];
}

/**
 * Return of every trading day over the account's whole history, adjusted for cash flow.
 * - Live: the base is the balance before the day plus that day's deposits, so a transfer never counts as performance.
 * - Prop: the base is the nominal allocation plus earlier realized P&L. Payouts are not modeled.
 * Null when there is no base, or when it is not above zero on some trading day.
 */
function returnHistory(account: Account, data: AccountRecords): ReturnHistory | null {
  const { trades, flows } = recordsOf(account, data);
  const opening = isProp(account) ? account.size : (balanceHistory(account, data)?.opening ?? null);
  if (opening === null) return null;
  let balance = opening;
  const returns: DailyReturn[] = [];
  const capital: DatedValue[] = [{ date: "", value: opening }];
  for (const date of datesOf([...trades, ...flows])) {
    const traded = onDay(trades, date);
    const pnl = sumBy(traded, (t) => t.net);
    const moved = onDay(flows, date).map(signedAmount);
    const base = roundCents(balance + sumBy(moved.filter((amount) => amount > 0), (amount) => amount));
    if (traded.length) {
      if (base <= 0) return null;
      returns.push({ date, pnl, base, value: pnl / base });
    }
    balance = roundCents(balance + pnl + sumBy(moved, (amount) => amount));
    capital.push({ date, value: balance });
  }
  return { returns, capital, flows };
}

export const dailyReturns = (account: Account, data: AccountRecords): DailyReturn[] | null => returnHistory(account, data)?.returns ?? null;

/** Growth in percent after each trading day, starting from zero. */
export function growthCurve(returns: readonly DailyReturn[]): DatedValue[] {
  let index = 1;
  return returns.map(({ date, value }) => {
    index *= 1 + value;
    return { date, value: (index - 1) * 100 };
  });
}

/** Chain-linked gain in percent. Null without a trading day. */
export const gainOf = (returns: readonly DailyReturn[]): number | null => growthCurve(returns).at(-1)?.value ?? null;

/** Drawdown of a growth curve in percent (zero or positive). Deposits and withdrawals do not affect it. */
export function growthDrawdown(returns: readonly DailyReturn[]): { max: number; current: number; series: DatedValue[] } | null {
  if (!returns.length) return null;
  let peak = 1;
  const series = growthCurve(returns).map(({ date, value }) => {
    const index = 1 + value / 100;
    peak = Math.max(peak, index);
    return { date, value: (1 - index / peak) * 100 };
  });
  return { max: Math.max(...series.map((p) => p.value)), current: series[series.length - 1].value, series };
}

/** Largest fall of cumulative realized P&L from its peak, in dollars, by closing day. */
export function pnlDrawdown(trades: readonly Trade[]): number {
  let total = 0;
  let peak = 0;
  let worst = 0;
  for (const date of datesOf(trades)) {
    total = roundCents(total + sumBy(onDay(trades, date), (t) => t.net));
    peak = Math.max(peak, total);
    worst = Math.max(worst, peak - total);
  }
  return roundCents(worst);
}

/** Geometric mean in percent. Never an arithmetic average, and never projected beyond the recorded span. */
const geometric = (gain: number | null, count: number) =>
  gain === null || gain <= -100 ? null : ((1 + gain / 100) ** (1 / count) - 1) * 100;

const MIN_RISK_DAYS = 20;

export interface AccountReturns {
  /** Cash-flow-adjusted gain, percent. */
  gain: number | null;
  /** Net profit ÷ capital put in (prop: allocation; live: balance at the start plus deposits), percent. */
  absoluteGain: number | null;
  /** Geometric mean per trading day, percent. */
  daily: number | null;
  /** Geometric mean per calendar month that has trades, percent. */
  monthly: number | null;
  drawdown: ReturnType<typeof growthDrawdown>;
  growth: DatedValue[];
  /** Standard deviation of daily returns, percent. */
  variability: number | null;
  /** Mean ÷ deviation of daily returns. Not annualized, no risk-free rate. */
  sharpe: number | null;
}

/** Every return metric of one account in a range. Null when the account has no usable base. */
export function accountReturns(account: Account, data: AccountRecords, range: DateRange = {}): AccountReturns | null {
  const history = returnHistory(account, data);
  if (!history) return null;
  const returns = inRange(history.returns, range);
  const gain = gainOf(returns);
  const net = sumBy(returns, (r) => r.pnl);
  const carried = history.capital.filter((p) => !p.date || (range.from !== undefined && p.date < range.from)).at(-1)!.value;
  const deposits = sumBy(inRange(history.flows, range), (r) => Math.max(0, signedAmount(r)));
  const capital = isProp(account) ? account.size! : carried + deposits;
  const values = returns.map((r) => r.value * 100);
  const mean = values.reduce((sum, v) => sum + v, 0) / (values.length || 1);
  const deviation = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, values.length - 1));
  const enough = values.length >= MIN_RISK_DAYS;
  return {
    gain,
    absoluteGain: returns.length && capital > 0 ? (net / capital) * 100 : null,
    daily: geometric(gain, returns.length),
    monthly: geometric(gain, new Set(returns.map((r) => r.date.slice(0, 7))).size),
    drawdown: growthDrawdown(returns),
    growth: growthCurve(returns),
    variability: enough ? deviation : null,
    sharpe: enough && deviation > 0 ? mean / deviation : null,
  };
}
