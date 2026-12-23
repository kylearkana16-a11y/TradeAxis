import "server-only";
import { exactMoney, toAccount } from "@/lib/accounts/account-input";
import type { InitialEntry } from "@/lib/accounts/initial-records";
import type { Account, CashGroup, CashRecord, CashStatus, Deductibility, Recurrence, Settlement, Settlements } from "@/lib/domain/types";
import { isGeneral } from "@/lib/finance/cash";
import { buildGeneralRecord, type GeneralRecordInput } from "@/lib/finance/general";
import { buildFinancialRecord, recordPhrase, recordTypeId, type FinancialRecordInput } from "@/lib/finance/records";
import { applySettlements, buildSettlement } from "@/lib/finance/settlement";
import type { Prisma } from "@/generated/prisma/client";
import type { VerifiedClaims } from "@/server/db";
import { accountRecords, audit, type Db, inWorkspace, isUniqueViolation, RecordError } from "./core";

/** A form as the browser sends it. Every field is read again as text and validated by the same builders the pages use. */
export type LedgerDraft = { scope: "general"; fields: GeneralRecordInput } | { scope: "account"; fields: FinancialRecordInput };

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
    status: row.status as CashStatus,
    source: "Manual",
    ...(row.reference && { reference: row.reference }),
  };
}

async function settlementsOf(db: Db, workspaceId: string): Promise<Settlements> {
  const rows = await db.payoutSettlement.findMany({ where: { workspaceId }, select: { pendingEntryId: true, receivedDate: true, receiptEntryId: true } });
  return Object.fromEntries(
    rows.map((s) => [s.pendingEntryId, { receivedDate: isoDay(s.receivedDate), ...(s.receiptEntryId && { recordId: s.receiptEntryId }) }]),
  );
}

async function ledgerOf(db: Db, workspaceId: string) {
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

const columns = (record: CashRecord, amount: string) => ({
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
  return inWorkspace(viewer, async (db, workspaceId) => {
    const { record, amount } = validated(draft, await accountsOf(db, workspaceId), id, today);
    const { count } = await db.ledgerEntry.createMany({ data: [{ id, workspaceId, source: "manual", ...columns(record, amount) }], skipDuplicates: true });
    const row = await db.ledgerEntry.findFirst({ where: { id, workspaceId }, select: ENTRY });
    // The id exists outside this workspace: refuse without saying more.
    if (!row) throw new RecordError("duplicate", "This record could not be saved. Reload the page and enter it again.");
    if (count) await audit(db, viewer, workspaceId, "ledger_entry.created", "ledger_entry", id, { fields: Object.keys(columns(record, amount)) });
    return { record: toCashRecord(row), repeated: count === 0 };
  });
}

/**
 * Corrects a record in place: the id stays, an audit line names the changed fields. A settled pending payout keeps its original row and
 * date, and the correction of its receipt date goes to the settlement, so the cash still counts once. A payout that settles a pending
 * payout keeps its account and type.
 */
export function updateLedgerEntry(viewer: VerifiedClaims, id: string, draft: LedgerDraft, today: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const beforeRow = await lockedEntry(db, workspaceId, id);
    const before = toCashRecord(beforeRow);
    if (isGeneral(before) !== (draft.scope === "general")) throw new RecordError("invalid", "A record cannot move between general and account-specific.");
    const settlement = await db.payoutSettlement.findFirst({ where: { workspaceId, pendingEntryId: id } });
    const linked = await db.payoutSettlement.findFirst({ where: { workspaceId, receiptEntryId: id }, select: { pendingEntry: { select: { entryDate: true } } } });
    // A historical link to a demo account may stay on its own record; a new one is refused.
    const { record, amount } = validated(draft, await accountsOf(db, workspaceId), id, today, before.account);
    let settlementChanged = false;
    let saved: CashRecord;
    if (settlement && !settlement.receiptEntryId) {
      // Shown as a received payout: only its amount, reference and received date can change.
      if (recordTypeId(record) !== "payout|Payout" || record.account !== before.account) {
        throw new RecordError("invalid", "A received payout that settled a pending payout keeps its account and type.");
      }
      if (record.date < before.date) throw new RecordError("invalid", `Enter a received date from ${before.date} to ${today}.`);
      const row = await db.ledgerEntry.update({
        where: { id },
        data: { amount, reference: record.reference ?? null },
        select: ENTRY,
      });
      if (isoDay(settlement.receivedDate) !== record.date) {
        await db.payoutSettlement.update({ where: { id: settlement.id }, data: { receivedDate: dateColumn(record.date) } });
        settlementChanged = true;
      }
      saved = toCashRecord(row);
    } else {
      if (linked && (recordTypeId(record) !== "payout|Payout" || record.account !== before.account)) {
        throw new RecordError("invalid", "This payout settles a pending payout, so it keeps its account and type. Delete it to reopen the pending payout.");
      }
      const since = linked && isoDay(linked.pendingEntry.entryDate);
      if (since && record.date < since) throw new RecordError("invalid", `This payout settles one pending since ${since}. Enter a date from ${since}.`);
      saved = toCashRecord(await db.ledgerEntry.update({ where: { id }, data: columns(record, amount), select: ENTRY }));
      if (since) await db.payoutSettlement.updateMany({ where: { workspaceId, receiptEntryId: id }, data: { receivedDate: dateColumn(record.date) } });
    }
    const fields = [...changedFields(before, saved), ...(settlementChanged ? ["receivedDate"] : [])];
    await audit(db, viewer, workspaceId, "ledger_entry.updated", "ledger_entry", id, { fields });
    return { record: saved, settlements: await settlementsOf(db, workspaceId) };
  });
}

