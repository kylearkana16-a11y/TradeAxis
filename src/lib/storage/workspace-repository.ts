import type { AccountEdit } from "@/lib/accounts/edit-account";
import type {
  Account,
  CashRecord,
  Certificate,
  Goal,
  JournalEntry,
  Settlements,
  Strategy,
  StrategyAssignments,
  Trade,
  TradeAttribution,
  TradeRisks,
  TraderProfile,
} from "@/lib/domain/types";

/** Owner-entered data layered on top of the synthetic fixtures. */
export interface WorkspaceRecords {
  accounts: Account[];
  /** Owner corrections to the sample accounts, by account id. Owner-added accounts are edited in place. */
  accountEdits: Record<string, AccountEdit>;
  /** Account id -> date it was archived. */
  archived: Record<string, string>;
  /** Sample accounts the owner deleted permanently. */
  deletedAccounts: string[];
  cash: CashRecord[];
  /** Owner corrections to the sample records, by record id. Owner-entered records are edited in place. */
  cashEdits: Record<string, CashRecord>;
  /** Sample records the owner deleted permanently. */
  deletedCash: string[];
  settlements: Settlements;
  /** CSV-imported trades only. */
  trades: Trade[];
  strategies: Strategy[];
  assignments: StrategyAssignments;
  attribution: TradeAttribution;
  tradeRisks: TradeRisks;
  journal: Record<string, JournalEntry>;
  certificates: Certificate[];
  goals: Goal[];
  profile: TraderProfile;
}

/**
 * Persistence boundary. The preview uses browser storage; a backend
 * implementation can replace it without touching the UI.
 */
export interface WorkspaceRepository {
  load(): { records: Partial<WorkspaceRecords>; available: boolean };
  /** Returns false when the records could not be stored. */
  save(records: Partial<WorkspaceRecords>): boolean;
}

/**
 * Personal mode until records are saved on the server. Nothing private is written to the browser: records last for the visit, and
 * the pages say so because nothing could be stored.
 */
export const memoryRepository: WorkspaceRepository = {
  load: () => ({ records: {}, available: false }),
  save: () => false,
};

import { normalizeSettlements } from "@/lib/finance/settlement";

const PREFIX = "tradeaxis.preview.";
const LISTS = ["accounts", "deletedAccounts", "cash", "deletedCash", "trades", "strategies", "certificates", "goals"];
const MAPS = ["accountEdits", "archived", "cashEdits", "settlements", "assignments", "attribution", "tradeRisks", "journal", "profile"];

export const browserRepository: WorkspaceRepository = {
  load() {
    const records: Record<string, unknown> = {};
    let available = true;
    for (const key of [...LISTS, ...MAPS]) {
      try {
        const raw = localStorage.getItem(PREFIX + key);
        if (!raw) continue;
        const value: unknown = JSON.parse(raw);
        // Settlements saved before P2E.1 hold one complete receipt per payout; they are read as a list of one.
        if (value && typeof value === "object" && Array.isArray(value) === LISTS.includes(key)) records[key] = key === "settlements" ? normalizeSettlements(value) : value;
      } catch {
        available = false;
      }
    }
    return { records: records as Partial<WorkspaceRecords>, available };
  },
  save(records) {
    try {
      for (const [key, value] of Object.entries(records)) localStorage.setItem(PREFIX + key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
};
