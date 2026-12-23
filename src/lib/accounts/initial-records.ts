import type { CashGroup, CashStatus } from "@/lib/domain/types";
import type { AccountValues } from "./account-input";
import { exactMoney } from "./account-input";
import { LIVE_FEES, PROP_FEES } from "./manual-account";

/** The fee and deposit fields of the account form, as text. Empty amounts mean none. */
export interface InitialRecordFields {
  feeType: string;
  fee: string;
  deposit: string;
}

/** A ledger entry saved in the same transaction as its new account, dated on the account's setup / payment day. */
export interface InitialEntry {
  group: CashGroup;
  kind: string;
  /** Exact decimal text with two places. */
  amount: string;
  status: CashStatus;
}

const read = (raw: unknown, key: string) => {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" ? value.trim() : "";
};
const positive = (money: string) => /[1-9]/.test(money);

/**
 * Validates the initial fee and deposit of a new account on the server. A prop account takes a paid fee, a live account a paid fee and
 * an actual broker deposit. The opening balance and the nominal size are account baselines, never a deposit. A demo account's money is
 * virtual, so it takes neither.
 */
export function parseInitialRecords(raw: unknown, account: Pick<AccountValues, "type" | "environment" | "openedOn">): { error: string } | { value: InitialEntry[] } {
  const prop = account.type !== "Personal Live";
  const feeType = read(raw, "feeType");
  const fee = exactMoney(read(raw, "fee") || "0");
  const deposit = exactMoney(read(raw, "deposit") || "0");
  if (fee === null || deposit === null) return { error: "Enter valid non-negative amounts with two decimals maximum." };
  if (prop && positive(deposit)) return { error: "A prop account takes no broker deposit: its size is the firm's allocation, not your cash." };
  const paidFee = positive(fee);
  if (paidFee && !(prop ? PROP_FEES : LIVE_FEES).includes(feeType)) return { error: "Choose a valid expense category." };
  if (!paidFee && !positive(deposit)) return { value: [] };
  if (account.environment === "demo") {
    return { error: "A demo account holds virtual money only, so it takes no fee or deposit. Record a real cost as a general expense." };
  }
  if (!account.openedOn) return { error: "Enter the setup / payment date of the fee or deposit." };
  return {
    value: [
      ...(paidFee ? [{ group: prop ? "expense" : "liveExpense", kind: feeType, amount: fee, status: "Paid" } as const] : []),
      ...(positive(deposit) ? [{ group: "transfer", kind: "Deposit", amount: deposit, status: "Settled" } as const] : []),
    ],
  };
}
