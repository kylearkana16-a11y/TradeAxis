import { useMemo } from "react";
import type { Account, CashRecord, Certificate, Goal, JournalEntry, Settlement, Settlements, Strategy, Trade, TradeRisk, TraderProfile } from "@/lib/domain/types";
import { accountLinks, sameLinks, type AccountLinks } from "@/lib/accounts/account-links";
import { cascadeDelete, dropDeleted, sampleCash } from "@/lib/accounts/delete-account";
import { toAccount, type AccountRecord, type FirmRecord } from "@/lib/accounts/account-input";
import type { AccountEdit } from "@/lib/accounts/edit-account";
import { UNASSIGNED } from "@/lib/analytics/query";
import { DEMO_TODAY } from "@/lib/dates";
import { attributeTrades, defaultAssignments } from "@/lib/finance/attribution";
import { applyTradeRisks } from "@/lib/finance/r-multiple";
import { applySettlements } from "@/lib/finance/settlement";
import { fixtureAccounts, fixtureCash, fixtureProfile, fixtureStrategies, fixtureTrades } from "@/lib/fixtures";
import { newTrades, type TradeDraft } from "@/lib/imports";
import { PERSONAL } from "@/lib/mode";
import { browserRepository, memoryRepository, type WorkspaceRecords } from "@/lib/storage/workspace-repository";
import { createStore } from "./create-store";
import { forgetAccount } from "./ui-store";

const repository = PERSONAL ? memoryRepository : browserRepository;

/** Where the saved accounts of a personal workspace stand. The demo is always ready. */
export type AccountsStatus = "loading" | "ready" | "error" | "denied";

/** What the server read for the first page of a personal visit. */
export type AccountStart =
  | { status: "ready"; firms: FirmRecord[]; accounts: AccountRecord[]; cash: CashRecord[]; settlements: Settlements }
  | { status: "error" | "denied" };

interface WorkspaceState extends WorkspaceRecords {
  /** Saved prop firms of a personal workspace, with or without accounts. The demo derives firms from account names. */
  firms: FirmRecord[];
  accountsStatus: AccountsStatus;
  hydrated: boolean;
  storageAvailable: boolean;
  /** Record kinds whose latest change is held in memory only. */
  unsaved: string[];
}

/** `accounts`, `cash` and `trades` here hold only owner-entered records; fixtures are merged in useWorkspace. */
const store = createStore<WorkspaceState>({
  accounts: [],
  accountEdits: {},
  archived: {},
  deletedAccounts: [],
  cash: [],
  cashEdits: {},
  deletedCash: [],
  settlements: {},
  trades: [],
  strategies: fixtureStrategies,
  assignments: {},
  attribution: {},
  tradeRisks: {},
  journal: {},
  certificates: [],
  goals: [],
  profile: fixtureProfile,
  firms: [],
  // A personal page never shows an empty workspace before its accounts have been read.
  accountsStatus: PERSONAL ? "loading" : "ready",
  hydrated: false,
  storageAvailable: true,
  unsaved: [],
});

/**
 * `owner` holds the profile of the signed-in owner and `saved` the accounts read on the server, in personal mode only. A failed read
 * leaves the accounts empty with its status, so no page mistakes it for an empty workspace, and nothing synthetic takes their place.
 */
export function hydrateWorkspace(owner?: Partial<TraderProfile>, saved?: AccountStart) {
  if (store.get().hydrated) return;
  const { records, available } = repository.load();
  if (!records.strategies?.length) delete records.strategies;
  store.set({
    ...records,
    ...(saved?.status === "ready" && { accounts: saved.accounts.map(toAccount), firms: saved.firms, cash: saved.cash, settlements: saved.settlements }),
    ...(saved && { accountsStatus: saved.status }),
    profile: { ...fixtureProfile, ...records.profile, ...owner },
    hydrated: true,
    storageAvailable: available,
  });
}

const byName = (a: FirmRecord, b: FirmRecord) => a.name.localeCompare(b.name);

/** Personal mode: puts the server's newest version of these accounts and firms in place. Ids never change, so links stay. */
export function putSaved({ accounts = [], firms = [] }: { accounts?: AccountRecord[]; firms?: FirmRecord[] }) {
  const state = store.get();
  const fresh = new Map(accounts.map((r) => [r.id, toAccount(r)]));
  const kept = state.accounts.map((a) => fresh.get(a.id) ?? a);
  const added = [...fresh.values()].filter((a) => !state.accounts.some((k) => k.id === a.id));
  const known = new Map(firms.map((f) => [f.id, f]));
  const nextFirms = [...state.firms.map((f) => known.get(f.id) ?? f), ...firms.filter((f) => !state.firms.some((k) => k.id === f.id))];
  store.set({ accounts: accounts.length ? [...kept, ...added] : state.accounts, firms: firms.length ? nextFirms.sort(byName) : state.firms });
}

/**
 * Personal mode: the server's newest version of these financial records, and its settlements when the answer carries them. Ids never
 * change, so an edited record replaces its old version in place.
 */
