import type { Account, CashRecord, Certificate, Goal, JournalEntry, Trade } from "@/lib/domain/types";
import { isGeneral } from "@/lib/finance/cash";

export interface AccountLinks {
  trades: number;
  financialRecords: number;
  certificates: number;
  journalRecords: number;
  goals: number;
  /** General expenses linked to the account. A deletion removes the link and keeps the expense. */
  generalExpenses: number;
}

interface LinkData {
  trades: readonly Trade[];
  cash: readonly CashRecord[];
  certificates: readonly Certificate[];
  journal: Record<string, JournalEntry>;
  goals: readonly Goal[];
}

/** Records that belong to one account. A journal record counts once it holds a note, a lesson or an image. */
export function accountLinks(accountId: string, { trades, cash, certificates, journal, goals }: LinkData): AccountLinks {
  const ofAccount = trades.filter((t) => t.account === accountId);
  const records = cash.filter((r) => r.account === accountId);
  return {
    trades: ofAccount.length,
    financialRecords: records.filter((r) => !isGeneral(r)).length,
    certificates: certificates.filter((c) => c.account === accountId).length,
    journalRecords: ofAccount.filter(({ id }) => {
      const entry = journal[id];
      return Boolean(entry && (entry.notes || entry.lesson || entry.improvements || entry.images.length));
    }).length,
    goals: goals.filter((g) => g.scope === accountId).length,
    generalExpenses: records.filter(isGeneral).length,
  };
}

export const sameLinks = (a: AccountLinks, b: AccountLinks) => Object.entries(a).every(([key, count]) => b[key as keyof AccountLinks] === count);

/** Text the owner must enter, character for character, to delete the account. */
export const deletePhrase = (account: Account) => `DELETE ${account.label}`;
