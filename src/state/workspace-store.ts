import { useMemo } from "react";
import type { Account, CashRecord, Certificate, EvidenceFile, ExchangeRate, FxStatus, Goal, JournalEntry, JournalImage, Settlement, SettlementReversal, Settlements, Strategy, StrategyAssignments, StoredImage, Trade, TradeRisk, TraderProfile } from "@/lib/domain/types";
import { accountLinks, sameLinks, type AccountLinks } from "@/lib/accounts/account-links";
import { cascadeDelete, dropDeleted, sampleCash } from "@/lib/accounts/delete-account";
import { toAccount, type AccountRecord, type FirmRecord } from "@/lib/accounts/account-input";
import type { AccountEdit } from "@/lib/accounts/edit-account";
import { UNASSIGNED } from "@/lib/analytics/query";
import { DEMO_TODAY } from "@/lib/dates";
import { attributeTrades, defaultAssignments } from "@/lib/finance/attribution";
import { signedAmount } from "@/lib/finance/cash";
import { DEFAULT_REPORTING_CURRENCY, isCurrency } from "@/lib/finance/currency";
import { conversionGaps, rateBook, toReportingCash, toReportingTrades, type RateBook } from "@/lib/finance/fx";
import { applyTradeRisks } from "@/lib/finance/r-multiple";
import { applyReportingCurrency } from "@/lib/finance/reporting";
import { applySettlements, hasSettlementHistory, normalizeSettlements, payoutsOf, receiptKey } from "@/lib/finance/settlement";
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
  | {
      status: "ready";
      firms: FirmRecord[];
      accounts: AccountRecord[];
      cash: CashRecord[];
      settlements: Settlements;
      /** P2F: saved trades (strategy and risk included), strategies with archived ones, account plans and journal notes. */
      trades: Trade[];
      strategies: Strategy[];
      assignments: StrategyAssignments;
      journal: Record<string, JournalEntry>;
      /** P2G-R: the workspace's reporting currency and every exchange rate, superseded revisions included. */
      reportingCurrency: string;
      rates: ExchangeRate[];
      /** P2I-R2: automatic rate status and display-only (provisional, stale) rates of the last refresh. */
      fx?: FxStatus | null;
      transientRates?: ExchangeRate[];
      /** P2H: saved certificates; their files are private. */
      certificates: Certificate[];
    }
  | { status: "error" | "denied" };

interface WorkspaceState extends WorkspaceRecords {
  /** Saved prop firms of a personal workspace, with or without accounts. The demo derives firms from account names. */
  firms: FirmRecord[];
  accountsStatus: AccountsStatus;
  hydrated: boolean;
  storageAvailable: boolean;
  /** Record kinds whose latest change is held in memory only. */
  unsaved: string[];
  /** P2G-R: totals are shown in this currency, converted with these dated rates. The demo stays in USD without rates. */
  reportingCurrency: string;
  rates: ExchangeRate[];
  fx: FxStatus | null;
  transientRates: ExchangeRate[];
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
  reportingCurrency: DEFAULT_REPORTING_CURRENCY,
  rates: [],
  fx: null,
  transientRates: [],
});

/**
 * `owner` holds the profile of the signed-in owner and `saved` the accounts read on the server, in personal mode only. A failed read
 * leaves the accounts empty with its status, so no page mistakes it for an empty workspace, and nothing synthetic takes their place.
 */
/** Demo only: the visit's reporting currency and rates, in this browser. A personal workspace always reads them from the server. */
const PREVIEW_FX = "tradeaxis.preview.fx";
function previewFx(): { reportingCurrency?: string; rates?: ExchangeRate[] } {
  if (PERSONAL) return {};
  try {
    const raw = JSON.parse(localStorage.getItem(PREVIEW_FX) ?? "{}") as { reportingCurrency?: unknown; rates?: unknown };
    return {
      ...(typeof raw.reportingCurrency === "string" && isCurrency(raw.reportingCurrency) && { reportingCurrency: raw.reportingCurrency }),
      ...(Array.isArray(raw.rates) && { rates: raw.rates as ExchangeRate[] }),
    };
  } catch {
    return {};
  }
}
function keepPreviewFx() {
  if (PERSONAL) return;
  const { reportingCurrency, rates } = store.get();
  try {
    localStorage.setItem(PREVIEW_FX, JSON.stringify({ reportingCurrency, rates }));
  } catch {
    // Storage full or blocked: the change stays for this page only.
  }
}

