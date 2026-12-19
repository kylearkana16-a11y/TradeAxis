import type { Account, Strategy, StrategyAssignments, Trade, TradeAttribution } from "@/lib/domain/types";

/** Applies owner re-attribution. Each trade ends up with exactly one primary strategy, or none. */
export function attributeTrades(trades: readonly Trade[], attribution: TradeAttribution, strategies: readonly Strategy[]): Trade[] {
  const known = new Set(strategies.map((s) => s.id));
  return trades.map((t) => {
    const id = t.id in attribution ? attribution[t.id] : t.strategyId;
    return { ...t, strategyId: id && known.has(id) ? id : null };
  });
}

export function strategyName(strategies: readonly Strategy[], id: string | null): string {
  return strategies.find((s) => s.id === id)?.name ?? "Unassigned";
}

/** Default plan for accounts without a saved one: the strategies already seen in their history. */
export function defaultAssignments(accounts: readonly Account[], trades: readonly Trade[]): StrategyAssignments {
  return Object.fromEntries(
    accounts.map((a) => [
      a.id,
      [...new Set(trades.filter((t) => t.account === a.id).map((t) => t.strategyId))].filter((id) => id !== null),
    ]),
  );
}

export const isAssigned = (assignments: StrategyAssignments, strategyId: string, accountId: string) =>
  (assignments[accountId] ?? []).includes(strategyId);

export const hasHistory = (trades: readonly Trade[], strategyId: string, accountId: string) =>
  trades.some((t) => t.account === accountId && t.strategyId === strategyId);

/** Accounts planned for the strategy, plus accounts with trades already tagged to it. */
export function relevantAccounts(
  strategyId: string,
  data: { accounts: Account[]; trades: Trade[]; assignments: StrategyAssignments },
): Account[] {
  return data.accounts.filter(
    (a) => isAssigned(data.assignments, strategyId, a.id) || hasHistory(data.trades, strategyId, a.id),
  );
}

/** Only trades explicitly tagged to the strategy count; assignment alone never does. */
export const taggedTrades = (trades: readonly Trade[], strategyId: string | null) =>
  trades.filter((t) => t.strategyId === strategyId);
