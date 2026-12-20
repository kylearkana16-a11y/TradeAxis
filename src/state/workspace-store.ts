import { useMemo } from "react";
import type { Account, CashRecord, Certificate, JournalEntry, Settlement, Strategy, Trade, TradeRisk, TraderProfile } from "@/lib/domain/types";
import { attributeTrades, defaultAssignments } from "@/lib/finance/attribution";
import { applyTradeRisks } from "@/lib/finance/r-multiple";
import { applySettlements } from "@/lib/finance/settlement";
import { fixtureAccounts } from "@/lib/fixtures/accounts";
import { fixtureCash } from "@/lib/fixtures/cash";
import { fixtureProfile } from "@/lib/fixtures/profile";
import { fixtureStrategies } from "@/lib/fixtures/strategies";
import { fixtureTrades } from "@/lib/fixtures/trades";
import { newTrades, type TradeDraft } from "@/lib/imports";
import { browserRepository as repository, type WorkspaceRecords } from "@/lib/storage/workspace-repository";
import { createStore } from "./create-store";

interface WorkspaceState extends WorkspaceRecords {
  hydrated: boolean;
  storageAvailable: boolean;
  /** Record kinds whose latest change is held in memory only. */
  unsaved: string[];
}

/** `accounts`, `cash` and `trades` here hold only owner-entered records; fixtures are merged in useWorkspace. */
const store = createStore<WorkspaceState>({
  accounts: [],
  cash: [],
  settlements: {},
  trades: [],
  strategies: fixtureStrategies,
  assignments: {},
  attribution: {},
  tradeRisks: {},
  journal: {},
  certificates: [],
  profile: fixtureProfile,
  hydrated: false,
  storageAvailable: true,
  unsaved: [],
});

export function hydrateWorkspace() {
  if (store.get().hydrated) return;
  const { records, available } = repository.load();
  if (!records.strategies?.length) delete records.strategies;
  store.set({
    ...records,
    profile: { ...fixtureProfile, ...records.profile },
    hydrated: true,
    storageAvailable: available,
  });
}

export function useWorkspace() {
  const state = store.use();
  return useMemo(() => {
    const accounts = [...fixtureAccounts, ...state.accounts];
    return {
      ...state,
      accounts,
      cash: applySettlements([...fixtureCash, ...state.cash], state.settlements),
      trades: applyTradeRisks(attributeTrades([...fixtureTrades, ...state.trades], state.attribution, state.strategies), state.tradeRisks),
      assignments: { ...defaultAssignments(accounts, fixtureTrades), ...state.assignments },
    };
  }, [state]);
}

export type Workspace = ReturnType<typeof useWorkspace>;

export const emptyJournal: JournalEntry = { notes: "", lesson: "", images: [] };

/** Updates memory first, then storage. Returns whether the change was stored. */
function commit(patch: Partial<WorkspaceRecords>): boolean {
  const storageAvailable = repository.save(patch);
  const keys = Object.keys(patch);
  const others = store.get().unsaved.filter((key) => !keys.includes(key));
  store.set({ ...patch, storageAvailable, unsaved: storageAvailable ? others : [...others, ...keys] });
  return storageAvailable;
}

export const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function addAccount(account: Account, records: CashRecord[], strategyIds: string[]): boolean {
  const { accounts, cash, assignments } = store.get();
  return commit({
    accounts: [...accounts, account],
    cash: [...cash, ...records],
    assignments: { ...assignments, [account.id]: strategyIds },
  });
}

export const addCashRecord = (record: CashRecord) => commit({ cash: [...store.get().cash, record] });

/** Records when a pending payout was received. One settled in another tab is read back first and keeps its receipt. */
export function settlePayout(pendingId: string, settlement: Settlement): boolean {
  const saved = repository.load().records.settlements;
  return commit({ settlements: { [pendingId]: settlement, ...store.get().settlements, ...saved } });
}

/**
 * Adds reviewed trades and never changes an existing one. Trades imported in another tab are read back
 * first, so they are neither overwritten nor duplicated.
 */
export function importTrades(drafts: readonly TradeDraft[]) {
  const saved = repository.load().records.trades ?? [];
  const savedIds = new Set(saved.map((t) => t.id));
  const imported: Trade[] = [...saved, ...store.get().trades.filter((t) => !savedIds.has(t.id))];
  const added = newTrades(drafts, [...fixtureTrades, ...imported]);
  const stored = commit({ trades: [...imported, ...added] });
  return { stored, added: added.length, skipped: drafts.length - added.length };
}

export const assignStrategies = (accountId: string, strategyIds: string[]) =>
  commit({ assignments: { ...store.get().assignments, [accountId]: strategyIds } });

/** Saves a strategy and the exact set of accounts planned for it. Trade attribution is untouched. */
export function saveStrategy(strategy: Strategy, accountIds: string[], workspace: Workspace): boolean {
  const { strategies } = store.get();
  const exists = strategies.some((s) => s.id === strategy.id);
  const assignments = Object.fromEntries(
    workspace.accounts.map((a) => {
      const others = (workspace.assignments[a.id] ?? []).filter((id) => id !== strategy.id);
      return [a.id, accountIds.includes(a.id) ? [...others, strategy.id] : others];
    }),
  );
  return commit({
    strategies: exists ? strategies.map((s) => (s.id === strategy.id ? strategy : s)) : [...strategies, strategy],
    assignments,
  });
}

export const attributeTrade = (tradeId: string, strategyId: string | null) =>
  commit({ attribution: { ...store.get().attribution, [tradeId]: strategyId } });

export const saveTradeRisk = (tradeId: string, risk: TradeRisk) =>
  commit({ tradeRisks: { ...store.get().tradeRisks, [tradeId]: risk } });

export function updateJournal(tradeId: string, change: (entry: JournalEntry) => JournalEntry): boolean {
  const { journal } = store.get();
  return commit({ journal: { ...journal, [tradeId]: change(journal[tradeId] ?? emptyJournal) } });
}

export const saveProfile = (patch: Partial<TraderProfile>) => commit({ profile: { ...store.get().profile, ...patch } });

export const addCertificate = (certificate: Certificate) =>
  commit({ certificates: [...store.get().certificates, certificate] });

export const removeCertificate = (id: string) =>
  commit({ certificates: store.get().certificates.filter((c) => c.id !== id) });
