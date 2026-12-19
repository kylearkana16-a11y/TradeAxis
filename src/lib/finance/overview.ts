import type { Account, CashRecord, Period, Trade } from "@/lib/domain/types";
import { inGroup, liveFunding, propCash, settledPropCash, signedAmount } from "./cash";
import { accountsInScope, forAccounts, inPeriod } from "./scope";
import { cumulativeByDate, tradeStats } from "./trading";

export type FinanceType = "prop" | "live";

interface OverviewInput {
  accounts: readonly Account[];
  trades: readonly Trade[];
  cash: readonly CashRecord[];
  period: Period;
  type: FinanceType;
  /** "all" or an account id of the selected finance type. */
  accountId: string;
}

/** Every Overview figure, derived from one finance type, account and period. */
export function overviewData({ accounts, trades, cash, period, type, accountId }: OverviewInput) {
  const choices = accountsInScope(accounts, type);
  const selected = choices.some((a) => a.id === accountId) ? accountId : "all";
  const shown = selected === "all" ? choices : accountsInScope(choices, selected);
  const scopedTrades = forAccounts(inPeriod(trades, period), shown);
  const scopedCash = forAccounts(inPeriod(cash, period), shown);
  const cashFlow = type === "prop" ? settledPropCash(scopedCash) : inGroup(scopedCash, "transfer");
  return {
    choices,
    selected,
    scope: selected === "all" ? type : selected,
    stats: tradeStats(scopedTrades),
    prop: propCash(scopedCash),
    live: liveFunding(scopedCash),
    pnlPoints: cumulativeByDate(scopedTrades, (t) => t.net),
    cashPoints: cumulativeByDate(cashFlow, signedAmount),
    accounts: shown.map((account) => ({ account, stats: tradeStats(forAccounts(scopedTrades, [account])) })),
  };
}

export type OverviewData = ReturnType<typeof overviewData>;
