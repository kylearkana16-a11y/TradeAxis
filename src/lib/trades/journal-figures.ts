import type { Account, Trade } from "@/lib/domain/types";
import { realizedR } from "@/lib/finance/r-multiple";

/**
 * Automatic journal figures of one closed trade (P2F-R), from recorded values only. Missing inputs give null (shown as N/A); nothing
 * is inferred from the result. Realized R stays the shared engine's `realizedR` (net P&L ÷ original monetary risk).
 */

export type TradeOutcome = "Win" | "Loss" | "Break-even";

/** Sign of the net realized P&L after costs. */
export const tradeOutcome = (net: number): TradeOutcome => (net > 0 ? "Win" : net < 0 ? "Loss" : "Break-even");

/** Initial risk as a percentage of the account's nominal size; null when either is missing. */
export function riskPercent(trade: Pick<Trade, "initialRisk" | "native">, account: Pick<Account, "size">): number | null {
  // Risk and account size are both in the account's currency.
  const risk = (trade.native ?? trade).initialRisk;
  const size = account.size;
  return risk && risk > 0 && size && size > 0 ? (risk / size) * 100 : null;
}

/**
 * Achieved reward-to-risk: the net profit of a winning trade per 1 of original risk. A loss or a break-even achieved no reward, and a
 * missing risk is unknown: both null. It never replaces the signed realized R.
 */
export function achievedRr(trade: Pick<Trade, "net" | "initialRisk">): number | null {
  const r = realizedR(trade);
  return r !== null && r > 0 ? r : null;
}
