"use server";

import { manilaToday } from "@/lib/dates";
import type { GeneralRecordInput } from "@/lib/finance/general";
import type { FinancialRecordInput } from "@/lib/finance/records";
import { PERSONAL } from "@/lib/mode";
import { RecordError } from "@/server/dal/core";
import * as dal from "@/server/dal/ledger";
import { purgeDeleting } from "@/server/dal/files";
import { requireUser } from "@/server/session";
import { describeFailure, type Result } from "./results";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same rules as the account actions: the verified session first, the workspace found on the server, ids only select inside it. */
async function run<T>(name: string, work: (viewer: Awaited<ReturnType<typeof requireUser>>) => Promise<T>): Promise<Result<T>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Saving needs the private workspace." };
  const viewer = await requireUser();
  try {
    return { ok: true, data: await work(viewer) };
  } catch (error) {
    return describeFailure(name, error);
  }
}

const invalid = (error: string): never => {
  throw new RecordError("invalid", error);
};
const knownId = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : invalid("This record no longer exists."));

/** Reads only the expected text fields of an untrusted object. Anything else in it is ignored. */
function textFields<K extends string>(raw: unknown, keys: readonly K[]): Record<K, string> {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => [key, typeof source[key] === "string" ? (source[key] as string).trim() : ""])) as Record<K, string>;
}

const GENERAL_KEYS = [
  "type", "category", "customCategory", "description", "amount", "currency", "status", "date", "accountId", "recurring", "deductibility",
  "deductibleValue", "deductibleUnit", "reference",
] as const satisfies readonly (keyof GeneralRecordInput)[];
const ACCOUNT_KEYS = [
  "accountId", "type", "amount", "date", "reference", "deductibility", "deductibleValue", "deductibleUnit",
] as const satisfies readonly (keyof FinancialRecordInput)[];

function draftOf(raw: unknown): dal.LedgerDraft {
  const scope = (raw as { scope?: unknown } | null)?.scope;
  const fields = (raw as { fields?: unknown } | null)?.fields;
  if (scope === "general") return { scope, fields: textFields(fields, GENERAL_KEYS), rate: textFields((raw as { rate?: unknown }).rate, ["rate", "source"]) };
  if (scope === "account") return { scope, fields: textFields(fields, ACCOUNT_KEYS) };
  return invalid("Choose general or account-specific.");
}

export async function loadLedgerAction() {
  return run("load ledger", (viewer) => dal.listLedger(viewer));
}

/** `id` is chosen by the form when it opens, so the same submission sent twice saves one record. */
export async function createLedgerEntryAction(id: string, draft: unknown) {
  return run("create ledger entry", (viewer) => dal.createLedgerEntry(viewer, knownId(id), draftOf(draft), manilaToday()));
}

export async function updateLedgerEntryAction(id: string, draft: unknown) {
  return run("update ledger entry", (viewer) => dal.updateLedgerEntry(viewer, knownId(id), draftOf(draft), manilaToday()));
}

export async function deleteLedgerEntryAction(id: string, phrase: string) {
  return run("delete ledger entry", async (viewer) => {
    const done = await dal.deleteLedgerEntry(viewer, knownId(id), String(phrase));
    await purgeDeleting(viewer).catch(() => undefined);
    return done;
  });
}

/** `id` of the receipt is chosen by the form when it opens, so the same submission sent twice records one receipt. */
export async function recordPayoutReceiptAction(pendingId: string, input: unknown) {
  return run("record payout receipt", (viewer) => {
    const fields = textFields(input, ["id", "amount", "receivedDate", "recordId", "reference", "notes"]);
    return dal.recordPayoutReceipt(viewer, knownId(pendingId), { ...fields, id: knownId(fields.id), recordId: fields.recordId && knownId(fields.recordId) }, manilaToday());
  });
}

export async function reversePayoutReceiptAction(receiptId: string, input: unknown) {
  return run("reverse payout receipt", (viewer) => dal.reversePayoutReceipt(viewer, knownId(receiptId), textFields(input, ["kind", "reason", "date"]), manilaToday()));
}
