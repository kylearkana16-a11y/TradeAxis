import type { Account, CashRecord, Conversion, ExchangeRate, Trade } from "@/lib/domain/types";
import { convertAmount } from "./currency";

/**
 * P2G-R: the one conversion methodology. Every page reads records already projected here, so the same scope, dates and reporting
 * currency always give the same totals. Rules:
 * - Quote convention: 1 unit of the original currency = rate units of the reporting currency; converted = original × rate.
 * - Same currency: rate exactly 1, no rate needed.
 * - The rate of the record's own event date only. Never today's rate, never the nearest day.
 * - A record's locked rate (saved with it) wins while it still fits its currency pair and day; a later rate or a correction of the
 *   catalog never changes it silently.
 * - Otherwise the active rate of that pair and day; otherwise its inverse (÷), derived from the verified rate of the same day.
 * - No cross rates. No rate: the record keeps its original amount and currency, flagged "missing", and is never counted as zero.
 * - Each record is converted and rounded once; totals add the rounded values, so details always reconcile to totals.
 */

export interface RateBook {
  /** Active rate by "BASE>QUOTE>date". */
  active: Map<string, ExchangeRate>;
  /** Every rate, superseded ones included, by id. */
  byId: Map<string, ExchangeRate>;
}

const pairKey = (base: string, quote: string, date: string) => `${base}>${quote}>${date}`;

export function rateBook(rates: readonly ExchangeRate[]): RateBook {
  const active = new Map<string, ExchangeRate>();
  const byId = new Map<string, ExchangeRate>();
  for (const rate of rates) {
    byId.set(rate.id, rate);
    if (!rate.supersededAt) active.set(pairKey(rate.base, rate.quote, rate.date), rate);
  }
  return { active, byId };
}

const fits = (rate: ExchangeRate, from: string, to: string, date: string) =>
  rate.date === date && ((rate.base === from && rate.quote === to) || (rate.base === to && rate.quote === from));

/** The rate that converts `from` into `to` on `date`, with whether it is used inverted and whether it is the record's own lock. */
export function resolveRate(book: RateBook, from: string, to: string, date: string, lockedId?: string) {
  const locked = lockedId ? book.byId.get(lockedId) : undefined;
  if (locked && fits(locked, from, to, date)) return { rate: locked, inverse: locked.base !== from, locked: true };
  const direct = book.active.get(pairKey(from, to, date));
  if (direct) return { rate: direct, inverse: false, locked: false };
  const inverse = book.active.get(pairKey(to, from, date));
  if (inverse) return { rate: inverse, inverse: true, locked: false };
  return null;
}

export function convert(book: RateBook, amount: number, from: string, to: string, date: string, lockedId?: string): Conversion {
  const base = { from, to, date, originalAmount: amount };
  if (from === to) return { ...base, status: "same", amount, rate: "1" };
  const found = resolveRate(book, from, to, date, lockedId);
  if (!found) return { ...base, status: "missing", amount: null };
  const { rate, inverse, locked } = found;
  return {
    ...base,
    status: "converted",
    amount: convertAmount(amount, rate.rate, to, inverse),
    rate: rate.rate,
    inverse,
    rateId: rate.id,
    source: rate.source,
    ...(rate.reference && { reference: rate.reference }),
    ...(locked && { locked }),
    ...(rate.status && { rateStatus: rate.status }),
  };
}

/**
 * P2I-R2: a current value (a balance or equity snapshot) in the reporting currency, with the newest verified rate of the pair on or
 * before `asOf`, in either direction. Historical records never use this: they convert on their own day with `convert`.
 */
export function convertCurrent(book: RateBook, amount: number, from: string, to: string, asOf: string): Conversion {
  if (from === to) return { status: "same", from, to, date: asOf, originalAmount: amount, amount, rate: "1" };
  let newest: ExchangeRate | null = null;
  for (const rate of book.active.values()) {
    const pair = (rate.base === from && rate.quote === to) || (rate.base === to && rate.quote === from);
    if (pair && rate.date <= asOf && (!newest || rate.date > newest.date)) newest = rate;
  }
  return newest ? convert(book, amount, from, to, newest.date) : { status: "missing", from, to, date: asOf, originalAmount: amount, amount: null };
}

