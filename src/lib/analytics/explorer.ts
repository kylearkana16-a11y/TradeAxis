import type { Account, JournalEntry, Strategy, Trade } from "@/lib/domain/types";
import { roundCents } from "@/lib/finance/money";
import { searchTrades } from "@/lib/journal";
import { queryTrades } from "./query";
import type { SessionKey } from "./sessions";
import type { Outcome } from "./streaks";

/** Saved view of one trade list. */
export interface ExplorerView {
  query: string;
  withImages: boolean;
  instrument: string;
  direction: Trade["direction"] | "all";
  outcome: Outcome | "all";
  session: SessionKey | "all";
  strategyId: string;
  /** Header of the sorted column. */
  sort: string;
  desc: boolean;
  page: number;
  pageSize: number;
  detailed: boolean;
}

export const DEFAULT_VIEW: ExplorerView = {
  query: "",
  withImages: false,
  instrument: "all",
  direction: "all",
  outcome: "all",
  session: "all",
  strategyId: "all",
  sort: "Date / Trade ID",
  desc: true,
  page: 0,
  pageSize: 50,
  detailed: false,
};

interface ExplorerData {
  accounts: readonly Account[];
  strategies: readonly Strategy[];
  journal: Record<string, JournalEntry>;
}

export function exploreTrades(trades: readonly Trade[], view: ExplorerView, data: ExplorerData): Trade[] {
  const { instrument, direction, outcome, session, strategyId } = view;
  // The caller has already chosen the accounts and environment; the explorer only narrows by trade.
  const matching = queryTrades({ accounts: data.accounts, trades }, { environment: "all", instrument, direction, outcome, session, strategyId });
  return searchTrades(matching, view, data);
}

type SortValue = string | number | null | undefined;

/** Stable order by one value. Missing values come last in both directions, so they never pass for the lowest result. */
export function sortRows<T>(rows: readonly T[], pick: (row: T) => SortValue, desc: boolean): T[] {
  return [...rows].sort((a, b) => {
    const [x, y] = [pick(a) ?? null, pick(b) ?? null];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return desc ? -order : order;
  });
}

/** One page of rows. A page past the end falls back to the last one. */
export function pageOf<T>(rows: readonly T[], page: number, size: number) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(0, page), pages - 1);
  const start = current * size;
  return {
    rows: rows.slice(start, start + size),
    page: current,
    pages,
    from: rows.length ? start + 1 : 0,
    to: Math.min(rows.length, start + size),
  };
}

/** Result before execution costs; null when the costs are not recorded. */
export const grossOf = ({ net, fees }: Pick<Trade, "net" | "fees">): number | null => (fees === null ? null : roundCents(net + fees));
