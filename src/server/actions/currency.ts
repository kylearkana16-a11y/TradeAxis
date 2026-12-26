"use server";

import { manilaToday } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";
import { RecordError } from "@/server/dal/core";
import * as dal from "@/server/dal/currency";
import { forgetPageCheck, refreshRates } from "@/server/dal/fx-auto";
import { requireUser } from "@/server/session";
import { limitUser } from "@/server/user-limits";
import { describeFailure, type Result } from "./results";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same rules as the ledger actions: the verified session first, the workspace found on the server, ids only select inside it. */
async function run<T>(name: string, work: (viewer: Awaited<ReturnType<typeof requireUser>>) => Promise<T>): Promise<Result<T>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Saving needs the private workspace." };
  const viewer = await requireUser();
  try {
    return { ok: true, data: await work(viewer) };
  } catch (error) {
    return describeFailure(name, error);
  }
}

const knownId = (id: unknown): string => {
  if (typeof id === "string" && UUID.test(id)) return id;
  throw new RecordError("invalid", "This rate no longer exists.");
};

/** Reads only the expected text fields of an untrusted object. */
function textFields<K extends string>(raw: unknown, keys: readonly K[]): Record<K, string> {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => [key, typeof source[key] === "string" ? (source[key] as string).trim() : ""])) as Record<K, string>;
}

/** P2I-R2: fetches the missing rates for the saved reporting currency and returns every rate with the refresh status. */
export async function refreshRatesAction() {
  return run("refresh exchange rates", async (viewer) => {
    await limitUser(viewer, "exchange");
    forgetPageCheck(viewer);
    const { status, rates: transientRates } = await refreshRates(viewer, manilaToday());
    const { rates } = await dal.listRates(viewer);
    return { rates, fx: status, transientRates };
  });
}

export async function setReportingCurrencyAction(currency: unknown) {
  return run("set reporting currency", (viewer) => dal.setReportingCurrency(viewer, String(currency)));
}

/** `id` is chosen by the form when it opens, so the same submission sent twice saves one rate. */
export async function createExchangeRateAction(input: unknown) {
  return run("create exchange rate", (viewer) => {
    const fields = textFields(input, ["id", "base", "quote", "date", "rate", "source", "reference"]);
    return dal.createExchangeRate(viewer, { ...fields, id: knownId(fields.id) }, manilaToday());
  });
}

export async function correctExchangeRateAction(rateId: unknown, input: unknown) {
  return run("correct exchange rate", (viewer) => {
    const fields = textFields(input, ["id", "rate", "source", "reference", "reason"]);
    const reprice = (input as { reprice?: unknown } | null)?.reprice === true;
    return dal.correctExchangeRate(viewer, knownId(rateId), { ...fields, id: knownId(fields.id), reprice }, manilaToday());
  });
}
