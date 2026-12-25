import "server-only";
import { toAccount } from "@/lib/accounts/account-input";
import type { Account, JournalEntry, Strategy, StrategyAssignments, Trade } from "@/lib/domain/types";
import { parseTradeRisk } from "@/lib/finance/r-multiple";
import { strategyNameError, TARGET_METHODS } from "@/lib/strategies";
import { centsText, parseManualTrade, removalPhrase, signedCents, tradeSource, type ManualTradeColumns, type ManualTradeInput } from "@/lib/trades/manual-trade";
import type { Prisma } from "@/generated/prisma/client";
import type { VerifiedClaims } from "@/server/db";
import { accountRecords, audit, type Db, inWorkspace, isUniqueViolation, RecordError } from "./core";
import { captureNotesOf } from "./captures";
import { FILE_VIEW, onlyPublished, toJournalImage, toStoredFile } from "./files";

/**
 * Trades, journal entries, strategies and account plans of one workspace (P2F, P2F-R). The workspace always comes from the verified session
 * (`inWorkspace`); an id from the browser only selects inside it, and row level security repeats the check.
 */

const TRADE = {
  id: true,
  accountId: true,
  externalKey: true,
  ticket: true,
  tradingDay: true,
  openedAt: true,
  closedAt: true,
  sourceTimezone: true,
  symbol: true,
  direction: true,
  entryPrice: true,
  exitPrice: true,
  stopLoss: true,
  takeProfit: true,
  lots: true,
  pips: true,
  commission: true,
  swap: true,
  fees: true,
  recordedNet: true,
  correctedNet: true,
  initialRisk: true,
  plannedRr: true,
  plannedRisk: true,
  plannedReward: true,
  originalRisk: true,
  originalReward: true,
  strategyId: true,
  importBatchId: true,
} as const satisfies Prisma.TradeSelect;
type TradeRow = Prisma.TradeGetPayload<{ select: typeof TRADE }>;

const STRATEGY = {
  id: true,
  name: true,
  description: true,
  instruments: true,
  timeframe: true,
  rr: true,
  target: true,
  maxTrades: true,
  risk: true,
  breakEven: true,
  entry: true,
  exit: true,
  session: true,
  archivedAt: true,
} as const satisfies Prisma.StrategySelect;
type StrategyRow = Prisma.StrategyGetPayload<{ select: typeof STRATEGY }>;