export function hydrateWorkspace(owner?: Partial<TraderProfile>, saved?: AccountStart) {
  if (store.get().hydrated) return;
  const { records, available } = repository.load();
  if (!records.strategies?.length) delete records.strategies;
  store.set({
    ...records,
    ...(saved?.status === "ready" && {
      accounts: saved.accounts.map(toAccount),
      firms: saved.firms,
      cash: saved.cash,
      settlements: saved.settlements,
      trades: saved.trades,
      strategies: saved.strategies,
      assignments: saved.assignments,
      journal: saved.journal,
      reportingCurrency: saved.reportingCurrency,
      rates: saved.rates,
      fx: saved.fx ?? null,
      transientRates: saved.transientRates ?? [],
      certificates: saved.certificates,
    }),
    ...(saved && { accountsStatus: saved.status }),
    ...previewFx(),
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

/** Personal mode: the server's receipts after a receipt or a reversal was saved. */
export const putSavedSettlements = (settlements: Settlements) => store.set({ settlements });

/** Personal mode: the server's newest version of one trade. Its id never changes, so its journal and links stay. */
export function putSavedTrade(trade: Trade) {
  const { trades } = store.get();
  store.set({ trades: trades.some((t) => t.id === trade.id) ? trades.map((t) => (t.id === trade.id ? trade : t)) : [...trades, trade] });
}

/** Personal mode (P2I): every trade as the server holds it after an import, so all pages recalculate from the saved records. */
export const putSavedTrades = (trades: Trade[]) => store.set({ trades });

/** Personal mode: a trade the server removed (voided). It leaves every view; its saved journal stays on the server. */
export const dropSavedTrade = (id: string) => store.set({ trades: store.get().trades.filter((t) => t.id !== id) });

/** Personal mode: a saved strategy and, when the answer carries them, every account plan. */
export function putSavedStrategy(strategy: Strategy, assignments?: StrategyAssignments) {
  const { strategies } = store.get();
  store.set({
    strategies: strategies.some((s) => s.id === strategy.id) ? strategies.map((s) => (s.id === strategy.id ? strategy : s)) : [...strategies, strategy],
    ...(assignments && { assignments }),
  });
}

/** Personal mode: every account plan after a change. */
export const putSavedAssignments = (assignments: StrategyAssignments) => store.set({ assignments });

/** Personal mode: the saved entry of one trade, its stored screenshots included (P2H: the server returns them unchanged). */
export function putSavedJournal(tradeId: string, entry: JournalEntry) {
  const { journal } = store.get();
  store.set({ journal: { ...journal, [tradeId]: entry } });
}

/* P2H, personal mode: files change on the page only after the server confirmed them. */

export function putJournalImage(tradeId: string, image: JournalImage) {
  const { journal } = store.get();
  const entry = journal[tradeId] ?? emptyJournal;
  store.set({ journal: { ...journal, [tradeId]: { ...entry, images: [...entry.images.filter((i) => i.id !== image.id), image] } } });
}

export function dropJournalImage(tradeId: string, fileId: string) {
  const { journal } = store.get();
  const entry = journal[tradeId];
  if (entry) store.set({ journal: { ...journal, [tradeId]: { ...entry, images: entry.images.filter((i) => i.fileId !== fileId) } } });
}

export function putStrategyImage(strategyId: string, image: StoredImage) {
  store.set({ strategies: store.get().strategies.map((s) => (s.id === strategyId ? { ...s, images: [...s.images.filter((i) => i.fileId !== image.fileId), image] } : s)) });
}

export function dropStrategyImage(strategyId: string, fileId: string) {
  store.set({ strategies: store.get().strategies.map((s) => (s.id === strategyId ? { ...s, images: s.images.filter((i) => i.fileId !== fileId) } : s)) });
}

/** A receipt is evidence only: the record's amounts, dates and statuses stay exactly as they are. */
export function putRecordReceipt(recordId: string, receipt: EvidenceFile | undefined) {
  store.set({
    cash: store.get().cash.map((r) => {
      if (r.id !== recordId) return r;
      const { receipt: _old, ...rest } = r;
      void _old;
      return receipt ? { ...rest, receipt } : rest;
    }),
  });
}

export function putSavedCertificate(certificate: Certificate) {
  const { certificates } = store.get();
  const known = certificates.some((c) => c.id === certificate.id);
  store.set({ certificates: known ? certificates.map((c) => (c.id === certificate.id ? certificate : c)) : [certificate, ...certificates] });
}

export const dropSavedCertificate = (id: string) => store.set({ certificates: store.get().certificates.filter((c) => c.id !== id) });

/** Personal: the saved profile. An empty value shows its placeholder again. */
export const DEFAULT_PROFILE = fixtureProfile;
export const putProfile = (saved: Partial<TraderProfile>) =>
  store.set({ profile: { ...store.get().profile, ...Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, v || fixtureProfile[k as keyof TraderProfile]])) } });
