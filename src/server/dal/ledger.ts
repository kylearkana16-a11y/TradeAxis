import "server-only";
import { exactMoney, toAccount } from "@/lib/accounts/account-input";
import type { InitialEntry } from "@/lib/accounts/initial-records";
import type { Account, CashGroup, CashRecord, CashStatus, Deductibility, Recurrence, ReversalKind, Settlement, Settlements } from "@/lib/domain/types";
import { isGeneral } from "@/lib/finance/cash";
import { buildGeneralRecord, type GeneralRecordInput } from "@/lib/finance/general";
import { buildFinancialRecord, recordPhrase, type FinancialRecordInput } from "@/lib/finance/records";
import { buildReceipt, buildReversal, type ReceiptInput, type ReversalInput } from "@/lib/finance/settlement";
import type { Prisma } from "@/generated/prisma/client";
import type { VerifiedClaims } from "@/server/db";
import { accountRecords, audit, type Db, inWorkspace, isUniqueViolation, RecordError } from "./core";
import { FILE_VIEW, readyFile, stageParentFiles } from "./files";
import { lockedRateFor, type RecordRate } from "./currency";
import { withDayRate } from "./fx-auto";

/** A form as the browser sends it. Every field is read again as text and validated by the same builders the pages use. */
export type LedgerDraft = { scope: "general"; fields: GeneralRecordInput; rate?: RecordRate } | { scope: "account"; fields: FinancialRecordInput };

const NO_RATE: RecordRate = { rate: "", source: "" };

const ENTRY = {
  id: true,
  accountId: true,
  group: true,
  kind: true,
  amount: true,
  currency: true,
  entryDate: true,
  status: true,
  description: true,
  reference: true,
  recurring: true,
  deductibility: true,
  deductibleAmount: true,
  fxRateId: true,
  // P2H: supporting evidence only. Never part of an amount, a conversion or a deductibility decision.
  receiptFile: { select: FILE_VIEW },
} as const satisfies Prisma.LedgerEntrySelect;
type EntryRow = Prisma.LedgerEntryGetPayload<{ select: typeof ENTRY }>;

const MISSING = "This financial record no longer exists. It may have been deleted in another tab. Nothing was changed.";
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const dateColumn = (day: string) => new Date(`${day}T00:00:00Z`);

/** Stored cents become a number for the engine. Exact below about 90 trillion; anything larger is an error, never a rounding. */
function amountOf(value: Prisma.Decimal): number {
  const text = value.toFixed(2);
  if (!Number.isSafeInteger(Number(text.replace(".", "")))) throw new Error("ledger amount outside the safe range");
  return Number(text);
}

/** One saved row as the pages know it. A missing optional value stays missing. */
export function toCashRecord(row: EntryRow): CashRecord {
  return {
    id: row.id,
    date: isoDay(row.entryDate),
    account: row.accountId ?? "",
    kind: row.kind,
    group: row.group as CashGroup,
    amount: amountOf(row.amount),
    ...(["overhead", "overheadRefund", "payable"].includes(row.group) && { currency: row.currency }),
    ...(row.description && { description: row.description }),
    ...(row.recurring && { recurring: row.recurring as Recurrence }),
    ...(row.deductibility && { deductibility: row.deductibility as Deductibility }),
    ...(row.deductibleAmount && { deductibleAmount: amountOf(row.deductibleAmount) }),
    status: row.status as CashStatus,
    source: "Manual",
    ...(row.reference && { reference: row.reference }),
    ...(row.fxRateId && { fxRateId: row.fxRateId }),
    ...receiptOf(row),
  };
}

function receiptOf(row: EntryRow): Pick<CashRecord, "receipt"> {
  const file = readyFile(row.receiptFile);
  return file ? { receipt: { name: file.name, mime: file.mime, data: "", fileId: file.id, size: file.size } } : {};
}

