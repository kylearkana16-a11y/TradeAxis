import { reportingCurrency, currencyOf, inGroup, liveFunding, propCash } from "./cash";
import { deductibilityOf, isExpense } from "./general";
import { roundCents, sumBy } from "./money";
import type { CashRecord, Deductibility } from "@/lib/domain/types";

/**
 * Every cash total of a set of records, in one currency. Records in another currency are counted in `excluded` and never converted.
 * Capital transfers, pending payouts and unpaid expenses are reported apart and never part of income, expenses or ROI.
 */
export function financialSummary(records: readonly CashRecord[], currency = reportingCurrency()) {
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
    /**
     * Financial profit margin: net result ÷ recognized income × 100. Received payouts are the only recognized income. Refunds lower the
     * costs, transfers are capital, and pending payouts are not received. Null without income. Never a trading return.
     */
    margin: prop.payouts ? (net / prop.payouts) * 100 : null,
    pending: prop.pending,
    unpaid: total("payable"),
    /** Records left out because they are in another currency. */
    excluded: records.length - counted.length,
  };
}

export type FinancialSummary = ReturnType<typeof financialSummary>;

export interface DeductibilityTotals extends Record<Deductibility, number> {
  /** Every paid expense, at its full amount: the classification never changes actual cash. */
  actual: number;
  /** Deductible expenses in full, plus the confirmed part of partially deductible ones. */
  deductible: number;
  /** Non-deductible expenses in full, plus the rest of quantified partially deductible ones. */
  nonDeductible: number;
  /** Partially deductible expenses without a confirmed amount, at their full amount; they need review. */
  partialMissing: number;
}

/**
 * Paid expenses per review status, at full amounts, and the confirmed deductible and non-deductible amounts. Needs review and
 * unquantified partial reviews are in neither confirmed total. An owner's review, never tax advice.
 */
export function deductibilityTotals(records: readonly CashRecord[], currency = reportingCurrency()): DeductibilityTotals {
  const paid = records.filter((r) => isExpense(r) && currencyOf(r) === currency);
  const of = (status: Deductibility) => sumBy(paid.filter((r) => deductibilityOf(r) === status), (r) => r.amount);
  const partial = paid.filter((r) => deductibilityOf(r) === "partial");
  const quantified = partial.filter((r) => r.deductibleAmount !== undefined);
  const part = sumBy(quantified, (r) => r.deductibleAmount!);
  return {
    unreviewed: of("unreviewed"),
    potential: of("potential"),
    partial: of("partial"),
    non: of("non"),
    actual: sumBy(paid, (r) => r.amount),
    deductible: roundCents(of("potential") + part),
    nonDeductible: roundCents(of("non") + sumBy(quantified, (r) => r.amount) - part),
    partialMissing: sumBy(partial.filter((r) => r.deductibleAmount === undefined), (r) => r.amount),
  };
}
