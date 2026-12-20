import type { Account, AccountScope, CashRecord, Trade } from "@/lib/domain/types";
import { inGroup, liveFunding, propCash, settledPropCash } from "./cash";
import { financialSummary } from "./summary";
import { sumBy } from "./money";
import { accountsInScope, cashInScope, forAccounts } from "./scope";

/** Trading P&L and each kind of cash activity, kept as separate figures. */
export function summarizeActivity(trades: Trade[], cash: CashRecord[]) {
  return {
    trades,
    cash,
    net: sumBy(trades, (t) => t.net),
    prop: propCash(cash),
    live: liveFunding(cash),
    overhead: financialSummary(cash).general,
    overheadRefunds: financialSummary(cash).generalRefunds,
    has: {
      prop: settledPropCash(cash).length > 0,
      transfers: inGroup(cash, "transfer").length > 0,
      overhead: inGroup(cash, "overhead").length > 0,
      liveExpenses: inGroup(cash, "liveExpense").length > 0,
    },
  };
}

export type Activity = ReturnType<typeof summarizeActivity>;

interface ActivityData {
  accounts: Account[];
  trades: Trade[];
  cash: CashRecord[];
}

/** Activity whose date starts with `datePrefix` (a day or a month) for the accounts in scope. */
export function activityFor(datePrefix: string, scope: AccountScope, data: ActivityData): Activity {
  const dated = <T extends { date: string }>(records: T[]) => records.filter((r) => r.date.startsWith(datePrefix));
  return summarizeActivity(
    forAccounts(dated(data.trades), accountsInScope(data.accounts, scope)),
    cashInScope(dated(data.cash), data.accounts, scope),
  );
}
