import "server-only";
import { createHash } from "node:crypto";
import {
  checkMt5File,
  type DealMapping,
  type Decisions,
  type ExistingRecords,
  missingDecisions,
  MT5_FORMAT,
  type Mt5Options,
  type Mt5Review,
  type PositionItem,
  serializeReview,
} from "@/lib/mt5-import";
import type { VerifiedClaims } from "@/server/db";
import { audit, type Db, inWorkspace, RecordError } from "./core";
import { tradingOf } from "./trading";

/**
 * P2I: MT5 deal-history CSV import. The preview writes nothing. The confirmation parses the same file again on the server, checks that
 * the result still equals what the owner reviewed, and saves the batch, its rows, the trades and their deals in one transaction.
 * Duplicates are stopped by the database: unique (account_id, external_key) on trades and (account_id, deal_ticket) on deals, inserted
 * with ON CONFLICT DO NOTHING while the account row is locked, so repeated, overlapping and simultaneous imports add each record once.
 */

export interface ImportInput {
  accountId: string;
  fileName: string;
  text: string;
  mapping: DealMapping;
  options: Mt5Options;
}

/*
 * import_rows.outcome allows ready, duplicate, possible, invalid, imported and skipped (initial schema). Rows that are not trades carry
 * their reason at the start of the message ("open: ...", "balance: ..."). A position the owner matched to a historical manual trade is a
 * "possible" row whose message is its key (POSITION:<id>) and whose trade_id names the manual trade when there was exactly one.
 */
const KEPT_MANUAL = "possible";
const SKIPPED = new Set(["open", "incomplete", "balance", "canceled"]);

