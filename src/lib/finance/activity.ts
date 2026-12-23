import type { Account, AccountScope, EnvironmentScope, CashRecord, Trade } from "@/lib/domain/types";
import { inRange, type DateRange } from "@/lib/analytics/returns";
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

/** Activity of a day, a month (by date prefix) or a date range for the accounts in scope. Trades follow the environment; cash is real only. */
export function activityFor(when: string | DateRange, scope: AccountScope, data: ActivityData, environment: EnvironmentScope = "real"): Activity {
  const dated = <T extends { date: string }>(records: T[]) => (typeof when === "string" ? records.filter((r) => r.date.startsWith(when)) : inRange(records, when));
  return summarizeActivity(
    forAccounts(dated(data.trades), accountsInScope(data.accounts, scope, environment)),
    cashInScope(dated(data.cash), data.accounts, scope),
  );
}
