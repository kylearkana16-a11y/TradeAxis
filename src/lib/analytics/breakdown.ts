import { isActive, isLive, isProp, type Account, type CashRecord, type Strategy, type Trade } from "@/lib/domain/types";
import { reportingCurrency, currencyOf } from "@/lib/finance/cash";
import { isExpense } from "@/lib/finance/general";
import { sumBy } from "@/lib/finance/money";
import { plural } from "@/lib/format";
import { UNASSIGNED } from "./query";

export const BREAKDOWNS = [
  ["profit", "Trading Profit"],
  ["allocation", "Account Allocation"],
  ["distribution", "Account Distribution"],
  ["expenses", "Expenses"],
  ["activity", "Trading Activity"],
  ["strategy", "Strategy Contribution"],
] as const;
export type BreakdownKind = (typeof BREAKDOWNS)[number][0];

export interface BreakdownItem {
  id: string;
  label: string;
  value: number;
  /** Part of the arc in percent. Null when the item is outside it: a share of mixed gains and losses would mislead. */
  share: number | null;
}

export interface Breakdown {
  unit: "usd" | "count";
  signed: boolean;
  total: number;
  totalLabel: string;
  items: BreakdownItem[];
  /** What the arc measures, or a limit of the data. */
  note: string;
}

interface BreakdownInput {
  /** Accounts in view. */
  accounts: readonly Account[];
  /** Trades and cash records in view. */
  trades: readonly Trade[];
  cash: readonly CashRecord[];
  strategies: readonly Strategy[];
  /** Splits into prop, live and general when the whole business is in view, otherwise by account or type. */
  whole: boolean;
}

type Row = Omit<BreakdownItem, "share">;
const MAX_ITEMS = 5;

/** Largest rows first; the rest is added up as "Other", so nothing disappears. */
function largest(rows: readonly Row[]): Row[] {
  const sorted = rows.filter((r) => r.value !== 0).sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || a.label.localeCompare(b.label));
  if (sorted.length <= MAX_ITEMS) return sorted;
  const rest = sorted.slice(MAX_ITEMS - 1);
  return [...sorted.slice(0, MAX_ITEMS - 1), { id: "other", label: `Other (${rest.length})`, value: sumBy(rest, (r) => r.value) }];
}

/** Shares of the positive rows, or of the losses when there are only losses. Opposite signs never share one arc. */
function withShares(rows: readonly Row[]): { items: BreakdownItem[]; mixed: boolean; losses: boolean } {
  const gains = rows.filter((r) => r.value > 0);
  const arc = gains.length ? gains : rows;
  const whole = arc.reduce((sum, r) => sum + Math.abs(r.value), 0);
  return {
    items: rows.map((r) => ({ ...r, share: arc.includes(r) && whole ? (Math.abs(r.value) / whole) * 100 : null })),
    mixed: gains.length > 0 && gains.length < rows.length,
    losses: !gains.length && rows.length > 0,
  };
}

function build(rows: readonly Row[], rest: Pick<Breakdown, "unit" | "signed" | "totalLabel" | "note">): Breakdown {
  const shown = largest(rows);
  const { items, mixed, losses } = withShares(shown);
  const note = rest.signed && mixed ? "Shares cover the profitable groups only. Losses are listed apart." : rest.signed && losses ? "Every group has a loss. Shares show each part of the total loss." : rest.note;
  return { ...rest, note, items, total: sumBy(rows, (r) => r.value) };
}

export function breakdown(kind: BreakdownKind, { accounts, trades, cash, strategies, whole }: BreakdownInput): Breakdown {
  const ofAccount = (id: string) => trades.filter((t) => t.account === id);
  const byAccount = (value: (a: Account) => number): Row[] => accounts.map((a) => ({ id: a.id, label: a.label, value: value(a) }));
  const byType = (value: (a: Account) => number): Row[] => [
    { id: "prop", label: "Prop firms", value: sumBy(accounts.filter(isProp), value) },
    { id: "live", label: "Live trading", value: sumBy(accounts.filter(isLive), value) },
  ];
  const split = whole ? byType : byAccount;

  switch (kind) {
    case "profit":
      return build(split((a) => sumBy(ofAccount(a.id), (t) => t.net)), {
        unit: "usd", signed: true, totalLabel: "Net trading profit", note: "Realized after execution costs.",
      });
    case "activity":
      return build(split((a) => ofAccount(a.id).length), { unit: "count", signed: false, totalLabel: "Closed trades", note: "Closed trades in view." });
    case "strategy": {
      const groups = [...strategies, { id: UNASSIGNED, name: "Unassigned" }];
      return build(
        groups.map((s) => ({ id: s.id, label: s.name, value: sumBy(trades.filter((t) => (t.strategyId ?? UNASSIGNED) === s.id), (t) => t.net) })),
        { unit: "usd", signed: true, totalLabel: "Net trading profit", note: "One primary strategy per trade." },
      );
    }
    case "allocation": {
      const current = accounts.filter((a) => isProp(a) && isActive(a) && a.status !== "Breached");
      return build(current.map((a) => ({ id: a.id, label: a.label, value: a.size ?? 0 })), {
        unit: "usd", signed: false, totalLabel: "Firm allocation", note: "Open prop accounts only. An allocation is not owned capital.",
      });
    }
    case "distribution": {
      const current = accounts.filter(isActive);
      const types = [["Prop Funded", "Prop funded"], ["Prop Evaluation", "Prop evaluation"], ["Personal Live", "Live trading"]] as const;
      return build(types.map(([type, label]) => ({ id: type, label, value: current.filter((a) => a.type === type).length })), {
        unit: "count", signed: false, totalLabel: "Accounts", note: "Every account that is not archived.",
      });
    }
    case "expenses": {
      const paid = cash.filter(isExpense);
      const counted = paid.filter((r) => currencyOf(r) === reportingCurrency());
      const groups: Row[] = whole
        ? ([["expense", "Prop firms"], ["liveExpense", "Live trading"], ["overhead", "General expenses"]] as const).map(([group, label]) => ({
            id: group, label, value: sumBy(counted.filter((r) => r.group === group), (r) => r.amount),
          }))
        : [...new Set(counted.map((r) => r.kind))].map((type) => ({ id: type, label: type, value: sumBy(counted.filter((r) => r.kind === type), (r) => r.amount) }));
      const excluded = paid.length - counted.length;
      return build(groups, {
        unit: "usd", signed: false, totalLabel: "Paid expenses",
        note: excluded ? `${plural(excluded, "expense")} in another currency not included.` : "Paid amounts only.",
      });
    }
  }
}

/** Gives every item whole segments in proportion to its share. Any item with a share gets at least one. */
export function allotSegments(shares: readonly number[], segments: number): number[] {
  const total = shares.reduce((a, b) => a + b, 0);
  if (!total) return shares.map(() => 0);
  const exact = shares.map((s) => (s / total) * segments);
  const counts = exact.map((e) => (e > 0 ? Math.max(1, Math.floor(e)) : 0));
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0, left = segments - counts.reduce((a, b) => a + b, 0); left !== 0; k = (k + 1) % order.length) {
    if (left > 0) {
      if (exact[order[k][1]] === 0) continue;
      counts[order[k][1]]++;
      left--;
    } else {
      const widest = counts.indexOf(Math.max(...counts));
      counts[widest]--;
      left++;
    }
  }
  return counts;
}
