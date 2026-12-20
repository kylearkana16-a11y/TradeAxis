import { BASE_CURRENCY, currencyOf, inGroup, liveFunding, propCash } from "./cash";
import { deductibilityOf, isExpense } from "./general";
import { roundCents, sumBy } from "./money";
import type { CashRecord, Deductibility } from "@/lib/domain/types";

/**
 * Every cash total of a set of records, in one currency. Records in another currency are counted in `excluded` and never converted.
 * Capital transfers, pending payouts and unpaid expenses are reported apart and never part of income, expenses or ROI.
 */
export function financialSummary(records: readonly CashRecord[], currency = BASE_CURRENCY) {
  const counted = records.filter((r) => currencyOf(r) === currency);
  const prop = propCash(counted, currency);
  const live = liveFunding(counted, currency);
  const total = (...groups: Parameters<typeof inGroup> extends [unknown, ...infer G] ? G : never) => sumBy(inGroup(counted, ...groups), (r) => r.amount);
  const general = total("overhead");
  const generalRefunds = total("overheadRefund");
  const expenses = roundCents(prop.expenses + live.expenses + general);
  const refunds = roundCents(prop.refunds + generalRefunds);
  const net = roundCents(prop.payouts + refunds - expenses);
  return {
    prop,
    live,
    /** Paid general expenses. */
    general,
    generalRefunds,
    /** All paid expenses: prop, live account and general. The denominator of `roi`. */
    expenses,
    payouts: prop.payouts,
    refunds,
    /** Received payouts + refunds − paid expenses. */
    net,
    /** Null when nothing was paid. */
    roi: expenses ? (net / expenses) * 100 : null,
    /** Net result ÷ received payouts × 100. Payouts are the only recognized income; refunds lower the costs and transfers are capital. */
    margin: prop.payouts ? (net / prop.payouts) * 100 : null,
    pending: prop.pending,
    unpaid: total("payable"),
    /** Records left out because they are in another currency. */
    excluded: records.length - counted.length,
  };
}

export type FinancialSummary = ReturnType<typeof financialSummary>;

/** Profit margin to date after each settled day, from the first payout on. */
export function marginCurve(records: readonly CashRecord[]): { date: string; value: number }[] {
  const dates = [...new Set(records.map((r) => r.date))].sort();
  return dates.flatMap((date) => {
    const { margin } = financialSummary(records.filter((r) => r.date <= date));
    return margin === null ? [] : [{ date, value: margin }];
  });
}

/** Paid expenses per review status. An owner's review, never tax advice. */
export function deductibilityTotals(records: readonly CashRecord[], currency = BASE_CURRENCY): Record<Deductibility, number> {
  const paid = records.filter((r) => isExpense(r) && currencyOf(r) === currency);
  const of = (status: Deductibility) => sumBy(paid.filter((r) => deductibilityOf(r) === status), (r) => r.amount);
  return { unreviewed: of("unreviewed"), potential: of("potential"), partial: of("partial"), non: of("non") };
}
