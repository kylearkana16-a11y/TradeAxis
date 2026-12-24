import { DEMO_TODAY } from "@/lib/dates";
import type { Account } from "@/lib/domain/types";
import { formatMoney, formatUsd } from "@/lib/format";
import { accountCurrency, convertCurrent, type RateBook } from "./fx";

/**
 * P2I-R2: a current value of an account (balance, equity, margin, floating P&L of its latest snapshot) for display in the reporting
 * currency, converted with the latest verified rate of the pair. Without a rate it stays in the account's own currency, labelled with
 * it, never converted 1:1 and never hidden.
 */
export function currentValueText(value: number | null | undefined, account: Pick<Account, "currency">, book: RateBook, to: string, signed = false, asOf = DEMO_TODAY): string {
  if (value == null) return formatUsd(null);
  const from = accountCurrency(account);
  if (from === to) return formatUsd(value, signed);
  const converted = convertCurrent(book, value, from, to, asOf);
  return converted.amount !== null ? formatUsd(converted.amount, signed) : `${formatMoney(value, from, signed)} ${from}`;
}