export const putProfilePhoto = (photoFileId: string | undefined) => store.set({ profile: { ...store.get().profile, photo: "", photoFileId } });

/** Personal mode: every exchange rate after one was saved or corrected, and records whose locked rate a correction replaced. */
export function putSavedRates(rates: ExchangeRate[], records: readonly CashRecord[] = []) {
  store.set({ rates });
  if (records.length) putSavedCash(records);
  keepPreviewFx();
}

/** Personal mode (P2I-R2): the rates after an automatic refresh, with its status and display-only rates. */
export function putRefreshedRates(rates: ExchangeRate[], fx: FxStatus, transientRates: ExchangeRate[]) {
  store.set({ rates, fx, transientRates });
}

/** Personal mode: the saved reporting currency. Original records stay as they are; every view converts again. */
export function putReportingCurrency(currency: string) {
  store.set({ reportingCurrency: currency });
  keepPreviewFx();
}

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
/** Stored records, before settlements are applied. */
const mergeStoredCash = remember((deleted: string[], cashEdits: Part<"cashEdits">, deletedCash: string[], own: CashRecord[]) => [
  ...dropDeleted(sampleCash(fixtureCash, { cashEdits, deletedCash }), deleted),
  ...own,
]);
const mergeCash = remember((stored: CashRecord[], settlements: Part<"settlements">) => applySettlements(stored, settlements));
const mergePayouts = remember((stored: CashRecord[], settlements: Part<"settlements">) => payoutsOf(stored, settlements));
// Saved rates come last, so a saved rate always wins over a display-only one of the same pair and day.
const mergeBook = remember((rates: ExchangeRate[], transient: ExchangeRate[]) => rateBook([...transient, ...rates]));
/** P2G-R: the one conversion pass. Receipts are applied first, so each receipt and each return converts at its own date. */
const reportCash = remember((cash: CashRecord[], book: RateBook, currency: string) => toReportingCash(cash, book, currency));
const reportTrades = remember((trades: Trade[], accounts: Account[], book: RateBook, currency: string) => toReportingTrades(trades, accounts, book, currency));
const gapsOf = remember((cash: CashRecord[], unconverted: Trade[]) => ({
  cash: conversionGaps(cash.filter((r) => r.fx?.status === "missing"), (r) => r.currency ?? "USD", signedAmount),
  trades: conversionGaps(unconverted, (t) => t.currency ?? "USD", (t) => t.net),
}));

