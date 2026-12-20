import type { Account, CashRecord, Certificate, JournalEntry, Trade } from "@/lib/domain/types";

export interface AccountLinks {
  trades: number;
  financialRecords: number;
  certificates: number;
  journalRecords: number;
}

interface LinkData {
  trades: readonly Trade[];
  cash: readonly CashRecord[];
  certificates: readonly Certificate[];
  journal: Record<string, JournalEntry>;
}

/** Records that belong to one account. A journal record counts once it holds a note, a lesson or an image. */
export function accountLinks(accountId: string, { trades, cash, certificates, journal }: LinkData): AccountLinks {
  const ofAccount = trades.filter((t) => t.account === accountId);
  return {
    trades: ofAccount.length,
    financialRecords: cash.filter((r) => r.account === accountId).length,
    certificates: certificates.filter((c) => c.account === accountId).length,
    journalRecords: ofAccount.filter(({ id }) => {
      const entry = journal[id];
      return Boolean(entry && (entry.notes || entry.lesson || entry.images.length));
    }).length,
  };
}

export const hasLinks = (links: AccountLinks) => Object.values(links).some((count) => count > 0);

/** Text the owner must enter, character for character, to delete the account. */
export const deletePhrase = (account: Account) => `DELETE ${account.label}`;
