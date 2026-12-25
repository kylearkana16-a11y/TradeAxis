import "server-only";
import { isValidIsoDate } from "@/lib/dates";
import type { CashRecord, ExchangeRate } from "@/lib/domain/types";
import { formatRate, isCurrency, parseRate } from "@/lib/finance/currency";
import type { Prisma } from "@/generated/prisma/client";
import type { VerifiedClaims } from "@/server/db";
import { audit, type Db, inWorkspace, isUniqueViolation, RecordError } from "./core";
import { type DayRate, saveDayRate } from "./fx-auto";

/**
 * P2G-R exchange rates and the reporting currency. Rates belong to one workspace (row level security), are entered by hand with their
 * source, and are never changed or deleted: a correction is a new revision naming the one it replaces, and the database guard refuses
 * anything else. P2I-R2: missing rates are also fetched automatically from a free provider (./fx-auto.ts), saved the same way; no
 * scheduler or paid service is involved and no rate is ever made up.
 */

const RATE = {
  id: true,
  baseCurrency: true,
  quoteCurrency: true,
  rateDate: true,
  rate: true,
  source: true,
  reference: true,
  supersedesId: true,
  correctionReason: true,
  supersededAt: true,
  createdAt: true,
} as const satisfies Prisma.ExchangeRateSelect;
type RateRow = Prisma.ExchangeRateGetPayload<{ select: typeof RATE }>;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const dateColumn = (day: string) => new Date(`${day}T00:00:00Z`);

export function toExchangeRate(row: RateRow): ExchangeRate {
  return {
    id: row.id,
    base: row.baseCurrency,
    quote: row.quoteCurrency,
    date: isoDay(row.rateDate),
    rate: row.rate.toFixed(10),
    source: row.source,
    ...(row.reference && { reference: row.reference }),
    ...(row.supersedesId && { supersedes: row.supersedesId }),
    ...(row.correctionReason && { reason: row.correctionReason }),
    ...(row.supersededAt && { supersededAt: row.supersededAt.toISOString() }),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Every rate of the workspace, superseded revisions included, newest day first. */
export async function ratesOf(db: Db, workspaceId: string): Promise<ExchangeRate[]> {
  const rows = await db.exchangeRate.findMany({ where: { workspaceId }, orderBy: [{ rateDate: "desc" }, { createdAt: "asc" }], select: RATE });
  return rows.map(toExchangeRate);
}

export async function reportingCurrencyOf(db: Db, workspaceId: string): Promise<string> {
  return (await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { baseCurrency: true } })).baseCurrency;
}

/** What the rate form sends, as typed. */
export interface RateInput {
  id: string;
  base: string;
  quote: string;
  date: string;
  rate: string;
  source: string;
  reference: string;
}

const SOURCE_MAX = 120;
const REFERENCE_MAX = 160;
const REASON_MAX = 500;

/** Validates a rate on the server. Same pair, zero, negative, malformed, non-finite and future rates are refused. */
export function parseRateInput(input: Omit<RateInput, "id">, today: string) {
  const rate = parseRate(input.rate);
  if (!isCurrency(input.base) || !isCurrency(input.quote)) throw new RecordError("invalid", "Choose two supported currencies.");
  if (input.base === input.quote) throw new RecordError("invalid", "A rate needs two different currencies; the same currency always converts at 1.");
  if (!isValidIsoDate(input.date) || input.date > today) throw new RecordError("invalid", `Enter a valid rate date, not after ${today}.`);
  if (!rate) throw new RecordError("invalid", "Enter a rate above zero, with at most 10 whole digits and 10 decimals.");
  const source = input.source.trim();
  const reference = input.reference.trim();
  if (!source || source.length > SOURCE_MAX) throw new RecordError("invalid", `Name the rate's source, in at most ${SOURCE_MAX} characters.`);
  if (reference.length > REFERENCE_MAX) throw new RecordError("invalid", `The reference has at most ${REFERENCE_MAX} characters.`);
  return { baseCurrency: input.base, quoteCurrency: input.quote, rateDate: dateColumn(input.date), rate, source, reference: reference || null };
}

/** The active rate of a pair and day, in either direction. */
export const activeRate = (db: Db, workspaceId: string, from: string, to: string, day: string) =>
  db.exchangeRate.findFirst({
    where: {
      workspaceId,
      rateDate: dateColumn(day),
      supersededAt: null,
      OR: [{ baseCurrency: from, quoteCurrency: to }, { baseCurrency: to, quoteCurrency: from }],
    },
    select: RATE,
  });