const RECEIPT = {
  id: true,
  pendingEntryId: true,
  receivedDate: true,
  receiptEntryId: true,
  amount: true,
  reference: true,
  notes: true,
  reversalKind: true,
  reversalReason: true,
  reversalDate: true,
  reversedAt: true,
  createdAt: true,
} as const satisfies Prisma.PayoutSettlementSelect;
type ReceiptRow = Prisma.PayoutSettlementGetPayload<{ select: typeof RECEIPT }>;

function toSettlement(row: ReceiptRow): Settlement {
  return {
    id: row.id,
    receivedDate: isoDay(row.receivedDate),
    amount: amountOf(row.amount),
    ...(row.receiptEntryId && { recordId: row.receiptEntryId }),
    ...(row.reference && { reference: row.reference }),
    ...(row.notes && { notes: row.notes }),
    createdAt: row.createdAt.toISOString(),
    ...(row.reversalKind && {
      reversal: {
        kind: row.reversalKind as ReversalKind,
        reason: row.reversalReason ?? "",
        ...(row.reversalDate && { date: isoDay(row.reversalDate) }),
        at: (row.reversedAt ?? row.createdAt).toISOString(),
      },
    }),
  };
}

/** Receipts of every pending payout, oldest first. */
async function settlementsOf(db: Db, workspaceId: string): Promise<Settlements> {
  const rows = await db.payoutSettlement.findMany({ where: { workspaceId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: RECEIPT });
  const out: Settlements = {};
  for (const row of rows) (out[row.pendingEntryId] ??= []).push(toSettlement(row));
  return out;
}

export async function ledgerOf(db: Db, workspaceId: string) {
  const rows = await db.ledgerEntry.findMany({ where: { workspaceId }, orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }], select: ENTRY });
  return { cash: rows.map(toCashRecord), settlements: await settlementsOf(db, workspaceId) };
}

/** Every saved financial record and settlement of the workspace. Settlements are applied by the pages, as for the demo. */
export const listLedger = (viewer: VerifiedClaims) => inWorkspace(viewer, ledgerOf);

const accountsOf = async (db: Db, workspaceId: string): Promise<Account[]> => (await accountRecords(db, workspaceId)).map(toAccount);

/** Locks one entry of the workspace for the rest of the transaction, so a concurrent edit, settlement or deletion waits. */
async function lockedEntry(db: Db, workspaceId: string, id: string): Promise<EntryRow> {
  const locked = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.ledger_entries WHERE id = ${id}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
  if (!locked.length) throw new RecordError("missing", MISSING);
  return db.ledgerEntry.findUniqueOrThrow({ where: { id }, select: ENTRY });
}

/**
 * Validates a form against the workspace's own accounts with the shared builders, and returns the record with the exact decimal text
 * that was typed. An account id of another workspace is simply not found.
 */
function validated(draft: LedgerDraft, accounts: readonly Account[], id: string, today: string, keptAccount = ""): { record: CashRecord; amount: string } {
  const built =
    draft.scope === "general"
      ? buildGeneralRecord(draft.fields, accounts, id, undefined, today, keptAccount)
      : buildFinancialRecord(draft.fields, accounts, id);
  if ("error" in built) throw new RecordError("invalid", built.error);
  const amount = exactMoney(draft.fields.amount);
  if (!amount || Number(amount) !== built.record.amount) throw new RecordError("invalid", "Enter an amount greater than zero, with two decimals maximum.");
  if (!isGeneral(built.record) && built.record.date > today) {
    throw new RecordError("invalid", `A paid or received account record cannot be dated after ${today}.`);
  }
  return { record: built.record, amount };
}

const columns = (record: CashRecord, amount: string, fxRateId: string | null = null) => ({
  accountId: record.account || null,
  group: record.group,
  kind: record.kind,
  amount,
  currency: record.currency ?? "USD",
  entryDate: dateColumn(record.date),
  status: record.status,
  description: record.description ?? null,
  reference: record.reference ?? null,
  recurring: record.recurring ?? null,
  deductibility: record.deductibility ?? null,
  deductibleAmount: record.deductibleAmount === undefined ? null : record.deductibleAmount.toFixed(2),
  fxRateId,
});

