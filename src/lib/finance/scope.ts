import { DEMO_MONTH, DEMO_MONTH_END, DEMO_MONTH_START, DEMO_WEEK_START } from "@/lib/dates";
import { isDemo } from "@/lib/accounts/environment";
import { isLive, isProp, type Account, type AccountScope, type EnvironmentScope, type Period } from "@/lib/domain/types";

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

export const inEnvironment = (account: Account, environment: EnvironmentScope) =>
  environment === "all" || (environment === "demo") === isDemo(account);

/** True when accounts of both environments are present: their capital is never combined. */
export const mixesEnvironments = (accounts: readonly Account[]) => accounts.some(isDemo) && accounts.some((a) => !isDemo(a));

/**
 * Accounts a scope lists or offers for selection: every account of the group, or the one chosen account. Without an environment, demo
 * accounts are included; with one, only that environment's accounts.
 */
export function accountChoices(accounts: readonly Account[], scope: AccountScope, environment?: EnvironmentScope): Account[] {
  return accounts.filter(
    (a) =>
      (scope === "all" || (scope === "prop" ? isProp(a) : scope === "live" ? isLive(a) : a.id === scope)) &&
      (!environment || !isGroup(scope) || inEnvironment(a, environment)),
  );
}

/**
 * Accounts whose trading records count in a scope's figures. A group (all, prop, live) follows the environment filter, real by default,
 * so demo accounts stay out of real totals; an account chosen on its own shows its own results.
 */
export function accountsInScope(accounts: readonly Account[], scope: AccountScope, environment: EnvironmentScope = "real"): Account[] {
  return accountChoices(accounts, scope, environment);
}

export function forAccounts<T extends Scoped>(records: readonly T[], accounts: readonly Account[]): T[] {
  const ids = new Set(accounts.map((a) => a.id));
  return records.filter((r) => ids.has(r.account));
}

/**
 * Cash of the accounts in scope. Always the real portfolio: demo accounts never add to capital, cash flow, payouts or financial ROI,
 * whatever the environment filter (a demo account chosen alone keeps its own records). Records without an account belong to the whole
 * portfolio, so only "all" includes them. So does a general expense linked to a demo account: the payment was real, only the account is not.
 */
export function cashInScope<T extends Scoped & { group: string }>(records: readonly T[], accounts: readonly Account[], scope: AccountScope): T[] {
  const ids = new Set(accountsInScope(accounts, scope).map((a) => a.id));
  return records.filter((r) => (r.account && ids.has(r.account)) || (scope === "all" && (!r.account || isGeneralGroup(r.group))));
}

/** General records are the business's own payments. A linked account, demo included, only allocates them; "all" counts them once. */
const isGeneralGroup = (group: string) => group === "overhead" || group === "overheadRefund" || group === "payable";

export function scopeLabel(accounts: readonly Account[], scope: AccountScope): string {
  if (scope === "all") return "All accounts";
  if (scope === "prop") return "Prop firm accounts";
  if (scope === "live") return "Live trading accounts";
  return accounts.find((a) => a.id === scope)?.label ?? "Account";
}

export function firmNames(accounts: readonly Account[]): string[] {
  return [...new Set(accounts.filter(isProp).map((a) => a.name))];
}