/**
 * Deletes one record after the exact confirmation text. Its settlement goes with it through the database's cascade, so a payout it had
 * settled becomes pending again, as in the demo. Nothing else is touched.
 */
export function deleteLedgerEntry(viewer: VerifiedClaims, id: string, phrase: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const before = toCashRecord(await lockedEntry(db, workspaceId, id));
    if (phrase !== recordPhrase(before)) throw new RecordError("changed", "The confirmation text does not match the record. Nothing was deleted.");
    await db.ledgerEntry.delete({ where: { id } });
    await audit(db, viewer, workspaceId, "ledger_entry.deleted", "ledger_entry", id, {});
    return { id, settlements: await settlementsOf(db, workspaceId) };
  });
}

/**
 * Marks a pending payout received, in one transaction. The pending row is locked, so two submissions cannot both settle it; the same
 * settlement sent again is answered as done. A receipt already in the ledger is linked only when it passes the deterministic rule
 * (`recordedReceipts`: same account and amount, on or after the pending date, not linked yet) and the owner chose it.
 */
export function settlePayout(viewer: VerifiedClaims, pendingId: string, input: { receivedDate: string; recordId: string }, today: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const pending = await lockedEntry(db, workspaceId, pendingId);
    if (pending.group !== "pending") throw new RecordError("changed", "This payout is no longer pending. Nothing was changed.");
    const known = await db.payoutSettlement.findFirst({ where: { workspaceId, pendingEntryId: pendingId } });
    if (known) {
      const same = (known.receiptEntryId ?? "") === input.recordId && (input.recordId || isoDay(known.receivedDate) === input.receivedDate);
      if (!same) throw new RecordError("changed", "This payout was already marked received. Nothing was changed.");
      return { pendingId, settlement: { receivedDate: isoDay(known.receivedDate), ...(known.receiptEntryId && { recordId: known.receiptEntryId }) }, repeated: true };
    }
    if (input.recordId) await lockedEntry(db, workspaceId, input.recordId);
    const { cash, settlements } = await ledgerOf(db, workspaceId);
    const built = buildSettlement(pendingId, input, applySettlements(cash, settlements), today);
    if ("error" in built) throw new RecordError("invalid", built.error);
    const settlement: Settlement = built.settlement;
    try {
      const row = await db.payoutSettlement.create({
        data: { workspaceId, pendingEntryId: pendingId, receivedDate: dateColumn(settlement.receivedDate), receiptEntryId: settlement.recordId ?? null },
        select: { id: true },
      });
      await audit(db, viewer, workspaceId, "payout_settlement.created", "payout_settlement", row.id, {
        fields: ["pendingEntryId", "receivedDate", ...(settlement.recordId ? ["receiptEntryId"] : [])],
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new RecordError("changed", "That received payout already settles another pending payout. Nothing was changed.");
      throw error;
    }
    return { pendingId, settlement, repeated: false };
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