const EXISTS = "A rate for this currency pair and day is already saved (either direction). Correct that rate instead.";
/** The guard raises SQLSTATE 23505 for a second active rate of a pair and day; Prisma reports it as a unique violation (P2002). */
const isGuardDuplicate = (error: unknown) =>
  isUniqueViolation(error) || /23505|currency pair and day exists/.test(`${(error as Error | null)?.message ?? ""} ${JSON.stringify((error as { meta?: unknown } | null)?.meta ?? "")}`);

/** Inserts one rate; a second active rate of the same pair and day (either direction) is refused by the database guard. */
async function insertRate(db: Db, workspaceId: string, id: string, data: ReturnType<typeof parseRateInput>, revision?: { supersedesId: string; correctionReason: string }) {
  try {
    return await db.exchangeRate.create({ data: { id, workspaceId, ...data, ...revision }, select: RATE });
  } catch (error) {
    if (isGuardDuplicate(error)) throw new RecordError("duplicate", EXISTS);
    throw error;
  }
}

/**
 * Saves a manually entered rate. The id is chosen by the form when it opens, so the same submission sent twice saves one rate and the
 * repeat changes nothing.
 */
export function createExchangeRate(viewer: VerifiedClaims, input: RateInput, today: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const data = parseRateInput(input, today);
    const known = await db.exchangeRate.findFirst({ where: { id: input.id, workspaceId }, select: RATE });
    if (known) {
      const same = known.baseCurrency === data.baseCurrency && known.quoteCurrency === data.quoteCurrency && isoDay(known.rateDate) === input.date
        && known.rate.toFixed(10) === data.rate;
      if (!same) throw new RecordError("changed", "This rate was already saved differently. Nothing was changed.");
      return { rates: await ratesOf(db, workspaceId), repeated: true };
    }
    const row = await insertRate(db, workspaceId, input.id, data);
    await audit(db, viewer, workspaceId, "exchange_rate.created", "exchange_rate", row.id, {
      fields: ["baseCurrency", "quoteCurrency", "rateDate", "rate", "source", ...(data.reference ? ["reference"] : [])],
    });
    return { rates: await ratesOf(db, workspaceId), repeated: false };
  });
}

export interface CorrectionInput {
  id: string;
  rate: string;
  source: string;
  reference: string;
  reason: string;
  /** Also move the records locked to the old rate onto the correction. Without it they keep the rate they were saved with. */
  reprice: boolean;
}

/**
 * Corrects a rate with a new revision. The old row is kept, marked superseded, as evidence of every conversion made with it; the new row
 * names it and the reason. Records locked to the old rate move only when the owner asks (`reprice`), each with its own audit line that
 * names the previous and the new rate; otherwise their historical conversion stays exactly as it was.
 */
export function correctExchangeRate(viewer: VerifiedClaims, rateId: string, input: CorrectionInput, today: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const repeated = await db.exchangeRate.findFirst({ where: { id: input.id, workspaceId }, select: RATE });
    if (repeated) {
      if (repeated.supersedesId !== rateId) throw new RecordError("changed", "This correction was already saved differently. Nothing was changed.");
      return { rates: await ratesOf(db, workspaceId), records: [] as string[], repeated: true };
    }
    const locked = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.exchange_rates WHERE id = ${rateId}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
    if (!locked.length) throw new RecordError("missing", "This rate no longer exists. Nothing was changed.");
    const old = await db.exchangeRate.findUniqueOrThrow({ where: { id: rateId }, select: RATE });
    if (old.supersededAt) throw new RecordError("changed", "This rate was already corrected. Correct its newest revision instead.");
    const reason = input.reason.trim();
    if (!reason || reason.length > REASON_MAX) throw new RecordError("invalid", `Give the reason for the correction, in at most ${REASON_MAX} characters.`);
    const data = parseRateInput({ base: old.baseCurrency, quote: old.quoteCurrency, date: isoDay(old.rateDate), rate: input.rate, source: input.source, reference: input.reference }, today);
    if (data.rate === old.rate.toFixed(10)) throw new RecordError("invalid", "The corrected rate is the same as the saved one.");
    await db.exchangeRate.update({ where: { id: rateId }, data: { supersededAt: new Date() } });
    const row = await insertRate(db, workspaceId, input.id, data, { supersedesId: rateId, correctionReason: reason });
    const linked = await db.ledgerEntry.findMany({ where: { workspaceId, fxRateId: rateId }, select: { id: true } });
    if (input.reprice && linked.length) {
      await db.ledgerEntry.updateMany({ where: { workspaceId, fxRateId: rateId }, data: { fxRateId: row.id } });
      for (const { id } of linked) {
        await audit(db, viewer, workspaceId, "ledger_entry.repriced", "ledger_entry", id, { fields: ["fxRateId"], previousRateId: rateId, rateId: row.id });
      }
    }
    await audit(db, viewer, workspaceId, "exchange_rate.corrected", "exchange_rate", row.id, {
      supersedes: rateId,
      previousRate: formatRate(old.rate.toFixed(10)),
      rate: formatRate(data.rate),
      lockedRecords: linked.length,
      repriced: input.reprice ? linked.length : 0,
    });
    return { rates: await ratesOf(db, workspaceId), records: input.reprice ? linked.map((r) => r.id) : [], repeated: false };
  });
}