const MISSING_TRADE = "This trade no longer exists. It may have been removed in another tab. Nothing was changed.";
const MISSING_STRATEGY = "This strategy no longer exists. Nothing was changed.";
const MAX_TEXT = 20_000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const dayColumn = (day: string) => new Date(`${day}T00:00:00Z`);
const manilaDay = (instant: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(instant);

/** Stored cents for the engine. Exact below about 90 trillion; anything larger is an error, never a rounding. */
function money(value: Prisma.Decimal): number {
  const text = value.toFixed(2);
  if (!Number.isSafeInteger(Number(text.replace(".", "").replace("-", "")))) throw new Error("trade amount outside the safe range");
  return Number(text);
}
const optionalMoney = (value: Prisma.Decimal | null) => (value === null ? undefined : money(value));
const optionalNumber = (value: Prisma.Decimal | null) => (value === null ? undefined : Number(value.toString()));

/** One saved trade as the pages know it. A missing value stays missing; `fees` sums only the costs that were recorded. */
export function toTrade(row: TradeRow): Trade {
  const recorded = money(row.recordedNet);
  const corrected = row.correctedNet === null ? null : money(row.correctedNet);
  const parts = [row.commission, row.swap, row.fees].filter((v) => v !== null);
  return {
    id: row.id,
    date: isoDay(row.tradingDay),
    account: row.accountId,
    symbol: row.symbol,
    strategyId: row.strategyId,
    direction: row.direction as Trade["direction"],
    net: corrected ?? recorded,
    ...(corrected !== null && { recordedNet: recorded }),
    fees: parts.length ? Number(centsText(parts.reduce((sum, v) => sum + signedCents(v.toFixed(2))!, 0))) : null,
    ...(row.ticket && { ticket: row.ticket }),
    ...(row.openedAt && { openedAt: row.openedAt.toISOString() }),
    ...(row.closedAt && { closedAt: row.closedAt.toISOString() }),
    ...(row.sourceTimezone && { sourceTimezone: row.sourceTimezone }),
    entryPrice: optionalNumber(row.entryPrice),
    exitPrice: optionalNumber(row.exitPrice),
    stopLoss: optionalNumber(row.stopLoss),
    takeProfit: optionalNumber(row.takeProfit),
    lots: optionalNumber(row.lots),
    pips: optionalNumber(row.pips),
    commission: optionalMoney(row.commission),
    swap: optionalMoney(row.swap),
    otherFees: optionalMoney(row.fees),
    ...riskOf(row),
    source: tradeSource(row),
  };
}

/**
 * P2J: MT5's own money to the original stop (and target) at entry comes first; the owner's annotation applies only where MT5 recorded
 * none, and is kept beside it. Planned RR from MT5 = reward ÷ risk to the original target and stop; never from the actual result.
 */
function riskOf(row: TradeRow): Pick<Trade, "initialRisk" | "plannedRr" | "plannedRisk" | "plannedReward" | "riskSource" | "annotation"> {
  const own = {
    initialRisk: row.initialRisk === null ? null : money(row.initialRisk),
    plannedRr: row.plannedRr === null ? null : Number(row.plannedRr.toString()),
    plannedRisk: row.plannedRisk === null ? null : money(row.plannedRisk),
    plannedReward: row.plannedReward === null ? null : money(row.plannedReward),
  };
  if (row.originalRisk === null) return own;
  const risk = money(row.originalRisk);
  const reward = row.originalReward === null ? null : money(row.originalReward);
  return reward === null
    ? { ...own, initialRisk: risk, riskSource: "mt5", annotation: own }
    : { initialRisk: risk, plannedRisk: risk, plannedReward: reward, plannedRr: Math.round((reward / risk) * 100) / 100, riskSource: "mt5", annotation: own };
}

export const toStrategy = (row: StrategyRow): Strategy => {
  const { archivedAt, ...fields } = row;
  return { ...fields, images: [], ...(archivedAt && { archivedAt: manilaDay(archivedAt) }) };
};

export interface TradingData {
  trades: Trade[];
  strategies: Strategy[];
  assignments: StrategyAssignments;
  journal: Record<string, JournalEntry>;
}

async function assignmentsOf(db: Db, workspaceId: string): Promise<StrategyAssignments> {
  const rows = await db.strategyAccount.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, select: { accountId: true, strategyId: true } });
  const out: StrategyAssignments = {};
  for (const row of rows) (out[row.accountId] ??= []).push(row.strategyId);
  return out;
}

export async function tradingOf(db: Db, workspaceId: string): Promise<TradingData> {
  const [trades, strategies, journal, images, strategyImages] = await Promise.all([
    db.trade.findMany({ where: { workspaceId, voidedAt: null }, orderBy: [{ tradingDay: "asc" }, { closedAt: "asc" }, { createdAt: "asc" }], select: TRADE }),
    db.strategy.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, select: STRATEGY }),
    db.journalEntry.findMany({ where: { workspaceId, trade: { voidedAt: null } }, select: { tradeId: true, notes: true, lesson: true, improvements: true } }),
    // P2H: only validated files; a reservation in progress is never shown.
    db.journalImage.findMany({
      where: { workspaceId, trade: { voidedAt: null }, file: { status: "ready" } },
      orderBy: [{ tradeId: "asc" }, { position: "asc" }],
      select: { tradeId: true, category: true, source: true, file: { select: FILE_VIEW } },
    }),
    db.strategyImage.findMany({ where: { workspaceId, file: { status: "ready" } }, orderBy: [{ strategyId: "asc" }, { position: "asc" }], select: { strategyId: true, file: { select: FILE_VIEW } } }),
  ]);
  const entries: Record<string, JournalEntry> = Object.fromEntries(
    journal.map((j) => [j.tradeId, { notes: j.notes, lesson: j.lesson, improvements: j.improvements, images: [] }]),
  );
  const visible = await onlyPublished(db, workspaceId, images, captureFile);
  for (const image of visible) (entries[image.tradeId] ??= { notes: "", lesson: "", improvements: "", images: [] }).images.push(toJournalImage(image));
  // P2J-R1: automatic screenshots that could not be captured or saved, said as such on their trade.
  for (const [tradeId, notes] of Object.entries(await captureNotesOf(db, workspaceId))) {
    (entries[tradeId] ??= { notes: "", lesson: "", improvements: "", images: [] }).captureNotes = notes;
  }
  return {
    trades: trades.map(toTrade),
    strategies: strategies.map((row) => ({
      ...toStrategy(row),
      images: strategyImages.filter((i) => i.strategyId === row.id).map(({ file }) => strategyImage(toStoredFile(file))),
    })),
    assignments: await assignmentsOf(db, workspaceId),
    journal: entries,
  };
}