const changedFields = (before: CashRecord, after: CashRecord) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (k) => JSON.stringify(before[k as keyof CashRecord]) !== JSON.stringify(after[k as keyof CashRecord]),
  );

/**
 * Saves a new record with the id the browser chose when the form opened. The same submission sent twice finds its own row and changes
 * nothing, so a double click or a retry after a lost answer never records a payment twice.
 */
export function createLedgerEntry(viewer: VerifiedClaims, id: string, draft: LedgerDraft, today: string) {
  return withDayRate((dayRate) => inWorkspace(viewer, async (db, workspaceId) => {
    const { record, amount } = validated(draft, await accountsOf(db, workspaceId), id, today);
    const known = await db.ledgerEntry.findFirst({ where: { id, workspaceId }, select: ENTRY });
    if (known) return { record: toCashRecord(known), repeated: true };
    // The rate is resolved (and a typed one saved) before the record, in the same transaction: both are saved or neither is.
    const fxRateId = await lockedRateFor(db, viewer, workspaceId, record, draft.scope === "general" ? (draft.rate ?? NO_RATE) : NO_RATE, today, undefined, dayRate);
    const { count } = await db.ledgerEntry.createMany({ data: [{ id, workspaceId, source: "manual", ...columns(record, amount, fxRateId) }], skipDuplicates: true });
    const row = await db.ledgerEntry.findFirst({ where: { id, workspaceId }, select: ENTRY });
    // The id exists outside this workspace: refuse without saying more.
    if (!row) throw new RecordError("duplicate", "This record could not be saved. Reload the page and enter it again.");
    if (count) await audit(db, viewer, workspaceId, "ledger_entry.created", "ledger_entry", id, { fields: Object.keys(columns(record, amount)) });
    return { record: toCashRecord(row), repeated: count === 0 };
  }));
}

/**
 * Corrects a record in place: the id stays, an audit line names the changed fields. Settlement history is never rewritten: a pending
 * payout with receipts keeps its account, type, amount and date, and a received payout that is a receipt keeps its account, type and
 * amount; its date follows to the receipt while the receipt is active. A partial review is checked again against the new amount.
 */
export function updateLedgerEntry(viewer: VerifiedClaims, id: string, draft: LedgerDraft, today: string) {
  return withDayRate((dayRate) => inWorkspace(viewer, async (db, workspaceId) => {
    const before = toCashRecord(await lockedEntry(db, workspaceId, id));
    if (isGeneral(before) !== (draft.scope === "general")) throw new RecordError("invalid", "A record cannot move between general and account-specific.");
    // A historical link to a demo account may stay on its own record; a new one is refused.
    const { record, amount } = validated(draft, await accountsOf(db, workspaceId), id, today, before.account);
    const same = (...keys: (keyof CashRecord)[]) => keys.every((k) => record[k] === before[k]);
    const receipts = await db.payoutSettlement.count({ where: { workspaceId, pendingEntryId: id } });
    if (receipts && !same("account", "group", "kind", "amount", "date")) {
      throw new RecordError("invalid", "This payout request already has receipts, so its account, type, amount and date stay. Reverse a receipt to correct it.");
    }
    const linked = await db.payoutSettlement.findFirst({ where: { workspaceId, receiptEntryId: id }, select: { id: true, reversalKind: true, pendingEntry: { select: { entryDate: true } } } });
    if (linked) {
      if (!same("account", "group", "kind", "amount")) {
        throw new RecordError("invalid", "This payout is a receipt of a payout request, so it keeps its account, type and amount. Reverse the receipt to correct it.");
      }
      const since = isoDay(linked.pendingEntry.entryDate);
      if (record.date !== before.date && linked.reversalKind === "returned") throw new RecordError("invalid", "This receipt was returned, so its date stays.");
      if (record.date < since && !linked.reversalKind) throw new RecordError("invalid", `This payout is a receipt of one pending since ${since}. Enter a date from ${since}.`);
    }
    // An unchanged currency and date keep the rate the record was saved with (historical protection).
    const fxRateId = await lockedRateFor(db, viewer, workspaceId, record, draft.scope === "general" ? (draft.rate ?? NO_RATE) : NO_RATE, today, before, dayRate);
    const saved = toCashRecord(await db.ledgerEntry.update({ where: { id }, data: columns(record, amount, fxRateId), select: ENTRY }));
    if (linked && !linked.reversalKind && saved.date !== before.date) {
      await db.payoutSettlement.update({ where: { id: linked.id }, data: { receivedDate: dateColumn(saved.date) } });
    }
    await audit(db, viewer, workspaceId, "ledger_entry.updated", "ledger_entry", id, { fields: changedFields(before, saved) });
    return { record: saved, settlements: await settlementsOf(db, workspaceId) };
  }));
}