export function putSavedCash(records: readonly CashRecord[], settlements?: Settlements) {
  const { cash } = store.get();
  const fresh = new Map(records.map((r) => [r.id, r]));
  store.set({
    cash: [...cash.map((r) => fresh.get(r.id) ?? r), ...records.filter((r) => !cash.some((k) => k.id === r.id))],
    ...(settlements && { settlements }),
  });
}

/** Personal mode: a financial record the server deleted, with the settlements that remain after the database's cascade. */
export const dropSavedCash = (id: string, settlements: Settlements) =>
  store.set({ cash: store.get().cash.filter((r) => r.id !== id), settlements });

/** Personal mode: a settlement the server saved. */
export const putSavedSettlement = (pendingId: string, settlement: Settlement) =>
  store.set({ settlements: { ...store.get().settlements, [pendingId]: settlement } });

/** Personal mode: a firm the server deleted. It had no account. */
export const dropFirm = (id: string) => store.set({ firms: store.get().firms.filter((f) => f.id !== id) });

/**
 * Personal mode: the server deleted the account. Records of this visit that only it owned go too, with the same cascade as the demo,
 * and every filter that pointed at it returns to all accounts.
 */
export function dropSavedAccount(id: string) {
  forgetAccount(id);
  store.set(cascadeDelete(id, store.get(), { accounts: fixtureAccounts, trades: fixtureTrades, cash: fixtureCash }));
}

/** Returns the last result while every input is the same object. Records are replaced, never changed in place. */
function remember<A extends unknown[], R>(compute: (...inputs: A) => R): (...inputs: A) => R {
  let last: { inputs: A; result: R } | undefined;
  return (...inputs) => {
    if (!last || inputs.some((input, i) => !Object.is(input, last!.inputs[i]))) last = { inputs, result: compute(...inputs) };
    return last.result;
  };
}

type Part<K extends keyof WorkspaceState> = WorkspaceState[K];

const mergeAccounts = remember((deleted: string[], edits: Part<"accountEdits">, added: Account[], archived: Part<"archived">) => {
  const samples = fixtureAccounts.filter((a) => !deleted.includes(a.id)).map((a) => ({ ...a, ...edits[a.id] }));
  return [...samples, ...added].map((a) => (archived[a.id] ? { ...a, archivedAt: archived[a.id] } : a));
});
const mergeTrades = remember(
  (deleted: string[], imported: Trade[], attribution: Part<"attribution">, strategies: Strategy[], risks: Part<"tradeRisks">) =>
    applyTradeRisks(attributeTrades([...dropDeleted(fixtureTrades, deleted), ...imported], attribution, strategies), risks),
);
const mergeCash = remember(
  (deleted: string[], cashEdits: Part<"cashEdits">, deletedCash: string[], own: CashRecord[], settlements: Part<"settlements">) =>
    applySettlements([...dropDeleted(sampleCash(fixtureCash, { cashEdits, deletedCash }), deleted), ...own], settlements),
);

/** Merges the sample records with the owner's. A journal note or an attachment leaves accounts, trades and cash as they are. */
function merge(state: WorkspaceState) {
  const { deletedAccounts: deleted } = state;
  const accounts = mergeAccounts(deleted, state.accountEdits, state.accounts, state.archived);
  return {
    ...state,
    accounts,
    cash: mergeCash(deleted, state.cashEdits, state.deletedCash, state.cash, state.settlements),
    trades: mergeTrades(deleted, state.trades, state.attribution, state.strategies, state.tradeRisks),
    assignments: { ...defaultAssignments(accounts, fixtureTrades), ...state.assignments },
  };
}

export type Workspace = ReturnType<typeof merge>;

let merged: { state: WorkspaceState; workspace: Workspace } | undefined;

/** Every record change replaces the store's state, so the merged result is valid for exactly one state. All components share it. */
function workspaceOf(state: WorkspaceState): Workspace {
  if (merged?.state !== state) merged = { state, workspace: merge(state) };
  return merged.workspace;
}

export const useWorkspace = (): Workspace => workspaceOf(store.use());

/** The current workspace outside React. */
export const getWorkspace = (): Workspace => workspaceOf(store.get());

/** The workspace with the trades of one strategy, for pages opened from a strategy scope. An unknown strategy shows everything. */
export function useTaggedWorkspace(requested: string | null) {
  const workspace = useWorkspace();
  return useMemo(() => {
    const strategy = requested === UNASSIGNED ? "Unassigned" : workspace.strategies.find((s) => s.id === requested)?.name;
    if (!strategy || !requested) return { workspace, strategy: "", strategyId: "all" };
    const trades = workspace.trades.filter((t) => (t.strategyId ?? UNASSIGNED) === requested);
    return { workspace: { ...workspace, trades }, strategy, strategyId: requested };
  }, [workspace, requested]);
}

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

/**
 * Newest version of one record kind. Another tab may have changed it, so storage is read again, except when this tab holds a
 * change that could not be stored.
 */
function latest<K extends keyof WorkspaceRecords>(kind: K): WorkspaceRecords[K] {
  const state = store.get();
  return state.unsaved.includes(kind) ? state[kind] : (repository.load().records[kind] ?? state[kind]);
}