const strategyImage = (file: ReturnType<typeof toStoredFile>) => ({ name: file.name, data: "", fileId: file.id, mime: file.mime, size: file.size });

/** The file of an automatic screenshot, which is shown only once its capture is published. */
const captureFile = (image: { source: string; file: { id: string } }) => (image.source === "mt5_capture" ? image.file.id : null);

async function tradeImagesOf(db: Db, workspaceId: string, tradeId: string) {
  const rows = await db.journalImage.findMany({
    where: { workspaceId, tradeId, file: { status: "ready" } },
    orderBy: { position: "asc" },
    select: { category: true, source: true, file: { select: FILE_VIEW } },
  });
  return (await onlyPublished(db, workspaceId, rows, captureFile)).map(toJournalImage);
}

async function withImages(db: Db, workspaceId: string, strategy: Strategy): Promise<Strategy> {
  const rows = await db.strategyImage.findMany({ where: { workspaceId, strategyId: strategy.id, file: { status: "ready" } }, orderBy: { position: "asc" }, select: { file: { select: FILE_VIEW } } });
  return { ...strategy, images: rows.map(({ file }) => strategyImage(toStoredFile(file))) };
}

/** Every trade that was not removed, every strategy (archived included, so tagged history keeps its name), plans and journal notes. */
export const listTrading = (viewer: VerifiedClaims) => inWorkspace(viewer, tradingOf);

const accountsOf = async (db: Db, workspaceId: string): Promise<Account[]> => (await accountRecords(db, workspaceId)).map(toAccount);

