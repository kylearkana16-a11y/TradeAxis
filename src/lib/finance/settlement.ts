import { DEMO_TODAY, isValidIsoDate } from "@/lib/dates";
import type { CashRecord, Settlement, Settlements } from "@/lib/domain/types";

/**
 * Turns each settled pending payout into received cash. The pending entry itself is never edited: the settlement is
 * kept beside it, so one payout is either pending or received and its cash counts once.
 */
export function applySettlements(records: readonly CashRecord[], settlements: Settlements): CashRecord[] {
  const pending = new Map(records.filter((r) => r.group === "pending").map((r) => [r.id, r]));
  const recorded = new Map<string, CashRecord>();
  for (const [id, { recordId }] of Object.entries(settlements)) {
    const entry = pending.get(id);
    if (entry && recordId && records.some((r) => r.id === recordId && r.group === "payout")) recorded.set(recordId, entry);
  }
  const absorbed = new Set(Array.from(recorded.values(), (r) => r.id));
  return records.flatMap((r): CashRecord[] => {
    const linked = recorded.get(r.id);
    if (linked) return [{ ...r, pendingSince: linked.date }];
    if (absorbed.has(r.id)) return [];
    const settlement = r.group === "pending" ? settlements[r.id] : undefined;
    if (!settlement || settlement.recordId) return [r];
    return [{ ...r, group: "payout", status: "Received", date: settlement.receivedDate, pendingSince: r.date }];
  });
}

const sameCents = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);

/** Received payouts that may already be the cash of this pending payout. `records` have their settlements applied. */
export const recordedReceipts = (pending: CashRecord, records: readonly CashRecord[]) =>
  records.filter(
    (r) =>
      r.group === "payout" &&
      !r.pendingSince &&
      r.account === pending.account &&
      r.date >= pending.date &&
      sameCents(r.amount, pending.amount),
  );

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

/** Validates a settlement against the current records. `recordId` links cash that is already in the ledger. */
export function buildSettlement(
  pendingId: string,
  input: { receivedDate: string; recordId: string },
  records: readonly CashRecord[],
  today = DEMO_TODAY,
): { error: string } | { settlement: Settlement } {
  const pending = records.find((r) => r.id === pendingId && r.group === "pending");
  if (!pending) return { error: "This payout is no longer pending." };
  if (input.recordId) {
    const receipt = recordedReceipts(pending, records).find((r) => r.id === input.recordId);
    return receipt
      ? { settlement: { receivedDate: receipt.date, recordId: receipt.id } }
      : { error: "The selected received payout is not available." };
  }
  const { receivedDate } = input;
  if (!isValidIsoDate(receivedDate) || receivedDate < pending.date || receivedDate > today) {
    return { error: `Enter a received date from ${pending.date} to ${today}.` };
  }
  return { settlement: { receivedDate } };
}
