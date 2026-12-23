import { isProp, type Account, type CashRecord, type Trade } from "@/lib/domain/types";
import { inGroup, signedAmount } from "@/lib/finance/cash";
import { accountCurrency, nativeTrade } from "@/lib/finance/fx";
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

/**
 * Broker transfers move a live balance. Prop payouts and fees are business cash and are never applied to the account balance.
 * P2G-R: returns are native. Trades count as recorded, in the account's currency, against capital in the same currency; no exchange
 * rate ever turns a currency movement into performance. Transfers are USD records, so a live account in another currency that has
 * transfers has no comparable base (`compatible` false) and its returns stay N/A.
 */
const recordsOf = (account: Account, { trades, cash }: AccountRecords) => {
  const flows = isProp(account) ? [] : inGroup(cash, "transfer").filter((r) => r.account === account.id);
  return {
    trades: trades.filter((t) => t.account === account.id).map(nativeTrade),
    flows,
    compatible: !flows.length || accountCurrency(account) === "USD",
  };
};

/** A combined percentage or balance needs one currency: accounts in different currencies are never added (N/A instead). */
const oneCurrency = (accounts: readonly Account[]) => new Set(accounts.map(accountCurrency)).size <= 1;

/**
 * Balance after each active day, derived from the latest balance snapshot by undoing the recorded trades and transfers. Without a
 * snapshot it starts from the owner's opening balance. It is arithmetic on recorded data, not a broker history. Null without either.
 */
export function balanceHistory(account: Account, data: AccountRecords): { opening: number; points: DatedValue[] } | null {
  const { trades, flows, compatible } = recordsOf(account, data);
  if (!compatible) return null;
  const changeUntil = (date: string) =>
    sumBy(inRange(trades, { to: date }), (t) => t.net) + sumBy(inRange(flows, { to: date }), signedAmount);
  const observed = account.balance !== null && account.observedAt;
  const opening = observed ? roundCents(account.balance! - changeUntil(observed.slice(0, 10))) : account.openingBalance;
  if (opening == null) return null;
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
  const { trades, flows, compatible } = recordsOf(account, data);
  if (!compatible) return null;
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

/**
 * Days on which an account's capital belongs to a combined figure: from its opening day, or its first record, until today. The capital
 * of a breached account is withdrawn by the firm, so it counts until the last trade.
 */
function atWork(account: Account, data: AccountRecords): { from: string; to?: string } | null {
  const { trades, flows } = recordsOf(account, data);
  const dates = datesOf([...trades, ...flows, ...(account.openedOn ? [{ date: account.openedOn }] : [])]);
  return dates.length ? { from: dates[0], to: account.status === "Breached" ? dates[dates.length - 1] : undefined } : null;
}

const covers = (span: { from: string; to?: string }, date: string) => date >= span.from && (!span.to || date <= span.to);

/** Last value on or before a date. */
const valueOn = (points: readonly DatedValue[], date: string) => points.filter((p) => p.date <= date).at(-1)?.value;

interface Member extends ReturnHistory {
  account: Account;
  span: { from: string; to?: string };
}

/** Accounts with a usable base. The others cannot take part in a percentage, and the caller reports them. */
const membersOf = (accounts: readonly Account[], data: AccountRecords): Member[] =>
  !oneCurrency(accounts) ? [] : accounts.flatMap((account) => {
    const [history, span] = [returnHistory(account, data), atWork(account, data)];
    return history ? [{ ...history, account, span: span ?? { from: "9999-12-31" } }] : [];
  });

/**
 * Daily returns of one account, or of several as one portfolio: the day's P&L of all accounts ÷ the capital of all accounts at work that
 * day. An account that joins adds capital, like a deposit, and never performance. Percentages are never added or averaged.
 */
function combine(members: readonly Member[]): DailyReturn[] {
  return datesOf(members.flatMap((m) => m.returns)).map((date) => {
    let pnl = 0;
    let base = 0;
    for (const { returns, capital, flows, span } of members) {
      const traded = returns.find((r) => r.date === date);
      if (traded) {
        pnl += traded.pnl;
        base += traded.base;
      } else if (covers(span, date)) {
        const deposits = onDay(flows, date).map(signedAmount).filter((amount) => amount > 0);
        base += capital.filter((p) => p.date < date).at(-1)!.value + sumBy(deposits, (amount) => amount);
      }
    }
    return { date, pnl: roundCents(pnl), base: roundCents(base), value: roundCents(pnl) / roundCents(base) };
  });
}

/** Null when no account has a usable base. */
export function portfolioDailyReturns(accounts: readonly Account[], data: AccountRecords): DailyReturn[] | null {
  const members = membersOf(accounts, data);
  return members.length ? combine(members) : null;
}

export const dailyReturns = (account: Account, data: AccountRecords): DailyReturn[] | null => portfolioDailyReturns([account], data);

/**
 * Combined balance of the accounts that have one, after each active day. Every account counts from its first day, so an account that
 * joins raises the line. Null when no account has a balance.
 */
export function portfolioBalance(accounts: readonly Account[], data: AccountRecords): { points: DatedValue[]; covered: number; on: (date: string) => number | null } | null {
  if (!oneCurrency(accounts)) return null;
  const known = accounts.flatMap((account) => {
    const [history, span] = [balanceHistory(account, data), atWork(account, data)];
    return history ? [{ history, span: span ?? { from: account.observedAt?.slice(0, 10) ?? "9999-12-31" } }] : [];
  });
  if (!known.length) return null;
  const on = (date: string) => {
    const counted = known.filter(({ span }) => covers(span, date));
    return counted.length ? sumBy(counted, ({ history }) => valueOn(history.points, date) ?? history.opening) : null;
  };
  const points = datesOf(known.flatMap(({ history }) => history.points)).map((date) => ({ date, value: on(date)! }));
  return { points, covered: known.length, on };
}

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
  /** Accounts with trades in the range, and how many of them have a base. The P&L of the others is not in the percentages. */
  coverage: { covered: number; count: number };
}

/** Every return metric of one account, or of several as one portfolio, in a range. Null when none has a usable base. */
export function portfolioReturns(accounts: readonly Account[], data: AccountRecords, range: DateRange = {}): AccountReturns | null {
  const members = membersOf(accounts, data);
  if (!members.length) return null;
  const returns = inRange(combine(members), range);
  const gain = gainOf(returns);
  const net = sumBy(returns, (r) => r.pnl);
  const present = members.filter(({ span }) => (!range.to || span.from <= range.to) && (!span.to || !range.from || span.to >= range.from));
  const capital = sumBy(present, ({ account, capital: values, flows }) => {
    if (isProp(account)) return account.size!;
    const carried = values.filter((p) => !p.date || (range.from !== undefined && p.date < range.from)).at(-1)!.value;
    return carried + sumBy(inRange(flows, range), (r) => Math.max(0, signedAmount(r)));
  });
  const traded = new Set(inRange(data.trades, range).map((t) => t.account));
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
    coverage: {
      covered: members.filter((m) => traded.has(m.account.id)).length,
      count: accounts.filter((a) => traded.has(a.id)).length,
    },
  };
}

export const accountReturns = (account: Account, data: AccountRecords, range: DateRange = {}) => portfolioReturns([account], data, range);
