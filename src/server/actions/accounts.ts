"use server";

import { firmKey, parseAccountFields, parseFirmFields, type AccountFields, type FirmFields } from "@/lib/accounts/account-input";
import { parseInitialRecords, type InitialRecordFields } from "@/lib/accounts/initial-records";
import { manilaToday } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";
import * as dal from "@/server/dal/accounts";
import { purgeDeleting } from "@/server/dal/files";
import { requireUser } from "@/server/session";
import { describeFailure, type Result } from "./results";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every action starts from the verified session: `requireUser` sends anyone else to the sign-in page, and the workspace is looked up on
 * the server. Ids from the browser only select records inside that workspace. A demo build has no database and refuses every action.
 */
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
  throw new dal.RecordError("invalid", error);
};
const knownId = (id: unknown): string => (typeof id === "string" && UUID.test(id) ? id : invalid("This record no longer exists."));
const accountValues = (fields: AccountFields) => {
  const parsed = parseAccountFields(fields, manilaToday());
  return "error" in parsed ? invalid(parsed.error) : parsed.value;
};
const firmValues = (fields: FirmFields) => {
  const parsed = parseFirmFields(fields);
  return "error" in parsed ? invalid(parsed.error) : parsed.value;
};
const counts = (raw: unknown): dal.AccountLinkCounts => {
  const keys = ["trades", "financialRecords", "certificates", "journalRecords", "goals", "generalExpenses"] as const;
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(
    keys.map((key) => [key, Number.isSafeInteger(source[key]) && Number(source[key]) >= 0 ? source[key] : invalid("Review the counts again.")]),
  ) as unknown as dal.AccountLinkCounts;
};

export async function loadAccountsAction() {
  return run("load accounts", (viewer) => dal.listAccountData(viewer));
}

/** Saves a new account, with its initial fee and deposit when given, in one transaction. */
export async function createAccountAction(fields: AccountFields, initial?: InitialRecordFields) {
  return run("create account", (viewer) => {
    const values = accountValues({ ...fields, status: "Created" });
    const entries = parseInitialRecords(initial, values);
    if ("error" in entries) return invalid(entries.error);
    return dal.createAccount(viewer, values, firmKey(values.providerName), entries.value);
  });
}

export async function updateAccountAction(id: string, fields: AccountFields) {
  return run("update account", (viewer) => {
    const values = accountValues(fields);
    return dal.updateAccount(viewer, knownId(id), values, firmKey(values.providerName));
  });
}

export async function archiveAccountAction(id: string, archived: boolean) {
  return run("archive account", (viewer) => dal.setAccountArchived(viewer, knownId(id), archived === true));
}

export async function previewAccountDeletionAction(id: string) {
  return run("preview deletion", (viewer) => dal.accountDeletionPreview(viewer, knownId(id)));
}

export async function deleteAccountAction(id: string, phrase: string, confirmed: dal.AccountLinkCounts) {
  return run("delete account", async (viewer) => {
    const done = await dal.deleteAccount(viewer, knownId(id), String(phrase), counts(confirmed));
    // P2H: the deleted records' files were marked in the same transaction; a removal that fails stays queued for the next purge.
    await purgeDeleting(viewer).catch(() => undefined);
    return done;
  });
}

export async function createFirmAction(fields: FirmFields) {
  return run("create prop firm", (viewer) => dal.createFirm(viewer, firmValues(fields)));
}

export async function updateFirmAction(id: string, fields: FirmFields) {
  return run("update prop firm", (viewer) => dal.updateFirm(viewer, knownId(id), firmValues(fields)));
}

export async function deleteFirmAction(id: string) {
  return run("delete prop firm", (viewer) => dal.deleteFirm(viewer, knownId(id)));
}