/** Locks one trade of the workspace for the rest of the transaction, so a concurrent correction or removal waits. */
async function lockedTrade(db: Db, workspaceId: string, id: string): Promise<TradeRow> {
  const locked = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.trades WHERE id = ${id}::uuid AND workspace_id = ${workspaceId}::uuid AND voided_at IS NULL FOR UPDATE`;
  if (!locked.length) throw new RecordError("missing", MISSING_TRADE);
  return db.trade.findUniqueOrThrow({ where: { id }, select: TRADE });
}

/**
 * The columns a correction of a historical manual trade may write. TradeAxis creates no trade by hand (P2F-R): trades come from
 * authorized broker synchronization or supported broker CSV imports. Ownership, ids, source keys and creation time are never written.
 */
const manualColumns = (c: ManualTradeColumns) => ({
  accountId: c.accountId,
  symbol: c.symbol,
  direction: c.direction,
  lots: c.lots,
  entryPrice: c.entryPrice,
  exitPrice: c.exitPrice,
  stopLoss: c.stopLoss,
  takeProfit: c.takeProfit,
  openedAt: c.openedAt,
  closedAt: c.closedAt,
  tradingDay: dayColumn(c.tradingDay),
  sourceTimezone: "Asia/Manila",
  commission: c.commission,
  swap: c.swap,
  fees: c.fees,
  recordedNet: c.recordedNet,
  initialRisk: c.initialRisk,
  plannedRr: c.plannedRr,
});

function validTrade(input: ManualTradeInput, accounts: readonly Account[], keptAccount = ""): ManualTradeColumns {
  const parsed = parseManualTrade(input, accounts, new Date(), keptAccount);
  if ("error" in parsed) throw new RecordError("invalid", parsed.error);
  return parsed.columns;
}

/** A strategy of the workspace that a trade may newly be tagged with: not archived. Null is Unassigned. */
async function taggable(db: Db, workspaceId: string, strategyId: string | null, current: string | null = null) {
  if (strategyId === null) return null;
  const strategy = await db.strategy.findFirst({ where: { id: strategyId, workspaceId }, select: { id: true, archivedAt: true } });
  if (!strategy) throw new RecordError("invalid", "Choose one of your strategies, or Unassigned.");
  if (strategy.archivedAt && strategy.id !== current) throw new RecordError("invalid", "An archived strategy cannot be given to more trades. Restore it first.");
  return strategy.id;
}

/** Names of the columns whose stored value differs; values never enter the audit history. */
function changedColumns(row: TradeRow, next: Record<string, unknown>) {
  const same = (a: unknown, b: unknown) => {
    if (a === null || b === null) return a === b;
    if (a instanceof Date) return a.getTime() === (b as Date).getTime();
    if (typeof a === "object" && "equals" in (a as object)) return (a as Prisma.Decimal).equals(b as string);
    return a === b;
  };
  return Object.keys(next).filter((key) => !same(row[key as keyof TradeRow] ?? null, next[key] ?? null));
}

/**
 * Corrects a manual trade in place: the id, the creation time, the journal and the strategy stay. A trade from an import or a
 * synchronization keeps its broker values; only its risk and net correction can change (`saveTradeRisk`).
 */
export function correctManualTrade(viewer: VerifiedClaims, id: string, input: ManualTradeInput) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const before = await lockedTrade(db, workspaceId, id);
    if (tradeSource(before) !== "Manual") throw new RecordError("invalid", "An imported trade keeps its source values. Correct its net result in Risk & realized R.");
    // The full entry replaces the earlier one, so an earlier net correction is folded into it.
    const columns = { ...manualColumns(validTrade(input, await accountsOf(db, workspaceId), before.accountId)), correctedNet: null };
    const fields = changedColumns(before, columns);
    if (!fields.length) return { trade: toTrade(before), changed: false };
    const row = await db.trade.update({ where: { id }, data: columns, select: TRADE });
    await audit(db, viewer, workspaceId, "trade.corrected", "trade", id, { fields });
    return { trade: toTrade(row), changed: true };
  });
}

/**
 * The audited correction of an imported or synchronized trade's net result. The recorded broker value stays; `correctedNet` is set or,
 * when the typed amount equals it, cleared. A manual trade is corrected as a whole (`correctManualTrade`).
 */
export function correctTradeNet(viewer: VerifiedClaims, id: string, netText: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const before = await lockedTrade(db, workspaceId, id);
    if (tradeSource(before) === "Manual") throw new RecordError("invalid", "Correct a manual trade with Correct trade.");
    const cents = signedCents(netText.replace("\u2212", "-"));
    if (cents === undefined) throw new RecordError("invalid", "Net realized P&L must be a USD amount with two decimals maximum, e.g. -83.33.");
    const net = centsText(cents);
    const columns = { correctedNet: before.recordedNet.equals(net) ? null : net };
    const fields = changedColumns(before, columns);
    if (!fields.length) return { trade: toTrade(before), changed: false };
    const row = await db.trade.update({ where: { id }, data: columns, select: TRADE });
    await audit(db, viewer, workspaceId, "trade.net_corrected", "trade", id, { fields });
    return { trade: toTrade(row), changed: true };
  });
}

/**
 * Removes a trade from every view and calculation by setting `voided_at`. The row, its journal and its key stay, so history can be
 * audited and a future import of the same broker trade does not bring it back. Nothing financial changes: trades never wrote cash.
 */
export function removeTrade(viewer: VerifiedClaims, id: string, phrase: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const before = await lockedTrade(db, workspaceId, id);
    if (phrase !== removalPhrase(before.symbol)) throw new RecordError("invalid", `Type ${removalPhrase(before.symbol)} to confirm the removal.`);
    await db.trade.update({ where: { id }, data: { voidedAt: new Date() } });
    await audit(db, viewer, workspaceId, "trade.voided", "trade", id, {});
    return { id };
  });
}

/** The annotations one Save Journal writes. Every value is text from the form; the risk fields are optional. */
export interface JournalInput {
  strategyId: string | null;
  notes: string;
  lesson: string;
  improvements: string;
  initialRisk: string;
  plannedRr: string;
  plannedRisk: string;
  plannedReward: string;
}

/**
 * One Save Journal (P2F-R): strategy, notes, lessons, improvements and risk annotations in one transaction, so either everything is
 * saved or nothing is. Only annotation columns can change. Execution values (prices, times, volume, costs, recorded and corrected net,
 * source keys, account) are never written here.
 */
export function saveJournalEntry(viewer: VerifiedClaims, tradeId: string, input: JournalInput) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const before = await lockedTrade(db, workspaceId, tradeId);
    const [notes, lesson, improvements] = [input.notes, input.lesson, input.improvements].map((t) => t.replace(/\r\n/g, "\n"));
    if ([notes, lesson, improvements].some((t) => t.length > MAX_TEXT)) {
      throw new RecordError("invalid", `Notes, lessons and improvements are limited to ${MAX_TEXT.toLocaleString("en-US")} characters each.`);
    }
    // No net here: the journal never corrects a result.
    const parsed = parseTradeRisk({ initialRisk: input.initialRisk, plannedRr: input.plannedRr, plannedRisk: input.plannedRisk, plannedReward: input.plannedReward });
    if ("error" in parsed) throw new RecordError("invalid", parsed.error);
    const { risk } = parsed;
    const cents = (value: number | null | undefined) => (value ? value.toFixed(2) : null);
    const riskColumns = {
      initialRisk: cents(risk.initialRisk),
      plannedRr: risk.plannedRr ? risk.plannedRr.toFixed(2) : null,
      plannedRisk: cents(risk.plannedRisk),
      plannedReward: cents(risk.plannedReward),
    };
    const strategyId = await taggable(db, workspaceId, input.strategyId, before.strategyId);
    const riskFields = changedColumns(before, riskColumns);
    const strategyChanged = strategyId !== before.strategyId;
    let row = before;
    if (riskFields.length || strategyChanged) {
      row = await db.trade.update({ where: { id: tradeId }, data: { ...riskColumns, strategyId }, select: TRADE });
      if (riskFields.length) await audit(db, viewer, workspaceId, "trade.risk_updated", "trade", tradeId, { fields: riskFields });
      if (strategyChanged) await audit(db, viewer, workspaceId, "trade.strategy_changed", "trade", tradeId, { fields: ["strategyId"] });
    }

    const current = await db.journalEntry.findFirst({ where: { workspaceId, tradeId }, select: { id: true, notes: true, lesson: true, improvements: true } });
    const text = { notes, lesson, improvements };
    const textFields = (Object.keys(text) as (keyof typeof text)[]).filter((key) => text[key] !== (current?.[key] ?? ""));
    if (textFields.length) {
      const entry = await db.journalEntry.upsert({
        where: { workspaceId_tradeId: { workspaceId, tradeId } },
        create: { workspaceId, tradeId, ...text },
        update: text,
        select: { id: true },
      });
      await audit(db, viewer, workspaceId, current ? "journal_entry.updated" : "journal_entry.created", "journal_entry", entry.id, { tradeId, fields: textFields });
    }
    return {
      trade: toTrade(row),
      tradeId,
      // The saved screenshots come back unchanged: Save Journal never adds, removes or reorders an image.
      entry: { ...text, images: await tradeImagesOf(db, workspaceId, tradeId) } satisfies JournalEntry,
      changed: Boolean(riskFields.length || strategyChanged || textFields.length),
    };
  });
}

export type StrategyFields = Omit<Strategy, "id" | "images" | "archivedAt">;
export const STRATEGY_KEYS = [
  "name", "description", "instruments", "timeframe", "rr", "target", "maxTrades", "risk", "breakEven", "entry", "exit", "session",
] as const satisfies readonly (keyof StrategyFields)[];

/**
 * Creates or edits a strategy and sets exactly the accounts planned for it. Trade attribution never changes here. `id` is chosen by the
 * form, so a repeated submission saves one strategy. Plans of archived accounts the form did not offer are kept.
 */
export function saveStrategy(viewer: VerifiedClaims, id: string, input: StrategyFields, accountIds: readonly string[]) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const fields = Object.fromEntries(STRATEGY_KEYS.map((k) => [k, input[k].trim()])) as StrategyFields;
    if (Object.values(fields).some((v) => v.length > MAX_TEXT)) throw new RecordError("invalid", "A strategy field is too long.");
    if (!(TARGET_METHODS as readonly string[]).includes(fields.target)) fields.target = "Custom";
    const others = (await db.strategy.findMany({ where: { workspaceId }, select: STRATEGY })).map(toStrategy);
    const problem = strategyNameError(fields.name, others, id);
    if (problem) throw new RecordError(problem.startsWith("Choose a unique") ? "duplicate" : "invalid", problem);
    const columns = { ...fields, nameKey: fields.name.toLowerCase() };

    const locked = await db.$queryRaw<{ id: string }[]>`SELECT id FROM app.strategies WHERE id = ${id}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
    let created = false;
    try {
      if (locked.length) await db.strategy.update({ where: { id }, data: columns });
      else {
        const { count } = await db.strategy.createMany({ data: [{ id, workspaceId, ...columns }], skipDuplicates: true });
        if (!count) throw new RecordError("duplicate", "This strategy could not be saved. Reload the page and enter it again.");
        created = true;
      }
    } catch (error) {
      if (isUniqueViolation(error)) throw new RecordError("duplicate", "Choose a unique strategy name.");
      throw error;
    }

    const accounts = await accountsOf(db, workspaceId);
    const current = (await db.strategyAccount.findMany({ where: { workspaceId, strategyId: id }, select: { accountId: true } })).map((r) => r.accountId);
    const offered = accounts.filter((a) => !a.archivedAt || current.includes(a.id)).map((a) => a.id);
    const wanted = [...new Set(accountIds)];
    if (wanted.some((a) => !offered.includes(a))) throw new RecordError("invalid", "Choose only your active trading accounts.");
    const plans = await replacePlans(db, workspaceId, { strategyId: id }, current, wanted, (accountId) => ({ strategyId: id, accountId }));

    await audit(db, viewer, workspaceId, created ? "strategy.created" : "strategy.updated", "strategy", id, { fields: Object.keys(columns), ...plans });
    const row = await db.strategy.findUniqueOrThrow({ where: { id }, select: STRATEGY });
    return { strategy: await withImages(db, workspaceId, toStrategy(row)), assignments: await assignmentsOf(db, workspaceId) };
  });
}

