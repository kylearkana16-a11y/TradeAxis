import { isDemo } from "@/lib/accounts/environment";
import { monthsBefore } from "@/lib/analytics/periods";
import { DEMO_TODAY, isValidIsoDate } from "@/lib/dates";
import type { Account, CashRecord, Deductibility, EvidenceFile, Recurrence } from "@/lib/domain/types";
import { fitsMinorUnits, minorUnits, SUPPORTED_CURRENCIES } from "./currency";
import { parseCents } from "./money";

export const EXPENSE_CATEGORIES = [
  "Trading software", "TradingView", "FX Replay", "Market data", "Trading journal software", "Trading tools", "VPS and hosting", "Education",
  "Office expenses", "Internet expenses", "Other operating expenses",
];
export const CUSTOM_CATEGORY = "Custom category";
/** The supported ISO 4217 catalog (P2G-R), shared with the database checks. */
export const CURRENCIES: string[] = [...SUPPORTED_CURRENCIES];

/**
 * The owner's own review of an expense, never a tax determination. The stored values stay those of the database check
 * `ledger_entries_deductibility_check`; "potential" is shown as Deductible. A partial review stores one value, the confirmed deductible
 * amount (entered as an amount or a percentage); the percentage is always derived from it. A partial review saved before P2E.1 has
 * none: it stays unquantified and needs completing, and no portion is ever assumed. The full expense amount is always kept.
 */
export const DEDUCTIBILITY: Record<Deductibility, string> = {
  unreviewed: "Needs review",
  potential: "Deductible",
  partial: "Partially deductible",
  non: "Non-deductible",
};
export const RECURRENCE: Record<Recurrence, { label: string; months: number }> = {
  month: { label: "Every month", months: 1 },
  quarter: { label: "Every 3 months", months: 3 },
  year: { label: "Every year", months: 12 },
};

/** Select options with a leading empty choice. */
export const recurrenceOptions = [{ value: "", label: "Does not repeat" }, ...Object.entries(RECURRENCE).map(([value, { label }]) => ({ value, label }))];
export const deductibilityOptions = Object.entries(DEDUCTIBILITY).map(([value, label]) => ({ value, label }));

export const deductibilityOf = (record: CashRecord): Deductibility => record.deductibility ?? "unreviewed";

/** How the owner entered the deductible part of a partially deductible expense. Only the amount is stored. */
export const PORTION_UNITS = [
  { value: "amount", label: "Amount" },
  { value: "percent", label: "Percent" },
];

/**
 * The confirmed deductible part of a partially deductible expense of `cents`: above zero and below the expense (a full or a zero part is
 * Deductible or Non-deductible). A percentage is turned into whole cents once, here.
 */
export function deductiblePortion(cents: number, value = "", unit = "amount"): { error: string } | { amount: number } {
  const text = value.trim();
  if (unit === "percent") {
    const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text);
    const hundredths = match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : 0;
    if (hundredths <= 0 || hundredths >= 10000) return { error: "Enter a deductible percentage above 0 and below 100, with two decimals maximum." };
    const part = Math.round((cents * hundredths) / 10000);
    if (part <= 0 || part >= cents) return { error: "That percentage gives no deductible amount in whole cents. Enter the amount instead." };
    return { amount: part / 100 };
  }
  const part = parseCents(text);
  if (!part || part >= cents) return { error: "Enter a deductible amount above zero and below the expense amount, with two decimals maximum." };
  return { amount: part / 100 };
}

/** Review fields of an expense, validated. A partially deductible expense needs its deductible part. */
export function reviewFields(deductibility: string | undefined, cents: number, value?: string, unit?: string): { error: string } | { fields: Partial<CashRecord> } {
  if (!deductibility || !Object.hasOwn(DEDUCTIBILITY, deductibility)) return { fields: {} };
  if (deductibility !== "partial") return { fields: { deductibility: deductibility as Deductibility } };
  const portion = deductiblePortion(cents, value, unit);
  return "error" in portion ? portion : { fields: { deductibility: "partial", deductibleAmount: portion.amount } };
}

/** Deductible percentage derived from the stored amount, for display. */
export const deductiblePercent = (record: CashRecord) =>
  record.deductibleAmount === undefined ? undefined : Math.round((record.deductibleAmount / record.amount) * 10000) / 100;

/** Review label with the confirmed part, for detail views and reports. */
export function reviewLabel(record: CashRecord) {
  const status = deductibilityOf(record);
  if (status !== "partial") return DEDUCTIBILITY[status];
  return record.deductibleAmount === undefined
    ? "Partially deductible · amount missing, needs review"
    : `Partially deductible · ${record.deductibleAmount.toFixed(2)} (${deductiblePercent(record)}%) deductible`;
}
/**
 * A new general expense may not link a demo account: Finances hold actual money only. A link saved before this rule is kept as it is.
 */
