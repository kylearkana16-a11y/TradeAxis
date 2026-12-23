import { isDemo } from "@/lib/accounts/environment";
import { isValidIsoDate } from "@/lib/dates";
import { isProp, type Account, type CashGroup, type CashRecord, type CashStatus, type EvidenceFile } from "@/lib/domain/types";
import { inGroup, settledPropCash } from "./cash";
import { reviewFields } from "./general";
import { parseCents } from "./money";

/** Ledger sections of the Finances page. "prop" holds settled prop cash only. */
export type FinanceTab = "all" | "prop" | "pending" | "transfer" | "liveExpense" | "overhead" | "unpaid";
export type FinanceScope = "all" | "prop" | "live" | "general";

export const FINANCE_SCOPES = [
  ["all", "All Finances"],
  ["prop", "Prop Firms"],
  ["live", "Live Trading"],
  ["general", "General Expenses"],
] as const satisfies readonly (readonly [FinanceScope, string])[];

type TabItem = readonly [FinanceTab, string];
const PROP_TABS: TabItem[] = [["prop", "Prop ledger"], ["pending", "Pending payouts"]];
const LIVE_TABS: TabItem[] = [["transfer", "Personal transfers"], ["liveExpense", "Live account expenses"]];
const GENERAL_TABS: TabItem[] = [["overhead", "General expenses"], ["unpaid", "Unpaid expenses"]];

/** Ledger sections of each scope. */
export const FINANCE_TABS: Record<FinanceScope, readonly TabItem[]> = {
  all: [["all", "All records"], ...PROP_TABS, ...LIVE_TABS, ...GENERAL_TABS],
  prop: PROP_TABS,
  live: LIVE_TABS,
  general: GENERAL_TABS,
};

export const ledgerRecords = (records: readonly CashRecord[], tab: FinanceTab): CashRecord[] => {
  if (tab === "all") return [...records];
  if (tab === "prop") return settledPropCash(records);
  if (tab === "overhead") return inGroup(records, "overhead", "overheadRefund");
  return inGroup(records, tab === "unpaid" ? "payable" : tab);
};

const TAB_OF: Record<CashGroup, FinanceTab> = {
  expense: "prop",
  payout: "prop",
  refund: "prop",
  pending: "pending",
  transfer: "transfer",
  liveExpense: "liveExpense",
  overhead: "overhead",
  overheadRefund: "overhead",
  payable: "unpaid",
};
export const tabOf = (group: CashGroup) => TAB_OF[group];

export const scopeOfTab = (tab: FinanceTab): FinanceScope =>
  FINANCE_SCOPES.map(([id]) => id).find((id) => id !== "all" && FINANCE_TABS[id].some(([t]) => t === tab)) ?? "all";

export const inFinanceScope = (record: CashRecord, scope: FinanceScope) => scope === "all" || scopeOfTab(tabOf(record.group)) === scope;

/** Text to type before a financial record is deleted, e.g. "DELETE Reset fee 99.00". The server checks it again. */
export const recordPhrase = (record: Pick<CashRecord, "kind" | "amount">) => `DELETE ${record.kind} ${record.amount.toFixed(2)}`;

/** Two entries that describe the same payment. The owner decides whether the second one is real. */
export const isSameEntry = (a: CashRecord, b: CashRecord) =>
  a.account === b.account && a.group === b.group && a.kind === b.kind && a.date === b.date && a.amount === b.amount &&
  (a.currency ?? "USD") === (b.currency ?? "USD") && (a.description ?? "") === (b.description ?? "");

interface RecordType {
  group: CashGroup;
  kind: string;
  label: string;
}


const PROP_TYPES: RecordType[] = [
  { group: "expense", kind: "Evaluation fee", label: "Evaluation fee" },
  { group: "expense", kind: "Reset fee", label: "Reset fee" },
  { group: "expense", kind: "Activation fee", label: "Activation fee" },
  { group: "expense", kind: "Subscription fee", label: "Subscription fee" },
  { group: "expense", kind: "Other prop fee", label: "Other prop expense" },
  { group: "payout", kind: "Payout", label: "Payout received" },
  { group: "pending", kind: "Payout", label: "Payout pending (not received)" },
  { group: "refund", kind: "Refund", label: "Refund received" },
];

const LIVE_TYPES: RecordType[] = [
  { group: "transfer", kind: "Deposit", label: "Personal broker deposit" },
  { group: "transfer", kind: "Withdrawal", label: "Personal broker withdrawal" },
  { group: "liveExpense", kind: "Account setup fee", label: "Account setup fee" },
  { group: "liveExpense", kind: "Broker platform fee", label: "Broker platform fee" },
  { group: "liveExpense", kind: "Other account expense", label: "Other live account expense" },
];

const typeId = ({ group, kind }: Pick<RecordType, "group" | "kind">) => `${group}|${kind}`;
export const recordTypeId = (record: CashRecord) => typeId(record);
const typesFor = (account: Account) => (isProp(account) ? PROP_TYPES : LIVE_TYPES);

/** Record types an account may hold, as select options. */
export const recordTypeOptions = (account: Account) => typesFor(account).map((t) => ({ value: typeId(t), label: t.label }));

const STATUS: Record<CashGroup, CashStatus> = {
  expense: "Paid",
  liveExpense: "Paid",
  overhead: "Paid",
  overheadRefund: "Received",
  payable: "Unpaid",
  payout: "Received",
  refund: "Received",
  pending: "Pending",
  transfer: "Settled",
};

export interface FinancialRecordInput {
  accountId: string;
  type: string;
  amount: string;
  date: string;
  reference: string;
  deductibility?: string;
  deductibleValue?: string;
  deductibleUnit?: string;
}

type Result = { error: string } | { record: CashRecord };

/**
 * A demo account's money is virtual, and a ledger row has no mark for simulated cash, so a demo account holds no account-specific record:
 * a virtual deposit, payout or fee would read as real cash. A real cost of testing is a general expense, which may link the demo account.
 */
export const DEMO_CASH =
  "A demo account holds virtual money only, so it takes no fee, deposit, withdrawal, payout or refund. Record a real cost as a general expense; it may link this account.";

/** Validates an account-specific entry and builds its record. General records: `buildGeneralRecord`. */
export function buildFinancialRecord(input: FinancialRecordInput, accounts: readonly Account[], id: string, receipt?: EvidenceFile): Result {
  const account = accounts.find((a) => a.id === input.accountId);
  const type = account && typesFor(account).find((t) => typeId(t) === input.type);
  const cents = parseCents(input.amount);
  if (!account || !type || !cents || !isValidIsoDate(input.date)) {
    return { error: "Select a valid account, type, date and amount greater than zero." };
  }
  if (isDemo(account)) return { error: DEMO_CASH };
  const reviewed = type.group === "expense" || type.group === "liveExpense";
  const review = reviewed ? reviewFields(input.deductibility, cents, input.deductibleValue, input.deductibleUnit) : { fields: {} };
  if ("error" in review) return review;
  return {
    record: {
      id,
      account: account.id,
      date: input.date,
      kind: type.kind,
      group: type.group,
      amount: cents / 100,
      status: STATUS[type.group],
      source: "Manual preview",
      ...(input.reference && { reference: input.reference }),
      ...review.fields,
      ...(receipt && { receipt }),
    },
  };
}