const HISTORY = "This payout has settlement history. Reverse a receipt instead of deleting; the history is kept.";

/** Deletes one record after the exact confirmation text. A payout request with receipts, or a receipt, is never deleted on its own. */
export function deleteLedgerEntry(viewer: VerifiedClaims, id: string, phrase: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const before = toCashRecord(await lockedEntry(db, workspaceId, id));
    if (phrase !== recordPhrase(before)) throw new RecordError("changed", "The confirmation text does not match the record. Nothing was deleted.");
    if (await db.payoutSettlement.count({ where: { workspaceId, OR: [{ pendingEntryId: id }, { receiptEntryId: id }] } })) throw new RecordError("invalid", HISTORY);
    // P2H: the record's receipt goes with it; its object is removed after the commit.
    await stageParentFiles(db, workspaceId, { ledgerEntryId: id });
    await db.ledgerEntry.delete({ where: { id } });
    await audit(db, viewer, workspaceId, "ledger_entry.deleted", "ledger_entry", id, {});
    return { id, settlements: await settlementsOf(db, workspaceId) };
  });
}

const sameReceipt = (row: ReceiptRow, input: ReceiptInput, pendingId: string) =>
  row.pendingEntryId === pendingId && (row.receiptEntryId ?? "") === input.recordId;

/**
 * Records one receipt of a pending payout, in one transaction. The pending row is locked, so concurrent receipts are checked one after
 * the other and never exceed the requested amount (the database guard refuses it too). The receipt id is chosen by the form when it
 * opens: the same submission sent again is answered as done and saves nothing. A received payout already in the ledger is linked only
 * when the owner chose it and it passes `recordedReceipts`.
 */