/** Sets a plan set exactly: removes what was unchecked, adds what was checked. Trades are never touched. */
async function replacePlans(
  db: Db,
  workspaceId: string,
  where: { strategyId: string } | { accountId: string },
  current: readonly string[],
  wanted: readonly string[],
  key: (other: string) => { strategyId: string; accountId: string },
) {
  const removed = current.filter((c) => !wanted.includes(c));
  const added = wanted.filter((w) => !current.includes(w));
  const other = "strategyId" in where ? "accountId" : "strategyId";
  if (removed.length) await db.strategyAccount.deleteMany({ where: { workspaceId, ...where, [other]: { in: removed } } });
  if (added.length) await db.strategyAccount.createMany({ data: added.map((a) => ({ workspaceId, ...key(a) })), skipDuplicates: true });
  return { plansAdded: added.length, plansRemoved: removed.length };
}

/** The strategies planned for one account. Archived strategies, not offered by the form, keep their plans. */
export function assignAccountStrategies(viewer: VerifiedClaims, accountId: string, strategyIds: readonly string[]) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const account = await db.account.findFirst({ where: { id: accountId, workspaceId }, select: { id: true } });
    if (!account) throw new RecordError("missing", "This account no longer exists. Nothing was changed.");
    const strategies = await db.strategy.findMany({ where: { workspaceId }, select: { id: true, archivedAt: true } });
    const current = (await db.strategyAccount.findMany({ where: { workspaceId, accountId }, select: { strategyId: true } })).map((r) => r.strategyId);
    const offered = strategies.filter((s) => !s.archivedAt || current.includes(s.id)).map((s) => s.id);
    const wanted = [...new Set(strategyIds)];
    if (wanted.some((s) => !offered.includes(s))) throw new RecordError("invalid", "Choose only your active strategies.");
    const plans = await replacePlans(db, workspaceId, { accountId }, current, wanted, (strategyId) => ({ strategyId, accountId }));
    if (plans.plansAdded || plans.plansRemoved) await audit(db, viewer, workspaceId, "account.strategies_planned", "account", accountId, plans);
    return { assignments: await assignmentsOf(db, workspaceId) };
  });
}

/** Archiving sets a date and restoring clears it. Tagged trades, figures, plans and the reserved name stay. */
export function setStrategyArchived(viewer: VerifiedClaims, id: string, archived: boolean) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const locked = await db.$queryRaw<{ id: string }[]>`SELECT id FROM app.strategies WHERE id = ${id}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
    if (!locked.length) throw new RecordError("missing", MISSING_STRATEGY);
    const before = await db.strategy.findUniqueOrThrow({ where: { id }, select: STRATEGY });
    if (Boolean(before.archivedAt) !== archived) {
      await db.strategy.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(db, viewer, workspaceId, archived ? "strategy.archived" : "strategy.restored", "strategy", id, {});
    }
    // Archiving keeps every reference image; restoring shows them again.
    return { strategy: await withImages(db, workspaceId, toStrategy(await db.strategy.findUniqueOrThrow({ where: { id }, select: STRATEGY }))) };
  });
}