async function destination(db: Db, workspaceId: string, accountId: string, lock: boolean) {
  const account = await db.account.findFirst({
    where: { id: accountId, workspaceId },
    select: { id: true, label: true, login: true, server: true, currency: true, environment: true, archivedAt: true },
  });
  if (!account) throw new RecordError("missing", "This account does not exist in your workspace. Nothing was imported.");
  if (account.archivedAt) throw new RecordError("invalid", "This account is archived. Restore it before importing into it.");
  // Serializes imports into one account; the unique constraints remain the guarantee.
  if (lock) await db.$queryRaw`SELECT id FROM app.accounts WHERE id = ${accountId}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
  return account;
}

async function existingOf(db: Db, workspaceId: string, accountId: string): Promise<ExistingRecords> {
  const [trades, deals, kept] = await Promise.all([
    db.trade.findMany({
      where: { workspaceId, accountId },
      select: { id: true, externalKey: true, importBatchId: true, voidedAt: true, symbol: true, direction: true, tradingDay: true, recordedNet: true },
    }),
    db.tradeDeal.findMany({ where: { workspaceId, accountId }, select: { dealTicket: true } }),
    db.importRow.findMany({ where: { workspaceId, outcome: KEPT_MANUAL, batch: { accountId } }, select: { message: true, tradeId: true } }),
  ]);
  return {
    trades: trades.map((t) => ({
      id: t.id,
      externalKey: t.externalKey,
      manual: !t.externalKey && !t.importBatchId,
      voided: t.voidedAt !== null,
      symbol: t.symbol,
      direction: t.direction,
      day: t.tradingDay.toISOString().slice(0, 10),
      net: t.recordedNet.toFixed(2),
    })),
    dealTickets: new Set(deals.map((d) => d.dealTicket)),
    keptManual: new Map(kept.filter((k) => k.message && /^POSITION:\d+$/.test(k.message)).map((k) => [k.message!, k.tradeId ?? ""])),
  };
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Fingerprint of everything the owner reviewed: a confirmation is refused when the file, the choices or the records changed since. */
function digestOf(accountId: string, fileSha: string, input: ImportInput, review: Mt5Review) {
  const summary = {
    format: MT5_FORMAT,
    accountId,
    fileSha,
    mapping: input.mapping,
    options: input.options,
    positions: review.positions.map((p) => [p.key, p.status, p.trade, p.candidates]),
    lines: review.lines.map((l) => [l.line, l.outcome]),
  };
  return sha256(JSON.stringify(summary));
}

function check(input: ImportInput, existing: ExistingRecords) {
  const result = checkMt5File(input.text, input.mapping, input.options, existing, Date.now());
  if ("error" in result) throw new RecordError("invalid", result.error);
  return result;
}

const accountView = (a: Awaited<ReturnType<typeof destination>>) => ({
  id: a.id, label: a.label, login: a.login, server: a.server, currency: a.currency, environment: a.environment,
});

/** Parses and compares the file. Nothing is written. */
export function previewImport(viewer: VerifiedClaims, input: ImportInput) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const account = await destination(db, workspaceId, input.accountId, false);
    const { table, review } = check(input, await existingOf(db, workspaceId, account.id));
    const fileSha = sha256(input.text);
    return {
      account: accountView(account),
      fileSha256: fileSha,
      digest: digestOf(account.id, fileSha, input, review),
      table: { headers: table.headers, headerLine: table.headerLine, rows: table.rows.length, stoppedAt: table.stoppedAt },
      review: serializeReview(review),
    };
  });
}

const fileNameOf = (name: string) => name.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200) || "import.csv";

function tradeRow(workspaceId: string, accountId: string, batchId: string, zone: string, p: PositionItem) {
  const t = p.trade!;
  return {
    workspaceId, accountId, importBatchId: batchId, externalKey: t.externalKey, ticket: t.ticket, tradingDay: new Date(`${t.tradingDay}T00:00:00Z`),
    openedAt: new Date(t.openedAt), closedAt: new Date(t.closedAt), sourceTimezone: zone, symbol: t.symbol, direction: t.direction,
    entryPrice: t.entryPrice, exitPrice: t.exitPrice, stopLoss: t.stopLoss, takeProfit: t.takeProfit, lots: t.lots, commission: t.commission,
    swap: t.swap, fees: t.fees, recordedNet: t.recordedNet,
    // Never inferred: an imported trade starts Unassigned, with no initial risk and no plan.
    strategyId: null, initialRisk: null, plannedRr: null,
  };
}

/**
 * Saves the reviewed import. `digest` must equal the preview's; every ambiguous position needs the owner's decision. Returns the
 * summary, the saved batch and the account's trades as the server now holds them.
 */
export function confirmImport(viewer: VerifiedClaims, input: ImportInput, digest: string, decisions: Decisions) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const account = await destination(db, workspaceId, input.accountId, true);
    const { table, review } = check(input, await existingOf(db, workspaceId, account.id));
    const fileSha = sha256(input.text);
    if (digestOf(account.id, fileSha, input, review) !== digest) {
      throw new RecordError("changed", "The file, its settings or your records changed since the preview. Nothing was imported. Review the new preview.");
    }
    if (missingDecisions(review, decisions).length) throw new RecordError("invalid", "Choose what to do with every possible match. Nothing was imported.");

    const chosen = review.positions.filter((p) => p.status === "new" || (p.status === "ambiguous" && decisions[p.key] === "import"));
    const kept = review.positions.filter((p) => p.status === "ambiguous" && decisions[p.key] === "keep");
    const batch = await db.importBatch.create({
      data: {
        workspaceId, accountId: account.id, fileName: fileNameOf(input.fileName), fileSha256: fileSha, format: MT5_FORMAT,
        mapping: { headers: table.headers, fields: input.mapping, options: { ...input.options } }, sourceTimezone: input.options.timeZone,
        status: "confirmed", confirmedAt: new Date(),
      },
      select: { id: true },
    });

    const inserted = chosen.length
      ? await db.trade.createManyAndReturn({
          data: chosen.map((p) => tradeRow(workspaceId, account.id, batch.id, input.options.timeZone, p)),
          skipDuplicates: true,
          select: { id: true, externalKey: true },
        })
      : [];
    const idOf = new Map(inserted.map((t) => [t.externalKey!, t.id]));
    const deals = chosen.filter((p) => idOf.has(p.key)).flatMap((p) =>
      p.deals.map((d) => ({
        workspaceId, accountId: account.id, tradeId: idOf.get(p.key)!, dealTicket: d.deal, orderTicket: d.order, positionTicket: d.position,
        type: d.side, entry: d.entry, executedAt: new Date(d.executedAt), symbol: d.symbol, volume: dec(d.volume), price: dec(d.price),
        profit: dec(d.profit), commission: dec(d.commission), swap: dec(d.swap), fee: dec(d.fee ?? 0n), rawTime: d.rawTime,
      })),
    );
    if (deals.length) await db.tradeDeal.createMany({ data: deals, skipDuplicates: true });

    const keptKeys = new Map(kept.map((p) => [p.position, p]));
    const outcomes = review.lines.map((l) => {
      const position = l.position === null ? null : review.positions.find((p) => p.position === l.position);
      if (position && idOf.has(position.key) && (l.outcome === "imported" || l.outcome === "ambiguous")) {
        return { outcome: "imported", message: null, tradeId: idOf.get(position.key)! };
      }
      if (position && keptKeys.has(position.position)) {
        return { outcome: KEPT_MANUAL, message: position.key, tradeId: position.candidates.length === 1 ? position.candidates[0] : null };
      }
      // A chosen position that another import saved first is a duplicate.
      if (l.outcome === "imported" || l.outcome === "ambiguous") return { outcome: "duplicate", message: "Saved by another import first.", tradeId: null };
      if (SKIPPED.has(l.outcome)) return { outcome: "skipped", message: `${l.outcome}: ${l.message}`.slice(0, 500), tradeId: null };
      return { outcome: l.outcome, message: l.message.slice(0, 500) || null, tradeId: null };
    });
    const cellsOf = new Map(table.rows.map((r) => [r.line, r.cells]));
    await db.importRow.createMany({
      data: review.lines.map((l, i) => ({ workspaceId, batchId: batch.id, line: l.line, raw: { cells: cellsOf.get(l.line) ?? [] }, ...outcomes[i] })),
    });

    const counts = {
      rows: review.counts.rows,
      imported: inserted.length,
      duplicate: review.counts.duplicate + (chosen.length - inserted.length),
      keptManual: kept.length,
      open: review.counts.open,
      incomplete: review.counts.incomplete,
      invalidPositions: review.counts.invalidPositions,
      invalidRows: review.counts.invalidRows,
      balance: review.counts.balance,
      canceled: review.counts.canceled,
      deals: deals.length,
    };
    await db.importBatch.update({ where: { id: batch.id }, data: { counts } });
    // Counts only: no amount and no ticket in the audit history.
    await audit(db, viewer, workspaceId, "import.confirmed", "import_batch", batch.id, { format: MT5_FORMAT, accountId: account.id, counts });
    const trading = await tradingOf(db, workspaceId);
    return { batchId: batch.id, counts, trades: trading.trades };
  });
}

const dec = (value: bigint) => {
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  return `${sign}${abs / 100_000_000n}.${(abs % 100_000_000n).toString().padStart(8, "0")}`;
};

/** Import history of the workspace, newest first. */
export function listImports(viewer: VerifiedClaims) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const rows = await db.importBatch.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, accountId: true, fileName: true, format: true, counts: true, status: true, confirmedAt: true, createdAt: true, sourceTimezone: true },
    });
    return rows.map((r) => ({
      id: r.id, accountId: r.accountId, fileName: r.fileName, format: r.format, counts: r.counts as Record<string, number>, status: r.status,
      confirmedAt: r.confirmedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), sourceTimezone: r.sourceTimezone,
    }));
  });
}