export function recordPayoutReceipt(viewer: VerifiedClaims, pendingId: string, input: ReceiptInput, today: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const pending = await lockedEntry(db, workspaceId, pendingId);
    if (pending.group !== "pending") throw new RecordError("changed", "This payout is no longer pending. Nothing was changed.");
    const known = await db.payoutSettlement.findFirst({ where: { workspaceId, id: input.id }, select: RECEIPT });
    if (known) {
      if (!sameReceipt(known, input, pendingId)) throw new RecordError("changed", "This receipt was already saved differently. Nothing was changed.");
      return { pendingId, settlements: await settlementsOf(db, workspaceId), repeated: true };
    }
    if (input.recordId) await lockedEntry(db, workspaceId, input.recordId);
    const { cash, settlements } = await ledgerOf(db, workspaceId);
    const built = buildReceipt(pendingId, input, cash, settlements, today);
    if ("error" in built) throw new RecordError("invalid", built.error);
    const { receipt } = built;
    try {
      await db.payoutSettlement.create({
        data: {
          id: input.id,
          workspaceId,
          pendingEntryId: pendingId,
          receivedDate: dateColumn(receipt.receivedDate),
          amount: receipt.amount!.toFixed(2),
          receiptEntryId: receipt.recordId ?? null,
          reference: receipt.reference ?? null,
          notes: receipt.notes ?? null,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new RecordError("changed", "That received payout is already a receipt, or this receipt could not be saved. Nothing was changed.");
      throw error;
    }
    await audit(db, viewer, workspaceId, receipt.recordId ? "payout_receipt.linked" : "payout_receipt.created", "payout_settlement", input.id, {
      pendingEntryId: pendingId,
      fields: ["receivedDate", "amount", ...(receipt.recordId ? ["receiptEntryId"] : []), ...(receipt.reference ? ["reference"] : []), ...(receipt.notes ? ["notes"] : [])],
    });
    return { pendingId, settlements: await settlementsOf(db, workspaceId), repeated: false };
  });
}

/**
 * Reverses one receipt, once, keeping it and its reason. The same reversal sent again is answered as done; a different one is refused.
 * Its pending payout is locked first, as for a new receipt.
 */
export function reversePayoutReceipt(viewer: VerifiedClaims, receiptId: string, input: ReversalInput, today: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const first = await db.payoutSettlement.findFirst({ where: { workspaceId, id: receiptId }, select: { pendingEntryId: true } });
    if (!first) throw new RecordError("missing", "This receipt no longer exists. Nothing was changed.");
    await lockedEntry(db, workspaceId, first.pendingEntryId);
    const row = await db.payoutSettlement.findFirstOrThrow({ where: { workspaceId, id: receiptId }, select: RECEIPT });
    const current = toSettlement(row);
    if (current.reversal) {
      const again = current.reversal.kind === input.kind && current.reversal.reason === input.reason.trim() && (current.reversal.date ?? "") === (input.kind === "returned" ? input.date : "");
      if (!again) throw new RecordError("changed", "This receipt was already reversed. Nothing was changed.");
      return { pendingId: row.pendingEntryId, settlements: await settlementsOf(db, workspaceId), repeated: true };
    }
    const built = buildReversal(current, input, today);
    if ("error" in built) throw new RecordError("invalid", built.error);
    const { reversal } = built;
    await db.payoutSettlement.update({
      where: { id: receiptId },
      data: { reversalKind: reversal.kind, reversalReason: reversal.reason, reversalDate: reversal.date ? dateColumn(reversal.date) : null, reversedAt: new Date(reversal.at) },
    });
    await audit(db, viewer, workspaceId, "payout_receipt.reversed", "payout_settlement", receiptId, {
      pendingEntryId: row.pendingEntryId,
      kind: reversal.kind,
      fields: ["reversalKind", "reversalReason", ...(reversal.date ? ["reversalDate"] : []), "reversedAt"],
    });
    return { pendingId: row.pendingEntryId, settlements: await settlementsOf(db, workspaceId), repeated: false };
  });
}

/** Saves the initial fee and deposit of a new account inside the account's own transaction, so both are saved or neither is. */
export async function createInitialEntries(db: Db, viewer: VerifiedClaims, workspaceId: string, accountId: string, day: string, entries: readonly InitialEntry[]) {
  for (const entry of entries) {
    const row = await db.ledgerEntry.create({
      data: { workspaceId, accountId, ...entry, currency: "USD", entryDate: dateColumn(day), source: "manual" },
      select: ENTRY,
    });
    await audit(db, viewer, workspaceId, "ledger_entry.created", "ledger_entry", row.id, { fields: ["accountId", "group", "kind", "amount", "entryDate", "status"] });
  }
  return entries.length
    ? (await db.ledgerEntry.findMany({ where: { workspaceId, accountId }, orderBy: { createdAt: "asc" }, select: ENTRY })).map(toCashRecord)
    : [];
}
