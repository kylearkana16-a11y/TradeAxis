import type { CashGroup, CashRecord } from "@/lib/domain/types";
import { roundCents, sumBy } from "./money";
import { reportingCurrency } from "./reporting";

const isWithdrawal = (r: CashRecord) => r.group === "transfer" && r.kind.toLowerCase().includes("withdraw");
const amountOf = (r: CashRecord) => r.amount;

export const inGroup = (records: readonly CashRecord[], ...groups: CashGroup[]) =>
  records.filter((r) => groups.includes(r.group));

/** Operating costs belong to the business. A linked account is optional context, never a requirement. */
export const isGeneral = (record: CashRecord) => ["overhead", "overheadRefund", "payable"].includes(record.group);

/** Records in another currency are converted to it beforehand (fx.ts) or, without a rate, left out of its totals and disclosed. */
export { reportingCurrency } from "./reporting";
/** Absent currency means USD, the only currency of account records. */
export const currencyOf = (record: CashRecord) => record.currency ?? "USD";

/** Settled prop business cash. Pending payouts and personal transfers are never included. */
export const settledPropCash = (records: readonly CashRecord[]) => inGroup(records, "expense", "payout", "refund");

export function signedAmount(record: CashRecord): number {
  const outflow = ["expense", "overhead", "liveExpense", "payable"].includes(record.group) || isWithdrawal(record);
  return outflow ? -record.amount : record.amount;
}

export interface PropCash {
  expenses: number;
  payouts: number;
  refunds: number;
  /** Received payouts + received refunds − paid prop expenses. */
  net: number;
  /** Net prop cash ÷ paid prop expenses × 100; null when nothing was paid. */
  roi: number | null;
  /** Awaiting receipt; excluded from `payouts`, `net` and `roi`. */
  pending: number;
}

const inCurrency = (records: readonly CashRecord[], currency: string) => records.filter((r) => currencyOf(r) === currency);

export function propCash(all: readonly CashRecord[], currency = reportingCurrency()): PropCash {
  const records = inCurrency(all, currency);
  const expenses = sumBy(inGroup(records, "expense"), amountOf);
  const payouts = sumBy(inGroup(records, "payout"), amountOf);
  const refunds = sumBy(inGroup(records, "refund"), amountOf);
  const net = roundCents(payouts + refunds - expenses);
  return {
    expenses,
    payouts,
    refunds,
    net,
    roi: expenses ? (net / expenses) * 100 : null,
    pending: sumBy(inGroup(records, "pending"), amountOf),
  };
}

export interface LiveFunding {
  deposits: number;
  withdrawals: number;
  expenses: number;
  /** Deposits − withdrawals. Funding, not trading profit. */
  net: number;
}

export function liveFunding(all: readonly CashRecord[], currency = reportingCurrency()): LiveFunding {
  const records = inCurrency(all, currency);
  const transfers = inGroup(records, "transfer");
  const deposits = sumBy(transfers.filter((r) => !isWithdrawal(r)), amountOf);
  const withdrawals = sumBy(transfers.filter(isWithdrawal), amountOf);
  return {
    deposits,
    withdrawals,
    expenses: sumBy(inGroup(records, "liveExpense"), amountOf),
    net: roundCents(deposits - withdrawals),
  };
}
