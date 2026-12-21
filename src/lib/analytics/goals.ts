import { DEMO_TODAY, isValidIsoDate } from "@/lib/dates";
import { isProp, type Account, type CashRecord, type Goal, type GoalKind, type JournalEntry, type StrategyAssignments, type Trade } from "@/lib/domain/types";
import { propCash } from "@/lib/finance/cash";
import { parseCents, roundCents, sumBy } from "@/lib/finance/money";
import { realizedR } from "@/lib/finance/r-multiple";
import { isReviewed } from "@/lib/journal";
import { UNAVAILABLE } from "./availability";
import { analyze, type AnalyticsQuery } from "./query";
import { inRange, pnlDrawdown } from "./returns";

type Unit = "usd" | "percent" | "count" | "r";

interface GoalType {
  label: string;
  unit: Unit;
  /** "reach" wants at least the target, "limit" at most. */
  direction: "reach" | "limit";
  help: string;
}

export const GOAL_TYPES: Record<GoalKind, GoalType> = {
  profit: { label: "Profit target", unit: "usd", direction: "reach", help: "Net realized P&L after execution costs." },
  gain: { label: "Gain target", unit: "percent", direction: "reach", help: "Cash-flow-adjusted gain of one account." },
  payout: { label: "Payout target", unit: "usd", direction: "reach", help: "Received prop firm payouts. Pending payouts do not count." },
  minDays: { label: "Minimum trading days", unit: "count", direction: "reach", help: "Days with at least one closed trade." },
  targetR: { label: "Target R", unit: "r", direction: "reach", help: "Total realized R of the trades with an initial risk." },
  adherence: { label: "Strategy adherence", unit: "percent", direction: "reach", help: "Closed trades tagged to a strategy planned for their account." },
  journal: { label: "Journal completion", unit: "percent", direction: "reach", help: "Closed trades with a note or a lesson." },
  maxDailyLoss: { label: "Maximum daily loss", unit: "usd", direction: "limit", help: "Largest net loss of one closing day, Asia/Manila. Your firm may reset its day at another time." },
  maxLoss: { label: "Maximum overall loss", unit: "usd", direction: "limit", help: "Closed trades only. Your firm may also count open positions." },
  maxTradesPerDay: { label: "Maximum trades per day", unit: "count", direction: "limit", help: "Most closed trades on one day." },
  maxRisk: { label: "Risk limit per trade", unit: "usd", direction: "limit", help: "Largest initial risk of one trade." },
};
export const GOAL_KINDS = Object.keys(GOAL_TYPES) as GoalKind[];

/** How an overall loss is measured. The owner chooses; firms differ and none is assumed. */
export const LOSS_BASIS = {
  start: "From the starting balance",
  peak: "From the highest realized profit (trailing)",
} as const;

const STRATEGY = "strategy:";
export const strategyScope = (id: string) => STRATEGY + id;

/** The trades a goal looks at. */
export const goalQuery = ({ scope, from, to }: Pick<Goal, "scope" | "from" | "to">): AnalyticsQuery =>
  scope.startsWith(STRATEGY) ? { strategyId: scope.slice(STRATEGY.length), from, to } : { scope, from, to };

interface GoalData {
  accounts: readonly Account[];
  trades: readonly Trade[];
  cash: readonly CashRecord[];
  assignments: StrategyAssignments;
  journal: Record<string, JournalEntry>;
}

export type GoalStatus = "reached" | "progress" | "missed" | "within" | "breached" | "unavailable";
export const GOAL_STATUS: Record<GoalStatus, string> = {
  reached: "Reached",
  progress: "In progress",
  missed: "Not reached",
  within: "Within limit",
  breached: "Limit exceeded",
  unavailable: "No data",
};

export interface GoalProgress {
  /** Measured from the records; null when they cannot support it. */
  value: number | null;
  status: GoalStatus;
  /** Share of the target or limit in percent, from 0 to 100, for the bar. */
  share: number;
  /** Why there is no value, or which trades it leaves out. */
  note: string;
}

const perDay = (trades: readonly Trade[]) => {
  const days = new Map<string, Trade[]>();
  for (const t of trades) days.set(t.date, [...(days.get(t.date) ?? []), t]);
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, list]) => list);
};
const netOf = (trades: readonly Trade[]) => sumBy(trades, (t) => t.net);

/** Largest amount below the start that the running result reached. */
function lossFromStart(trades: readonly Trade[]): number {
  let total = 0;
  let worst = 0;
  for (const day of perDay(trades)) {
    total = roundCents(total + netOf(day));
    worst = Math.max(worst, -total);
  }
  return worst;
}