const recordCurrency = (r: CashRecord) => r.currency ?? "USD";
export const accountCurrency = (account: Pick<Account, "currency"> | undefined) => account?.currency ?? "USD";

/**
 * Cash records in the reporting currency. A converted record carries its conversion and its native original; the deductible part and
 * the requested amount use the same rate as the amount. A record without a rate stays in its own currency with status "missing", so
 * every currency filter leaves it out of reporting totals and the pages disclose it.
 */
export function toReportingCash(records: readonly CashRecord[], book: RateBook, to: string): CashRecord[] {
  return records.map((r) => {
    const from = recordCurrency(r);
    if (from === to) return r;
    const fx = convert(book, r.amount, from, to, r.date, r.fxRateId);
    if (fx.status !== "converted") return { ...r, fx };
    const same = (value: number) => convertAmount(value, fx.rate!, to, fx.inverse);
    return {
      ...r,
      amount: fx.amount!,
      currency: to,
      ...(r.deductibleAmount !== undefined && { deductibleAmount: same(r.deductibleAmount) }),
      ...(r.requested !== undefined && { requested: same(r.requested) }),
      fx,
      native: r.native ?? r,
    };
  });
}

const TRADE_MONEY = ["net", "fees", "commission", "swap", "otherFees", "initialRisk", "plannedRisk", "plannedReward", "recordedNet"] as const;

/**
 * Trades in the reporting currency, converted on their closing day (`date`, the workspace's reporting day) with the rate of their
 * account's currency. Every money field uses the same rate, costs stay inside the net once, and the native trade is kept so realized R
 * never changes with the reporting currency. Trades whose day has no rate are returned apart, unconverted.
 */
export function toReportingTrades(trades: readonly Trade[], accounts: readonly Account[], book: RateBook, to: string) {
  const currencies = new Map(accounts.map((a) => [a.id, accountCurrency(a)]));
  const converted: Trade[] = [];
  const unconverted: Trade[] = [];
  for (const t of trades) {
    const from = currencies.get(t.account) ?? "USD";
    if (from === to) {
      converted.push(t);
      continue;
    }
    const fx = convert(book, t.net, from, to, t.date);
    if (fx.status !== "converted") {
      unconverted.push({ ...t, currency: from, fx });
      continue;
    }
    const out: Trade = { ...t, currency: to, fx, native: { ...t, currency: from } };
    for (const key of TRADE_MONEY) {
      const value = t[key];
      if (typeof value === "number") out[key] = convertAmount(value, fx.rate!, to, fx.inverse);
    }
    converted.push(out);
  }
  return { converted, unconverted };
}

/** The trade as recorded: for realized R, risk and anything that must stay in the account's currency. */
export const nativeTrade = (t: Trade): Trade => t.native ?? t;
/** The record as saved: forms edit this one, never a converted copy. */
export const nativeRecord = (r: CashRecord): CashRecord => r.native ?? r;

export interface ConversionGap {
  currency: string;
  /** Records or trades left unconverted. */
  count: number;
  /** Their original total, signed (expenses and losses negative). */
  total: number;
}

/** Unconverted amounts by currency, for the incomplete-conversion notices. */
export function conversionGaps<T>(items: readonly T[], currencyOf: (item: T) => string, amountOf: (item: T) => number): ConversionGap[] {
  const gaps = new Map<string, ConversionGap>();
  for (const item of items) {
    const currency = currencyOf(item);
    const gap = gaps.get(currency) ?? { currency, count: 0, total: 0 };
    gap.count += 1;
    gap.total = Math.round((gap.total + amountOf(item)) * 100) / 100;
    gaps.set(currency, gap);
  }
  return [...gaps.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * Records whose current conversion follows the active rate `rateId` without a lock of their own: every converted trade of that pair
 * and day (trades never lock a rate) and every unlocked financial record. A correction of that rate reconverts all of them, so the
 * correction form lists them before the owner confirms. Locked records are not here: they keep their rate unless explicitly moved.
 */
export function followingRate<T extends { fx?: Conversion }>(items: readonly T[], rateId: string): T[] {
  return items.filter((item) => item.fx?.status === "converted" && item.fx.rateId === rateId && !item.fx.locked);
}
