import { isValidIsoDate } from "@/lib/dates";
import { isProp, type Account, type CashGroup, type CashRecord, type CashStatus } from "@/lib/domain/types";
import { inGroup, settledPropCash } from "./cash";
import { parseCents } from "./money";

/** Ledger sections of the Finances page. "prop" holds settled prop cash only. */
export type FinanceTab = "prop" | "pending" | "transfer" | "liveExpense" | "overhead";

export const ledgerRecords = (records: readonly CashRecord[], tab: FinanceTab) =>
  tab === "prop" ? settledPropCash(records) : inGroup(records, tab);

const tabOf = (group: CashGroup): FinanceTab =>
  group === "expense" || group === "payout" || group === "refund" ? "prop" : group;

interface RecordType {
  group: CashGroup;
  kind: string;
  label: string;
}

const OPERATING: RecordType = { group: "overhead", kind: "Operating cost", label: "General operating expense" };

const PROP_TYPES: RecordType[] = [
  { group: "expense", kind: "Evaluation fee", label: "Evaluation fee" },
  { group: "expense", kind: "Reset fee", label: "Reset fee" },
  { group: "expense", kind: "Activation fee", label: "Activation fee" },
  { group: "expense", kind: "Subscription fee", label: "Subscription fee" },
  { group: "expense", kind: "Other prop fee", label: "Other prop expense" },
  { group: "payout", kind: "Payout", label: "Payout received" },
  { group: "pending", kind: "Payout", label: "Payout pending (not received)" },
  { group: "refund", kind: "Refund", label: "Refund received" },
  OPERATING,
];

const LIVE_TYPES: RecordType[] = [
  { group: "transfer", kind: "Deposit", label: "Personal broker deposit" },
  { group: "transfer", kind: "Withdrawal", label: "Personal broker withdrawal" },
  { group: "liveExpense", kind: "Account setup fee", label: "Account setup fee" },
  { group: "liveExpense", kind: "Broker platform fee", label: "Broker platform fee" },
  { group: "liveExpense", kind: "Other account expense", label: "Other live account expense" },
  OPERATING,
];

const typeId = ({ group, kind }: RecordType) => `${group}|${kind}`;
const typesFor = (account: Account) => (isProp(account) ? PROP_TYPES : LIVE_TYPES);

/** Record types an account may hold, as select options. */
export const recordTypeOptions = (account: Account) => typesFor(account).map((t) => ({ value: typeId(t), label: t.label }));

const STATUS: Record<CashGroup, CashStatus> = {
  expense: "Paid",
  liveExpense: "Paid",
  overhead: "Paid",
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
}

type Result = { error: string } | { record: CashRecord; tab: FinanceTab };

/** Validates the entry form and builds one record, plus the ledger section that lists it. */
export function buildFinancialRecord(input: FinancialRecordInput, accounts: readonly Account[], newId: (prefix: string) => string): Result {
  const account = accounts.find((a) => a.id === input.accountId);
  const type = account && typesFor(account).find((t) => typeId(t) === input.type);
  const cents = parseCents(input.amount);
  if (!account || !type || !cents || !isValidIsoDate(input.date)) {
    return { error: "Select a valid account, type, date and amount greater than zero." };
  }
  return {
    record: {
      id: newId("M"),
      account: account.id,
      date: input.date,
      kind: type.kind,
      group: type.group,
      amount: cents / 100,
      status: STATUS[type.group],
      source: "Manual preview",
      ...(input.reference && { reference: input.reference }),
    },
    tab: tabOf(type.group),
  };
}