/** Measures the goal from the shared records. Nothing is entered by hand, so progress always matches the other pages. */
function measure(goal: Goal, data: GoalData): { value: number | null; note?: string } {
  const analysis = analyze(data, goalQuery(goal));
  const { trades, stats, returns, unavailable, accounts } = analysis;
  const share = (count: number) => (trades.length ? { value: (count / trades.length) * 100 } : { value: null, note: UNAVAILABLE.noTrades });
  const covered = (count: number) => (count < trades.length ? `Covers ${count} of ${trades.length} trades.` : undefined);
  switch (goal.kind) {
    case "profit":
      return { value: stats.net };
    case "gain":
      return returns ? { value: returns.gain ?? 0 } : { value: null, note: UNAVAILABLE[unavailable ?? "noBase"] };
    case "payout": {
      const ids = new Set(accounts.map((a) => a.id));
      return { value: propCash(inRange(data.cash, goal).filter((r) => ids.has(r.account))).payouts };
    }
    case "minDays":
      return { value: perDay(trades).length };
    case "maxDailyLoss":
      return { value: Math.max(0, ...perDay(trades).map((day) => -netOf(day))) };
    case "maxLoss":
      return { value: goal.lossBasis === "peak" ? pnlDrawdown(trades) : lossFromStart(trades) };
    case "maxTradesPerDay":
      return { value: Math.max(0, ...perDay(trades).map((day) => day.length)) };
    case "maxRisk": {
      const risks = trades.map((t) => t.initialRisk).filter((r) => typeof r === "number" && r > 0) as number[];
      return risks.length ? { value: Math.max(...risks), note: covered(risks.length) } : { value: null, note: UNAVAILABLE.risk };
    }
    case "targetR":
      return stats.r.total === null
        ? { value: null, note: UNAVAILABLE.risk }
        : { value: stats.r.total, note: covered(trades.filter((t) => realizedR(t) !== null).length) };
    case "adherence":
      return share(trades.filter((t) => t.strategyId !== null && data.assignments[t.account]?.includes(t.strategyId)).length);
    case "journal":
      return share(trades.filter((t) => isReviewed(data.journal[t.id])).length);
  }
}

export function goalProgress(goal: Goal, data: GoalData, today = DEMO_TODAY): GoalProgress {
  const { value, note = "" } = measure(goal, data);
  if (value === null) return { value, status: "unavailable", share: 0, note };
  const share = Math.min(100, Math.max(0, (value / goal.target) * 100));
  const status: GoalStatus =
    GOAL_TYPES[goal.kind].direction === "limit"
      ? value > goal.target ? "breached" : "within"
      : value >= goal.target ? "reached" : today > goal.to ? "missed" : "progress";
  return { value, status, share, note };
}

export interface GoalInput {
  kind: string;
  scope: string;
  target: string;
  from: string;
  to: string;
  lossBasis: string;
  firmRule: boolean;
}

/** Validates a goal. A prop firm rule always belongs to one prop account and never fills in a limit of its own. */
export function buildGoal(input: GoalInput, accounts: readonly Account[], strategyIds: readonly string[], id: string): { error: string } | { goal: Goal } {
  const kind = GOAL_KINDS.find((k) => k === input.kind);
  const { scope, from, to } = input;
  const account = accounts.find((a) => a.id === scope);
  const strategy = strategyIds.some((s) => strategyScope(s) === scope);
  if (!kind || !(scope === "all" || account || strategy)) return { error: "Choose a goal and what it applies to." };
  const { unit } = GOAL_TYPES[kind];
  const cents = parseCents(input.target);
  if (!cents) return { error: "Enter a target above zero, with two decimals maximum." };
  const target = cents / 100;
  if (unit === "count" && !Number.isInteger(target)) return { error: "Enter a whole number." };
  if ((kind === "adherence" || kind === "journal") && target > 100) return { error: "A completion target cannot be above 100%." };
  if (kind === "gain" && !account) return { error: "A gain target needs one account. Percentage gains are not added up." };
  if (kind === "payout" && (strategy || (account && !isProp(account)))) return { error: "Payouts belong to prop firm accounts. Choose one, or the whole portfolio." };
  if (input.firmRule && !(account && isProp(account))) return { error: "A prop firm rule needs one prop firm account." };
  if (!isValidIsoDate(from) || !isValidIsoDate(to) || from > to) return { error: "Enter a start date and an end date on or after it." };
  const lossBasis = input.lossBasis === "start" || input.lossBasis === "peak" ? input.lossBasis : undefined;
  if (kind === "maxLoss" && !lossBasis) return { error: "Choose how the overall loss is measured." };
  return { goal: { id, kind, scope, target, from, to, ...(kind === "maxLoss" && { lossBasis }), ...(input.firmRule && { firmRule: true }) } };
}