export const DEMO_LINK = "Demo accounts are excluded from actual financial records. Leave the linked account as None · whole business.";

/** Records whose tax treatment can be reviewed. */
export const isExpense = (record: CashRecord) => ["expense", "liveExpense", "overhead"].includes(record.group);

export interface GeneralRecordInput {
  type: string;
  category: string;
  customCategory: string;
  description: string;
  amount: string;
  currency: string;
  status: string;
  date: string;
  /** Optional linked account; empty for the whole business. */
  accountId: string;
  recurring: string;
  deductibility: string;
  /** Deductible part of a partially deductible expense, and whether it is an amount or a percent. */
  deductibleValue?: string;
  deductibleUnit?: string;
  reference: string;
}

export const GENERAL_TYPES = [
  { value: "expense", label: "Expense" },
  { value: "refund", label: "Refund or reversal received" },
];
export const PAYMENT_STATUSES = [
  { value: "Paid", label: "Paid" },
  { value: "Unpaid", label: "Unpaid (not counted yet)" },
];

/** Validates a general record. It never needs an account; a linked account is the owner's explicit allocation. */
export function buildGeneralRecord(
  input: GeneralRecordInput,
  accounts: readonly Account[],
  id: string,
  receipt?: EvidenceFile,
  today = DEMO_TODAY,
  /** The account the record being corrected already links; a historical demo link may stay. */
  keptAccount = "",
): { error: string } | { record: CashRecord } {
  const refund = input.type === "refund";
  const unpaid = !refund && input.status === "Unpaid";
  const kind = input.category === CUSTOM_CATEGORY ? input.customCategory : input.category;
  const cents = parseCents(input.amount);
  if (!kind || (input.category !== CUSTOM_CATEGORY && !EXPENSE_CATEGORIES.includes(kind))) return { error: "Choose a category, or name a custom one." };
  if (!cents || !CURRENCIES.includes(input.currency)) return { error: "Enter an amount greater than zero, with two decimals maximum, and its currency." };
  if (!fitsMinorUnits(input.amount, input.currency)) return { error: `${input.currency} amounts have ${minorUnits(input.currency) ? `at most ${minorUnits(input.currency)} decimals` : "no decimals"}.` };
  if (!isValidIsoDate(input.date)) return { error: "Enter a valid date." };
  if (!unpaid && input.date > today) return { error: `A ${refund ? "received refund" : "paid expense"} cannot be dated after ${today}. Enter it as unpaid instead.` };
  const linked = input.accountId ? accounts.find((a) => a.id === input.accountId) : undefined;
  if (input.accountId && !linked) return { error: "The linked account no longer exists." };
  if (linked && isDemo(linked) && linked.id !== keptAccount) return { error: DEMO_LINK };
  const review = refund ? { fields: {} } : reviewFields(input.deductibility, cents, input.deductibleValue, input.deductibleUnit);
  if ("error" in review) return review;
  return {
    record: {
      id,
      account: input.accountId,
      date: input.date,
      kind,
      group: refund ? "overheadRefund" : unpaid ? "payable" : "overhead",
      amount: cents / 100,
      currency: input.currency,
      status: refund ? "Received" : unpaid ? "Unpaid" : "Paid",
      source: "Manual preview",
      ...(input.description && { description: input.description }),
      ...(input.reference && { reference: input.reference }),
      ...(!refund && Object.hasOwn(RECURRENCE, input.recurring) && { recurring: input.recurring as Recurrence }),
      ...review.fields,
      ...(receipt && { receipt }),
    },
  };
}

export interface Reminder {
  /** Latest payment of the series; the next one repeats its details. */
  record: CashRecord;
  due: string;
  overdue: boolean;
}

/**
 * Next payment of every recurring expense. Reminders are derived and never stored, so they cannot be counted as paid. A series whose
 * next payment is already entered as unpaid has no reminder.
 */
export function reminders(records: readonly CashRecord[], today = DEMO_TODAY): Reminder[] {
  const latest = new Map<string, CashRecord>();
  for (const r of records) {
    if (r.group !== "overhead" && r.group !== "payable") continue;
    const key = [r.kind, r.description ?? "", r.account, r.currency ?? "USD"].join("|");
    const known = latest.get(key);
    if (!known || r.date > known.date) latest.set(key, r);
  }
  return [...latest.values()]
    .flatMap((record) => {
      if (record.group !== "overhead" || !record.recurring) return [];
      const due = monthsBefore(record.date, -RECURRENCE[record.recurring].months);
      return [{ record, due, overdue: due < today }];
    })
    .sort((a, b) => a.due.localeCompare(b.due));
}
