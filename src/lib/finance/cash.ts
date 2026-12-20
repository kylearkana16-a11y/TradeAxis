import type { CashGroup, CashRecord } from "@/lib/domain/types";
import { roundCents, sumBy } from "./money";

const isWithdrawal = (r: CashRecord) => r.group === "transfer" && r.kind.toLowerCase().includes("withdraw");
const amountOf = (r: CashRecord) => r.amount;

export const inGroup = (records: readonly CashRecord[], ...groups: CashGroup[]) =>
  records.filter((r) => groups.includes(r.group));

/** Operating costs belong to the business. A linked account is optional context, never a requirement. */
export const isGeneral = (record: CashRecord) => record.group === "overhead";

/** Settled prop business cash. Pending payouts and personal transfers are never included. */
export const settledPropCash = (records: readonly CashRecord[]) => inGroup(records, "expense", "payout", "refund");

export function signedAmount(record: CashRecord): number {
  const outflow = ["expense", "overhead", "liveExpense"].includes(record.group) || isWithdrawal(record);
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

export function propCash(records: readonly CashRecord[]): PropCash {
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

export function liveFunding(records: readonly CashRecord[]): LiveFunding {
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