type ChangeOutcome = "saved" | "session" | "missing";

/** Changes an account's details. Its records refer to the account by id, so none of them change. */
export function updateAccount(id: string, edit: AccountEdit): ChangeOutcome {
  const accounts = latest("accounts");
  const added = accounts.some((a) => a.id === id);
  if (!added && !fixtureAccounts.some((a) => a.id === id)) return "missing";
  const stored = added
    ? commit({ accounts: accounts.map((a) => (a.id === id ? { ...a, ...edit } : a)) })
    : commit({ accountEdits: { ...latest("accountEdits"), [id]: edit } });
  return stored ? "saved" : "session";
}

/** Archiving only sets a date. Trades, financial records and every historical total stay as they are. */
export function setArchived(id: string, archive: boolean): boolean {
  const archived = { ...latest("archived") };
  if (archive) archived[id] = DEMO_TODAY;
  else delete archived[id];
  return commit({ archived });
}

/**
 * Permanently deletes an account and everything only it owns. The records are counted again here, from the newest data. When they
 * differ from the counts the owner confirmed, nothing is deleted and the new counts are shown.
 */
export function deleteAccount(id: string, confirmed: AccountLinks): ChangeOutcome | "changed" {
  const stored = {
    accounts: latest("accounts"),
    accountEdits: latest("accountEdits"),
    archived: latest("archived"),
    deletedAccounts: latest("deletedAccounts"),
    cash: latest("cash"),
    cashEdits: latest("cashEdits"),
    deletedCash: latest("deletedCash"),
    settlements: latest("settlements"),
    trades: latest("trades"),
    assignments: latest("assignments"),
    attribution: latest("attribution"),
    tradeRisks: latest("tradeRisks"),
    journal: latest("journal"),
    certificates: latest("certificates"),
    goals: latest("goals"),
  };
  const sample = fixtureAccounts.some((a) => a.id === id) && !stored.deletedAccounts.includes(id);
  if (!sample && !stored.accounts.some((a) => a.id === id)) return "missing";
  const links = accountLinks(id, {
    trades: [...fixtureTrades, ...stored.trades],
    cash: applySettlements([...sampleCash(fixtureCash, stored), ...stored.cash], stored.settlements),
    certificates: stored.certificates,
    journal: stored.journal,
    goals: stored.goals,
  });
  if (!sameLinks(links, confirmed)) {
    store.set(stored);
    return "changed";
  }
  forgetAccount(id);
  return commit(cascadeDelete(id, stored, { accounts: fixtureAccounts, trades: fixtureTrades, cash: fixtureCash })) ? "saved" : "session";
}

export const addCashRecord = (record: CashRecord) => commit({ cash: [...latest("cash"), record] });

/**
 * Saves a corrected record. For a payout settled from a pending entry, the entry keeps its original date and the settlement gets the
 * corrected receipt date, so it still counts once.
 */
export function updateCashRecord({ pendingSince, ...record }: CashRecord): boolean {
  const cash = latest("cash");
  const settlements = latest("settlements");
  const settled = pendingSince !== undefined && settlements[record.id] !== undefined;
  const base: CashRecord = settled ? { ...record, group: "pending", status: "Pending", date: pendingSince } : record;
  return commit({
    ...(cash.some((r) => r.id === record.id)
      ? { cash: cash.map((r) => (r.id === record.id ? base : r)) }
      : { cashEdits: { ...latest("cashEdits"), [record.id]: base } }),
    ...(settled && { settlements: { ...settlements, [record.id]: { receivedDate: record.date } } }),
  });
}

/** Permanently deletes one record and every settlement that refers to it. A payout it had settled becomes pending again. */
export function deleteCashRecord(id: string): ChangeOutcome {
  const cash = latest("cash");
  const deletedCash = latest("deletedCash");
  const own = cash.some((r) => r.id === id);
  if (!own && (deletedCash.includes(id) || !fixtureCash.some((r) => r.id === id))) return "missing";
  const cashEdits = { ...latest("cashEdits") };
  delete cashEdits[id];
  const settlements = Object.fromEntries(Object.entries(latest("settlements")).filter(([key, s]) => key !== id && s.recordId !== id));
  const stored = commit({ cash: cash.filter((r) => r.id !== id), cashEdits, settlements, ...(!own && { deletedCash: [...deletedCash, id] }) });
  return stored ? "saved" : "session";
}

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

export function saveGoal(goal: Goal): boolean {
  const goals = latest("goals");
  return commit({ goals: goals.some((g) => g.id === goal.id) ? goals.map((g) => (g.id === goal.id ? goal : g)) : [...goals, goal] });
}

export const deleteGoal = (id: string) => commit({ goals: latest("goals").filter((g) => g.id !== id) });

/** Status of the saved accounts and the saved prop firms, without the rest of the workspace. */
export const useWorkspaceStatus = () => store.usePick("accountsStatus").accountsStatus;
export const useFirms = () => store.usePick("firms").firms;
