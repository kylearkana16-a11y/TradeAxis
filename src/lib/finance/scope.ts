import { DEMO_MONTH, DEMO_MONTH_END, DEMO_MONTH_START, DEMO_WEEK_START } from "@/lib/dates";
import { isDemo } from "@/lib/accounts/environment";
import { isLive, isProp, type Account, type AccountScope, type Period } from "@/lib/domain/types";

interface Scoped {
  date: string;
  account: string;
}

export function inPeriod<T extends Scoped>(records: readonly T[], period: Period): T[] {
  return records.filter(
    (r) => period === "all" || (r.date.startsWith(DEMO_MONTH) && (period !== "week" || r.date >= DEMO_WEEK_START)),
  );
}

/** The same period as inclusive dates. "All" is open on both sides. */
export function periodRange(period: Period): { from?: string; to?: string } {
  if (period === "all") return {};
  return { from: period === "week" ? DEMO_WEEK_START : DEMO_MONTH_START, to: DEMO_MONTH_END };
}

const isGroup = (scope: AccountScope) => scope === "all" || scope === "prop" || scope === "live";

/** Accounts a scope lists or offers for selection: every account of the group, demo included, or the one chosen account. */
export function accountChoices(accounts: readonly Account[], scope: AccountScope): Account[] {
  return accounts.filter(
    (a) => scope === "all" || (scope === "prop" ? isProp(a) : scope === "live" ? isLive(a) : a.id === scope),
  );
}

/**
 * Accounts whose records count in a scope's figures. A group (all, prop, live) is a real portfolio, so demo accounts stay out of
 * its totals; a demo account chosen on its own shows its own results.
 */
export function accountsInScope(accounts: readonly Account[], scope: AccountScope): Account[] {
  const chosen = accountChoices(accounts, scope);
  return isGroup(scope) ? chosen.filter((a) => !isDemo(a)) : chosen;
}

export function forAccounts<T extends Scoped>(records: readonly T[], accounts: readonly Account[]): T[] {
  const ids = new Set(accounts.map((a) => a.id));
  return records.filter((r) => ids.has(r.account));
}

/** Cash of the accounts in scope (demo accounts only when chosen alone). Records without an account belong to the whole portfolio, so only "all" includes them. */
export function cashInScope<T extends Scoped>(records: readonly T[], accounts: readonly Account[], scope: AccountScope): T[] {
  const ids = new Set(accountsInScope(accounts, scope).map((a) => a.id));
  return records.filter((r) => (r.account ? ids.has(r.account) : scope === "all"));
}

export function scopeLabel(accounts: readonly Account[], scope: AccountScope): string {
  if (scope === "all") return "All accounts";
  if (scope === "prop") return "Prop firm accounts";
  if (scope === "live") return "Live trading accounts";
  return accounts.find((a) => a.id === scope)?.label ?? "Account";
}

export function firmNames(accounts: readonly Account[]): string[] {
  return [...new Set(accounts.filter(isProp).map((a) => a.name))];
}