/**
 * Changes the reporting currency. Original amounts, account currencies, saved rates and locked conversions stay exactly as they are;
 * every total is converted again with the rates of the new currency, and records without one are shown as not converted.
 */
export function setReportingCurrency(viewer: VerifiedClaims, currency: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    if (!isCurrency(currency)) throw new RecordError("invalid", "Choose a supported reporting currency.");
    const before = await reportingCurrencyOf(db, workspaceId);
    if (before !== currency) {
      await db.workspace.update({ where: { id: workspaceId }, data: { baseCurrency: currency } });
      await audit(db, viewer, workspaceId, "workspace.reporting_currency_changed", "workspace", workspaceId, { fields: ["baseCurrency"], from: before, to: currency });
    }
    return { reportingCurrency: currency };
  });
}

/** The rate input of a financial record form: an explicit rate for its day, and its source. Both optional. */
export interface RecordRate {
  rate: string;
  source: string;
}

/**
 * The rate a saved financial record locks (P2G-R). Its own currency and recognition date decide; the reporting currency is the target.
 * - Same currency: none needed.
 * - Unchanged currency and date: the record keeps the rate it was saved with, even after a later rate or a correction.
 * - Otherwise the active rate of that day, in either direction. A different rate typed for that day is refused: the catalog is corrected
 *   in Settings, with its audit history, never overwritten from a form.
 * - No rate yet: a rate typed in the form is saved to the catalog first (with its source) and locked.
 * - Neither (P2I-R2): the provider's rate of that day (`withDayRate`) is saved to the catalog and locked; without one the record is saved
 *   unconverted. A missing rate never prevents saving the original record.
 */
export async function lockedRateFor(db: Db, viewer: VerifiedClaims, workspaceId: string, record: CashRecord, given: RecordRate, today: string, before?: CashRecord & { fxRateId?: string }, dayRate?: DayRate) {
  const from = record.currency ?? "USD";
  const to = await reportingCurrencyOf(db, workspaceId);
  const typed = given.rate.trim();
  if (before?.fxRateId && (before.currency ?? "USD") === from && before.date === record.date && !typed) return before.fxRateId;
  if (from === to) return null;
  const found = await activeRate(db, workspaceId, from, to, record.date);
  if (found) {
    const exact = typed ? parseRate(typed) : null;
    if (typed && !exact) throw new RecordError("invalid", "Enter a rate above zero, with at most 10 whole digits and 10 decimals.");
    const direct = found.baseCurrency === from;
    if (exact && (!direct || exact !== found.rate.toFixed(10))) {
      throw new RecordError("invalid", `A rate for ${record.date} is already saved: 1 ${found.baseCurrency} = ${formatRate(found.rate.toFixed(10))} ${found.quoteCurrency}. Leave the rate empty to use it, or correct it in Settings.`);
    }
    return found.id;
  }
  if (!typed) return saveDayRate(db, viewer, workspaceId, from, to, record.date, today, dayRate);
  if (record.date > today) throw new RecordError("invalid", `A rate cannot be dated after ${today}. Save the record without a rate.`);
  const data = parseRateInput({ base: from, quote: to, date: record.date, rate: typed, source: given.source || "Manual entry with a financial record", reference: "" }, today);
  const row = await insertRate(db, workspaceId, crypto.randomUUID(), data);
  await audit(db, viewer, workspaceId, "exchange_rate.created", "exchange_rate", row.id, { fields: ["baseCurrency", "quoteCurrency", "rateDate", "rate", "source"], fromRecord: record.id });
  return row.id;
}

export const listRates = (viewer: VerifiedClaims) => inWorkspace(viewer, async (db, workspaceId) => ({ rates: await ratesOf(db, workspaceId), reportingCurrency: await reportingCurrencyOf(db, workspaceId) }));
