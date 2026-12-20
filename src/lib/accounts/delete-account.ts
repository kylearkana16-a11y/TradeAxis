import type { Account, CashRecord, Trade } from "@/lib/domain/types";
import { isGeneral } from "@/lib/finance/cash";
import type { WorkspaceRecords } from "@/lib/storage/workspace-repository";

/** Everything stored that an account deletion can touch, plus the sample records it has to look through. */
type Stored = Pick<
  WorkspaceRecords,
  | "accounts" | "accountEdits" | "archived" | "deletedAccounts" | "cash" | "cashEdits" | "deletedCash" | "settlements" | "trades" | "assignments"
  | "attribution" | "tradeRisks" | "journal" | "certificates" | "goals"
>;

const without = <T>(map: Record<string, T>, ids: ReadonlySet<string>): Record<string, T> =>
  Object.fromEntries(Object.entries(map).filter(([id]) => !ids.has(id)));

/** Sample records with the owner's corrections applied and the deleted ones left out. */
export const sampleCash = (cash: readonly CashRecord[], { cashEdits, deletedCash }: Pick<WorkspaceRecords, "cashEdits" | "deletedCash">): CashRecord[] =>
  cash.filter((r) => !deletedCash.includes(r.id)).map((r) => cashEdits[r.id] ?? r);

/** Removes records of deleted accounts. A general expense that was only linked to one is kept without the link. */
export const dropDeleted = <T extends CashRecord | Trade>(records: readonly T[], deleted: readonly string[]): T[] =>
  deleted.length
    ? records.flatMap((r): T[] => {
        if (!deleted.includes(r.account)) return [r];
        return "group" in r && isGeneral(r) ? [{ ...r, account: "" }] : [];
      })
    : [...records];

/**
 * Cascade policy for a permanent deletion: the account and everything only it owns are removed (trades with their journal, risk and
 * strategy tag, financial records, settlements, certificates, goals, strategy plan). Strategies, general expenses and other accounts stay.
 * Sample records live in code, so `deletedAccounts` keeps them from coming back after a reload.
 */
export function cascadeDelete(id: string, stored: Stored, sample: { accounts: readonly Account[]; trades: readonly Trade[]; cash: readonly CashRecord[] }): Stored {
  const account = new Set([id]);
  const owned = <T extends { id: string; account: string }>(records: readonly T[]) => new Set(records.filter((r) => r.account === id).map((r) => r.id));
  const trades = owned([...sample.trades, ...stored.trades]);
  const samples = sampleCash(sample.cash, stored);
  const cash = owned([...samples, ...stored.cash].filter((r) => !isGeneral(r)));
  const edits = Object.values(stored.cashEdits).filter((r) => !cash.has(r.id));
  return {
    accounts: stored.accounts.filter((a) => a.id !== id),
    accountEdits: without(stored.accountEdits, account),
    archived: without(stored.archived, account),
    deletedAccounts: sample.accounts.some((a) => a.id === id) ? [...new Set([...stored.deletedAccounts, id])] : stored.deletedAccounts,
    cash: dropDeleted(stored.cash, [id]),
    cashEdits: Object.fromEntries(dropDeleted(edits, [id]).map((r) => [r.id, r])),
    deletedCash: [...new Set([...stored.deletedCash, ...samples.filter((r) => cash.has(r.id)).map((r) => r.id)])],
    settlements: without(stored.settlements, cash),
    trades: stored.trades.filter((t) => t.account !== id),
    assignments: without(stored.assignments, account),
    attribution: without(stored.attribution, trades),
    tradeRisks: without(stored.tradeRisks, trades),
    journal: without(stored.journal, trades),
    certificates: stored.certificates.filter((c) => c.account !== id),
    goals: stored.goals.filter((g) => g.scope !== id),
  };
}
