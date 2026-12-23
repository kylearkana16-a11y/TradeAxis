import { DEMO_TODAY, isValidIsoDate } from "@/lib/dates";
import type { CashRecord, ReversalKind, Settlement, SettlementReversal, Settlements } from "@/lib/domain/types";
import { parseCents } from "./money";

/**
 * Payout settlement: one pending payout (the request) may be received in several receipts. Its status is always derived from the
 * receipts, never stored. All sums run in whole cents, so they are exact.
 *
 * - A receipt counts as received cash on its own date, at its own amount.
 * - A receipt reversed as a recording error never counts, in any period: it was entered by mistake. Its record and reason stay.
 * - A receipt reversed as returned money keeps counting on its own date, and a negative received payout counts on the reversal date,
 *   so earlier months are never rewritten and the cumulative total nets to zero.
 * - Net received = active receipts; outstanding = requested − net received. A request is never received beyond its amount.
 */

export type PayoutStatus = "Pending" | "Partially Received" | "Fully Received";

export const REVERSALS: Record<ReversalKind, string> = {
  error: "Recording error",
  returned: "Payment returned",
};

const cents = (amount: number) => Math.round(amount * 100);

/** Accepts the stored form of every browser version: a list, or one complete settlement saved before P2E.1. */
export function normalizeSettlements(raw: unknown): Settlements {
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).flatMap(([id, value]) => {
      const list = (Array.isArray(value) ? value : [value]).filter((s): s is Settlement => Boolean(s && typeof s === "object" && "receivedDate" in s));
      return list.length ? [[id, list]] : [];
    }),
  );
}

/** Stable id of a receipt as the pages show it. An earlier complete settlement keeps its pending payout's id. */
export const receiptKey = (pendingId: string, receipt: Settlement) => receipt.id ?? pendingId;

/** Cents of one receipt. A linked receipt is the amount of its ledger record; an earlier complete settlement the whole request. */
function receiptCents(pending: CashRecord, receipt: Settlement, records: readonly CashRecord[]) {
  if (receipt.amount !== undefined) return cents(receipt.amount);
  const linked = receipt.recordId && records.find((r) => r.id === receipt.recordId);
  return cents(linked ? linked.amount : pending.amount);
}

export interface ReceiptView {
  key: string;
  receipt: Settlement;
  amount: number;
  /** Counts in net received: not reversed, and its linked ledger record (if any) exists. */
  active: boolean;
}

export interface PayoutProgress {
  pending: CashRecord;
  requested: number;
  received: number;
  outstanding: number;
  status: PayoutStatus;
  receipts: ReceiptView[];
}

/** Settlement state of one pending payout. `records` are the stored records, before settlements are applied. */
export function payoutProgress(pending: CashRecord, list: readonly Settlement[] = [], records: readonly CashRecord[] = []): PayoutProgress {
  const receipts = list.map((receipt) => ({
    key: receiptKey(pending.id, receipt),
    receipt,
    amount: receiptCents(pending, receipt, records) / 100,
    active: !receipt.reversal && (!receipt.recordId || records.some((r) => r.id === receipt.recordId && r.group === "payout")),
  }));
  const requestedCents = cents(pending.amount);
  const receivedCents = receipts.reduce((total, r) => total + (r.active ? cents(r.amount) : 0), 0);
  return {
    pending,
    requested: requestedCents / 100,
    received: receivedCents / 100,
    outstanding: (requestedCents - receivedCents) / 100,
    status: receivedCents === 0 ? "Pending" : receivedCents >= requestedCents ? "Fully Received" : "Partially Received",
    receipts,
  };
}

/** Every pending payout with its settlement state, by id. */
export function payoutsOf(records: readonly CashRecord[], settlements: Settlements): Map<string, PayoutProgress> {
  return new Map(records.filter((r) => r.group === "pending").map((r) => [r.id, payoutProgress(r, settlements[r.id], records)]));
}

/** Ledger records that are receipts of a pending payout, so they are never linked again or deleted outside a reversal. */
export const linkedRecordIds = (settlements: Settlements) =>
  new Set(Object.values(settlements).flatMap((list) => list.flatMap((s) => (s.recordId ? [s.recordId] : []))));

/** True when deleting the record would erase settlement history. */
export const hasSettlementHistory = (id: string, settlements: Settlements) => Boolean(settlements[id]?.length) || linkedRecordIds(settlements).has(id);

/**
 * Turns receipts into received cash. The pending entry itself is never edited: a partly received one is shown at its outstanding
 * balance, a fully received one is replaced by its receipts, so each amount counts once.
 */
export function applySettlements(records: readonly CashRecord[], settlements: Settlements): CashRecord[] {
  const payouts = payoutsOf(records, settlements);
  const linked = new Map<string, CashRecord>();
  const added: CashRecord[] = [];
  for (const { pending, receipts } of payouts.values()) {
    for (const { key, receipt, amount, active } of receipts) {
      if (receipt.reversal?.kind === "error" || (!active && !receipt.reversal)) continue;
      const own = receipt.recordId && records.find((r) => r.id === receipt.recordId && r.group === "payout");
      if (receipt.recordId && !own) continue;
      const cash: CashRecord = own
        ? { ...own, pendingSince: pending.date, receiptOf: pending.id }
        : {
            ...pending,
            id: key,
            group: "payout",
            status: "Received",
            date: receipt.receivedDate,
            amount,
            pendingSince: pending.date,
            receiptOf: pending.id,
            derived: true,
            ...(receipt.reference && { reference: receipt.reference }),
          };
      if (own) linked.set(own.id, cash);
      else added.push(cash);
      if (receipt.reversal?.kind === "returned" && receipt.reversal.date) {
        added.push({
          ...cash,
          id: `${key}:reversal`,
          kind: "Payout reversal",
          date: receipt.reversal.date,
          amount: -amount,
          description: receipt.reversal.reason,
          reversalOf: key,
          derived: true,
          source: pending.source,
        });
      }
    }
  }
  return [
    ...records.flatMap((r): CashRecord[] => {
      const progress = r.group === "pending" ? payouts.get(r.id) : undefined;
      if (progress && progress.received > 0) {
        return progress.outstanding > 0 ? [{ ...r, amount: progress.outstanding, requested: progress.requested }] : [];
      }
      return [linked.get(r.id) ?? r];
    }),
    ...added,
  ];
}