/** Merges the sample records with the owner's. A journal note or an attachment leaves accounts, trades and cash as they are. */
function merge(state: WorkspaceState) {
  const { deletedAccounts: deleted } = state;
  const accounts = mergeAccounts(deleted, state.accountEdits, state.accounts, state.archived);
  const stored = mergeStoredCash(deleted, state.cashEdits, state.deletedCash, state.cash);
  const currency = state.reportingCurrency;
  // Formatting follows the same currency, set before any page formats a total.
  applyReportingCurrency(currency);
  const book = mergeBook(state.rates, state.transientRates);
  const nativeTrades = mergeTrades(deleted, state.trades, state.attribution, state.strategies, state.tradeRisks);
  const traded = reportTrades(nativeTrades, accounts, book, currency);
  const cash = reportCash(mergeCash(stored, state.settlements), book, currency);
  return {
    ...state,
    accounts,
    /** Cash in the reporting currency; a record without a rate stays in its own currency with `fx.status` "missing". */
    cash,
    /** The same records before settlements are applied, for validating a new receipt. */
    storedCash: stored,
    /** Every pending payout with its receipts and derived status, by id, fully received ones included. */
    payouts: mergePayouts(stored, state.settlements),
    /** Trades in the reporting currency. Trades without a rate for their day are in `unconvertedTrades`, disclosed, never zero. */
    trades: traded.converted,
    unconvertedTrades: traded.unconverted,
    /** Every trade as recorded, for the journal and record pages. */
    nativeTrades,
    /** P2I-R2: the rates of every conversion, for current values (balances) converted with the latest verified rate. */
    book,
    /** Unconverted amounts by currency, for the incomplete-conversion notices. */
    gaps: gapsOf(cash, traded.unconverted),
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
 * Saves a corrected record. Only stored values are kept: the marks that settlements add for the pages are dropped. A received payout
 * that is a receipt keeps its receipt date in step while the receipt is active.
 */
export function updateCashRecord(edited: CashRecord): boolean {
  const record = { ...edited };
  for (const key of ["pendingSince", "receiptOf", "reversalOf", "requested", "derived"] as const) delete record[key];
  const cash = latest("cash");
  const settlements = latest("settlements");
  const dated = Object.fromEntries(
    Object.entries(settlements).map(([id, list]) => [id, list.map((s) => (s.recordId === record.id && !s.reversal ? { ...s, receivedDate: record.date } : s))]),
  );
  return commit({
    ...(cash.some((r) => r.id === record.id)
      ? { cash: cash.map((r) => (r.id === record.id ? record : r)) }
      : { cashEdits: { ...latest("cashEdits"), [record.id]: record } }),
    settlements: dated,
  });
}

/** Permanently deletes one record. A payout request with receipts, or a receipt, keeps its history and is never deleted on its own. */
export function deleteCashRecord(id: string): ChangeOutcome | "history" {
  if (hasSettlementHistory(id, latest("settlements"))) return "history";
  const cash = latest("cash");
  const deletedCash = latest("deletedCash");
  const own = cash.some((r) => r.id === id);
  if (!own && (deletedCash.includes(id) || !fixtureCash.some((r) => r.id === id))) return "missing";
  const cashEdits = { ...latest("cashEdits") };
  delete cashEdits[id];
  const stored = commit({ cash: cash.filter((r) => r.id !== id), cashEdits, ...(!own && { deletedCash: [...deletedCash, id] }) });
  return stored ? "saved" : "session";
}

/** Receipts of this tab and of another tab, each once by its id. */
function currentSettlements(): Settlements {
  const saved = normalizeSettlements(repository.load().records.settlements);
  const own = store.get().settlements;
  const ids = new Set([...Object.keys(own), ...Object.keys(saved)]);
  return Object.fromEntries(
    [...ids].map((id) => {
      const list = [...(saved[id] ?? [])];
      for (const s of own[id] ?? []) if (!list.some((k) => receiptKey(id, k) === receiptKey(id, s))) list.push(s);
      return [id, list];
    }),
  );
}

/** Adds one receipt that `buildReceipt` accepted. The same receipt sent twice is kept once. */
export function addPayoutReceipt(pendingId: string, receipt: Settlement): boolean {
  const settlements = currentSettlements();
  const list = settlements[pendingId] ?? [];
  if (list.some((s) => receiptKey(pendingId, s) === receipt.id)) return commit({ settlements });
  return commit({ settlements: { ...settlements, [pendingId]: [...list, receipt] } });
}

/** Reverses one receipt once; its record stays. */
export function reversePayoutReceipt(pendingId: string, key: string, reversal: SettlementReversal): boolean {
  const settlements = currentSettlements();
  const list = (settlements[pendingId] ?? []).map((s) => (receiptKey(pendingId, s) === key && !s.reversal ? { ...s, reversal } : s));
  return commit({ settlements: { ...settlements, [pendingId]: list } });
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