const sameCents = (a: number, b: number) => cents(a) === cents(b);

/**
 * Received payouts already in the ledger that may be a receipt of this pending payout: same account, on or after the request date, not
 * a receipt yet, and not above the outstanding balance. `records` have their settlements applied. The owner picks one; none is linked
 * by guess.
 */
export const recordedReceipts = (pending: CashRecord, records: readonly CashRecord[], settlements: Settlements = {}) => {
  const used = linkedRecordIds(settlements);
  return records.filter(
    (r) =>
      r.group === "payout" &&
      !r.receiptOf &&
      !r.pendingSince &&
      !used.has(r.id) &&
      r.amount > 0 &&
      r.account === pending.account &&
      r.date >= pending.date &&
      cents(r.amount) <= cents(pending.amount),
  );
};

/** The pending payout a newly entered received payout would probably duplicate. */
export const pendingMatch = (received: CashRecord, records: readonly CashRecord[]) =>
  received.group === "payout"
    ? records.find(
        (r) =>
          r.group === "pending" &&
          r.account === received.account &&
          r.date <= received.date &&
          sameCents(r.amount, received.amount),
      )
    : undefined;

export interface ReceiptInput {
  /** Chosen by the form when it opens, so the same submission sent twice is one receipt. */
  id: string;
  amount: string;
  receivedDate: string;
  /** A received payout already in the ledger. */
  recordId: string;
  reference: string;
  notes: string;
}

const MAX_TEXT = 500;

/**
 * Validates one receipt against the stored records (before settlements are applied) and the current settlements. Refuses an amount
 * above the outstanding balance: an overpayment or a changed request needs its own reconciliation, never a silent change.
 */
export function buildReceipt(
  pendingId: string,
  input: ReceiptInput,
  records: readonly CashRecord[],
  settlements: Settlements,
  today = DEMO_TODAY,
  now = new Date().toISOString(),
): { error: string } | { receipt: Settlement } {
  const pending = records.find((r) => r.id === pendingId && r.group === "pending");
  if (!pending) return { error: "This payout request no longer exists." };
  const progress = payoutProgress(pending, settlements[pendingId], records);
  if (progress.outstanding <= 0) return { error: "This payout is already fully received." };
  if (input.reference.length > MAX_TEXT || input.notes.length > MAX_TEXT) return { error: `Keep the reference and notes under ${MAX_TEXT} characters.` };
  const text = { ...(input.reference && { reference: input.reference }), ...(input.notes && { notes: input.notes }) };
  if (input.recordId) {
    const applied = applySettlements(records, settlements);
    const record = recordedReceipts({ ...pending, amount: progress.outstanding }, applied, settlements).find((r) => r.id === input.recordId);
    return record
      ? { receipt: { id: input.id, receivedDate: record.date, amount: record.amount, recordId: record.id, ...text, createdAt: now } }
      : { error: "The selected received payout is not available." };
  }
  const amount = parseCents(input.amount);
  if (!amount) return { error: "Enter a received amount greater than zero, with two decimals maximum." };
  if (amount > cents(progress.outstanding)) {
    const currency = pending.currency ?? "USD";
    const owed = `${currency === "USD" ? "$" : `${currency} `}${progress.outstanding.toFixed(2)}`;
    return { error: `This is more than the outstanding ${owed}. An overpayment needs its own reconciliation.` };
  }
  const { receivedDate } = input;
  if (!isValidIsoDate(receivedDate) || receivedDate < pending.date || receivedDate > today) {
    return { error: `Enter a received date from ${pending.date} to ${today}.` };
  }
  return { receipt: { id: input.id, receivedDate, amount: amount / 100, ...text, createdAt: now } };
}

export interface ReversalInput {
  kind: string;
  reason: string;
  /** Day the money went back; only for a returned payment. */
  date: string;
}

/** Validates a reversal of one receipt. A receipt is reversed once; its record is kept. */
export function buildReversal(receipt: Settlement, input: ReversalInput, today = DEMO_TODAY, now = new Date().toISOString()): { error: string } | { reversal: SettlementReversal } {
  if (receipt.reversal) return { error: "This receipt was already reversed." };
  if (!Object.hasOwn(REVERSALS, input.kind)) return { error: "Choose a recording error or a returned payment." };
  const reason = input.reason.trim();
  if (!reason || reason.length > MAX_TEXT) return { error: `Enter the reason for the reversal, up to ${MAX_TEXT} characters.` };
  if (input.kind === "error") return { reversal: { kind: "error", reason, at: now } };
  if (!isValidIsoDate(input.date) || input.date < receipt.receivedDate || input.date > today) {
    return { error: `Enter the date the money went back, from ${receipt.receivedDate} to ${today}.` };
  }
  return { reversal: { kind: "returned", reason, date: input.date, at: now } };
}
