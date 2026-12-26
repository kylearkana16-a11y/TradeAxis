import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  cleanFileName,
  inspectFile,
  isAttachmentMime,
  JOURNAL_CATEGORIES,
  PURPOSE_RULES,
  READ_SECONDS,
  SOURCE_LABELS,
  type AttachmentMime,
  type FilePurpose,
  type FileSource,
  type StoredFile,
} from "@/lib/attachments";
import { CERTIFICATE_TYPES } from "@/lib/certificates";
import { isValidIsoDate } from "@/lib/dates";
import type { Certificate, JournalImage } from "@/lib/domain/types";
import type { Prisma } from "@/generated/prisma/client";
import type { VerifiedClaims } from "@/server/db";
import { BUCKET, readObject, removeObjects, signRead, signReads, StorageFault, writeObject } from "@/server/storage";
import { audit, type Db, dateColumn, inWorkspace, isoDate, isUniqueViolation, RecordError } from "./core";
import { lockUsage, quotaRefusal, storageFull } from "./usage";

/**
 * P2H private files, P2H-R strict lifecycle. Storage and the database share no transaction, so every file follows one explicit path:
 *
 *   reserve   -> a `pending` row (and its slot, or a new certificate's row, invisible until ready) in one transaction. No Storage
 *                authorization of any kind is issued: the browser never learns the object key and Storage refuses every write to it.
 *   store     -> the browser sends the bytes to this server (`/api/files/{id}`). One conditional update moves the row from `pending` to
 *                `validating` with a fresh one-time write token (hash stored) and a deadline; a concurrent or replayed request loses.
 *                The bytes are checked in memory; refused content is never written (`rejected`). Valid bytes are written once, without
 *                upsert, with the token; read back; their SHA-256 compared; then the row becomes `ready` and is linked in one
 *                transaction. Only then does the page say Saved. The validated, stored and downloadable bytes are the same bytes.
 *   remove    -> unlink and mark `deleting` in one transaction; then remove the object; then drop the row.
 *
 * Failure handling: a write, read-back or link failure ends in `failed`; an abandoned reservation or a validation interrupted by a restart
 * ends in `expired` once its time passes. Those rows, `rejected` and `deleting` are the tracked cleanup list: the purge removes their exact
 * object keys and drops a row only when its object is confirmed gone and its write deadline has passed, so a write that was still in
 * flight cannot leave an object behind. The workspace always comes from the verified session.
 */

/** An unused reservation stays reusable (and holds its slot) for this long, then expires. */
export const PENDING_MINUTES = 60;
/** Storage accepts the server's write only within this window after validation starts; the purge keeps the row until it passed. */
export const VALIDATION_SECONDS = 300;
const PURGE_BATCH = 25;
/** States whose object, if any, is removed and whose row then goes. None of them is ever shown, signed or downloaded. */
export const CLEANUP_STATES = ["rejected", "failed", "expired", "deleting"] as const;

const FILE = {
  id: true,
  workspaceId: true,
  objectKey: true,
  purpose: true,
  originalName: true,
  mime: true,
  byteSize: true,
  status: true,
  source: true,
  clientKey: true,
  targetId: true,
  createdAt: true,
} as const satisfies Prisma.FileSelect;
type FileRow = Prisma.FileGetPayload<{ select: typeof FILE }>;

export const FILE_VIEW = {
  id: true, originalName: true, mime: true, byteSize: true, createdAt: true, status: true, capturedAt: true, captureDealTicket: true, captureTimeframe: true,
} as const satisfies Prisma.FileSelect;
type FileViewRow = Prisma.FileGetPayload<{ select: typeof FILE_VIEW }>;

export const toStoredFile = (row: FileViewRow): StoredFile => ({
  id: row.id,
  name: row.originalName,
  mime: row.mime as AttachmentMime,
  size: row.byteSize,
  uploadedAt: row.createdAt.toISOString(),
});
/** Only a validated file is ever shown. */
export const readyFile = (row: FileViewRow | null | undefined) => (row?.status === "ready" ? toStoredFile(row) : undefined);

export function toJournalImage(row: { category: string; source: string; file: FileViewRow }): JournalImage {
  const file = toStoredFile(row.file);
  return {
    id: file.id,
    fileId: file.id,
    name: file.name,
    data: "",
    mime: file.mime,
    size: file.size,
    category: row.category,
    source: SOURCE_LABELS[row.source as FileSource] ?? row.source,
    time: file.uploadedAt,
    ...(row.source === "mt5_capture" && row.file.capturedAt && {
      capture: { capturedAt: row.file.capturedAt.toISOString(), deal: row.file.captureDealTicket, timeframe: row.file.captureTimeframe },
    }),
  };
}

const CERTIFICATE = {
  id: true,
  accountId: true,
  title: true,
  type: true,
  issuedOn: true,
  notes: true,
  file: { select: FILE_VIEW },
} as const satisfies Prisma.CertificateSelect;
type CertificateRow = Prisma.CertificateGetPayload<{ select: typeof CERTIFICATE }>;

export const toCertificate = (row: CertificateRow): Certificate => ({
  id: row.id,
  title: row.title,
  type: row.type,
  account: row.accountId,
  date: isoDate(row.issuedOn) ?? "",
  notes: row.notes,
  filename: row.file.originalName,
  mime: row.file.mime,
  data: "",
  fileId: row.file.id,
  size: row.file.byteSize,
});

/** Every saved certificate of the workspace (see `certificatesOf`). */
export const listCertificates = (viewer: VerifiedClaims) => inWorkspace(viewer, certificatesOf);

/** Certificates with a validated file, newest issue first. A certificate always has one (its file is replaced, never left empty). */
export async function certificatesOf(db: Db, workspaceId: string): Promise<Certificate[]> {
  const rows = await db.certificate.findMany({
    where: { workspaceId, file: { status: "ready" } },
    orderBy: [{ issuedOn: "desc" }, { createdAt: "desc" }],
    select: CERTIFICATE,
  });
  return rows.map(toCertificate);
}

const invalid = (message: string): never => {
  throw new RecordError("invalid", message);
};

export interface CertificateDetails {
  title: string;
  type: string;
  accountId: string;
  issuedOn: string;
  notes: string;
}

/** Checks the certificate fields; the account must be one of this workspace (checked again by the composite key). */
async function checkedDetails(db: Db, workspaceId: string, details: CertificateDetails | undefined): Promise<CertificateDetails> {
  if (!details) return invalid("Complete the certificate details.");
  const title = details.title.trim();
  const notes = details.notes.trim();
  if (!title || title.length > 100) invalid("Enter a title of up to 100 characters.");
  if (!CERTIFICATE_TYPES.includes(details.type)) invalid("Choose a certificate type from the list.");
  if (!isValidIsoDate(details.issuedOn)) invalid("Enter a valid issue date.");
  if (notes.length > 300) invalid("Notes can hold up to 300 characters.");
  const account = await db.account.findFirst({ where: { workspaceId, id: details.accountId }, select: { id: true } });
  if (!account) invalid("Choose one of your trading accounts.");
  return { ...details, title, notes };
}

export interface ReserveInput {
  purpose: FilePurpose;
  /** Trade, strategy, financial record or certificate id; null for a new certificate and for the profile photo. */
  targetId: string | null;
  clientKey: string;
  name: string;
  mime: string;
  size: number;
  /** Journal screenshot category. */
  category?: string;
  certificate?: CertificateDetails;
}

/** The id of the reservation, or `done` when this submission was already saved. Never an object key or a Storage address. */
export type Reservation = { fileId: string } | { fileId: string; done: true };

/** Frees what a file that will never be ready holds: its screenshot or strategy slot and a new certificate's (invisible) row. */
async function release(db: Db, workspaceId: string, ids: string[]) {
  if (!ids.length) return;
  await db.journalImage.deleteMany({ where: { workspaceId, fileId: { in: ids } } });
  await db.strategyImage.deleteMany({ where: { workspaceId, fileId: { in: ids } } });
  // A certificate links a non-ready file only when it was reserved as a new certificate; a replacement is linked when it is ready.
  await db.certificate.deleteMany({ where: { workspaceId, fileId: { in: ids }, file: { status: { not: "ready" } } } });
}

/**
 * Expires what nobody will finish: reservations older than PENDING_MINUTES and validations whose deadline passed (the server stopped
 * mid-way). Frees their slots. The purge removes any object they have once their deadline has passed.
 */
async function expireStale(db: Db, workspaceId: string) {
  const stale = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.files WHERE workspace_id = ${workspaceId}::uuid AND (
      (status = 'pending' AND created_at < now() - make_interval(mins => ${PENDING_MINUTES}))
      OR (status = 'validating' AND upload_deadline < now()))
    ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED`;
  if (!stale.length) return 0;
  const ids = stale.map((f) => f.id);
  await db.$executeRaw`
    UPDATE app.files SET failure_reason = CASE status WHEN 'pending' THEN 'abandoned' ELSE 'interrupted' END,
      status = 'expired', write_token_sha256 = NULL, client_key = NULL, updated_at = now()
    WHERE workspace_id = ${workspaceId}::uuid AND id = ANY (${ids}::uuid[]) AND status IN ('pending', 'validating')`;
  await release(db, workspaceId, ids);
  return ids.length;
}

/** The first free slot of a parent with a per-parent limit, after locking the parent so concurrent uploads queue. */
function freeSlot(taken: { position: number }[], limit: number, message: string): number {
  const used = new Set(taken.map((t) => t.position));
  for (let p = 0; p < limit; p++) if (!used.has(p)) return p;
  return invalid(message);
}

/** A saved certificate: its file is ready. A certificate reserved with its first file stays out of reach until then. */
const SAVED_CERTIFICATE = "AND EXISTS (SELECT 1 FROM app.files f WHERE f.id = file_id AND f.status = 'ready')";

async function lockRow(db: Db, table: "trades" | "strategies" | "ledger_entries" | "certificates", workspaceId: string, id: string, extra = "") {
  const rows = await db.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM app.${table} WHERE id = $1::uuid AND workspace_id = $2::uuid ${extra} FOR UPDATE`,
    id,
    workspaceId,
  );
  return rows.length > 0;
}

const MISSING_TARGET: Record<FilePurpose, string> = {
  journal: "This trade no longer exists. Nothing was uploaded.",
  strategy: "This strategy no longer exists or is archived. Nothing was uploaded.",
  receipt: "This financial record no longer exists. Nothing was uploaded.",
  certificate: "This certificate no longer exists. Nothing was uploaded.",
  profile: "Your profile is not ready. Reload the page.",
};

const certificateData = (checked: CertificateDetails) => ({
  accountId: checked.accountId,
  title: checked.title,
  type: checked.type,
  issuedOn: dateColumn(checked.issuedOn)!,
  notes: checked.notes,
});

/** Reserves one file (and its slot). The same client key answers with the same reservation, so a repeated submission adds nothing. */
export async function reserveFile(viewer: VerifiedClaims, input: ReserveInput): Promise<Reservation> {
  const rule = PURPOSE_RULES[input.purpose];
  const name = cleanFileName(input.name);
  if (!isAttachmentMime(input.mime) || !rule.types.includes(input.mime)) invalid(`Unsupported file type for a ${rule.label.toLowerCase()}.`);
  if (!Number.isSafeInteger(input.size) || input.size < 1) invalid("The file is empty.");
  if (input.size > rule.maxBytes) invalid(`The file is larger than ${rule.maxBytes / (1024 * 1024)} MB.`);
  if (input.purpose === "journal" && !JOURNAL_CATEGORIES.includes(input.category as (typeof JOURNAL_CATEGORIES)[number])) {
    invalid("Choose a screenshot type from the list.");
  }
  if ((input.purpose === "profile" || (input.purpose === "certificate" && !input.targetId)) !== (input.targetId === null)) {
    invalid(MISSING_TARGET[input.purpose]);
  }
  const newCertificate = input.purpose === "certificate" && !input.targetId;

  const reserve = () =>
    inWorkspace(viewer, async (db, workspaceId): Promise<Reservation> => {
      const known = await db.file.findFirst({ where: { workspaceId, clientKey: input.clientKey }, select: FILE });
      if (known) {
        if (known.purpose !== input.purpose || known.targetId !== input.targetId) throw new RecordError("changed", "This upload belongs to another record. Choose the file again.");
        if (known.status === "ready") return { fileId: known.id, done: true };
        if (known.status === "validating") throw new RecordError("changed", "This file is being checked. Wait a moment, then reload.");
        if (known.status === "pending" && known.createdAt.getTime() > Date.now() - PENDING_MINUTES * 60_000) {
          // The same chosen file sent again, perhaps with corrected certificate details: they replace the reserved ones.
          if (newCertificate) {
            const checked = await checkedDetails(db, workspaceId, input.certificate);
            await db.certificate.updateMany({ where: { workspaceId, fileId: known.id }, data: certificateData(checked) });
          }
          return { fileId: known.id };
        }
        throw new RecordError("changed", "This upload expired. Choose the file again.");
      }
      // P2K.4: reservations of one workspace are decided one after another; the trigger on app.files refuses what does not fit.
      await lockUsage(db, "storage", workspaceId);
      await expireStale(db, workspaceId);
      const id = randomUUID();
      const base = {
        id,
        workspaceId,
        // A random key, unrelated to the file id the browser knows; written once, never reused.
        objectKey: `${workspaceId}/${input.purpose}/${randomUUID()}`,
        purpose: input.purpose,
        originalName: name,
        mime: input.mime,
        byteSize: input.size,
        source: "upload",
        uploadedBy: viewer.sub,
        clientKey: input.clientKey,
        targetId: input.targetId,
      };
      const target = input.targetId ?? "";
      switch (input.purpose) {
        case "journal": {
          if (!(await lockRow(db, "trades", workspaceId, target, "AND voided_at IS NULL"))) throw new RecordError("missing", MISSING_TARGET.journal);
          const taken = await db.journalImage.findMany({ where: { workspaceId, tradeId: target }, select: { position: true } });
          const position = freeSlot(taken, rule.perParent!, `This trade already has ${rule.perParent} screenshots. Remove one to add another.`);
          await db.file.create({ data: base });
          await db.journalImage.create({ data: { workspaceId, tradeId: target, fileId: id, position, category: input.category!, source: "upload" } });
          break;
        }
        case "strategy": {
          if (!(await lockRow(db, "strategies", workspaceId, target, "AND archived_at IS NULL"))) throw new RecordError("missing", MISSING_TARGET.strategy);
          const taken = await db.strategyImage.findMany({ where: { workspaceId, strategyId: target }, select: { position: true } });
          const position = freeSlot(taken, rule.perParent!, `This strategy already has ${rule.perParent} reference images. Remove one to add another.`);
          await db.file.create({ data: base });
          await db.strategyImage.create({ data: { workspaceId, strategyId: target, fileId: id, position } });
          break;
        }
        case "receipt":
          if (!(await lockRow(db, "ledger_entries", workspaceId, target))) throw new RecordError("missing", MISSING_TARGET.receipt);
          await db.file.create({ data: base });
          break;
        case "certificate":
          if (input.targetId) {
            if (!(await lockRow(db, "certificates", workspaceId, target, SAVED_CERTIFICATE))) throw new RecordError("missing", MISSING_TARGET.certificate);
            await db.file.create({ data: base });
          } else {
            const checked = await checkedDetails(db, workspaceId, input.certificate);
            await db.file.create({ data: base });
            // Not listed anywhere until its file is ready (certificatesOf); removed with the file if it never is.
            await db.certificate.create({ data: { workspaceId, fileId: id, ...certificateData(checked) } });
          }
          break;
        case "profile":
          await db.file.create({ data: base });
          break;
      }
      return { fileId: id };
    });

  const again = async (error: unknown): Promise<Reservation> => {
    const refusal = quotaRefusal(error);
    if (refusal === "unfinished") throw new RecordError("limited", "Many uploads of yours are not finished yet. Wait for them, then try again. Nothing was saved.", 60);
    if (refusal !== "storage") throw error;
    // Files waiting for their removal still use storage: finish that first, then ask once more.
    await reconcileFiles(viewer).catch(() => undefined);
    return reserve().catch(async (second: unknown) => {
      throw quotaRefusal(second) === "storage" ? await storageFull(viewer, input.size) : second;
    });
  };
  try {
    return await reserve().catch(again);
  } catch (error) {
    // A concurrent duplicate of the same submission, or a concurrent upload that took the last slot.
    if (!isUniqueViolation(error)) throw error;
    return reserve().catch(again).catch((second: unknown) => {
      throw isUniqueViolation(second) ? new RecordError("invalid", "Too many uploads at once for this record. Try again.") : second;
    });
  }
}

/**
 * P2J-R1: reserves the journal file of one automatic MT5 capture, inside the caller's transaction (the owner's session). Same slot and
 * lock rules as a manual journal upload; the file then goes through `storeFile` like any other. Provenance comes only from the verified
 * capture row: account, side, symbol, timeframe, deal and position as the connector reported and the server matched them.
 */
export async function reserveCaptureFile(
  db: Db,
  workspaceId: string,
  c: { id: string; accountId: string; tradeId: string; side: "entry" | "exit"; dealTicket: string; positionId: string | null; symbol: string; timeframe: string | null; capturedAt: Date; byteSize: number },
): Promise<{ fileId: string } | "limit" | "missing"> {
  if (!(await lockRow(db, "trades", workspaceId, c.tradeId, "AND voided_at IS NULL"))) return "missing";
  const taken = await db.journalImage.findMany({ where: { workspaceId, tradeId: c.tradeId }, select: { position: true } });
  const limit = PURPOSE_RULES.journal.perParent!;
  if (taken.length >= limit) return "limit";
  const position = freeSlot(taken, limit, "");
  const id = randomUUID();
  await db.file.create({
    data: {
      id, workspaceId, objectKey: `${workspaceId}/journal/${randomUUID()}`, purpose: "journal", originalName: `${c.side}-${c.dealTicket}.png`, mime: "image/png",
      byteSize: c.byteSize, source: "mt5_capture", uploadedBy: null, clientKey: `capture:${c.id}`, targetId: c.tradeId, capturedAt: c.capturedAt,
      captureAccountId: c.accountId, captureSide: c.side, captureSymbol: c.symbol, captureTimeframe: c.timeframe, captureDealTicket: c.dealTicket,
      capturePositionId: c.positionId,
    },
  });
  await db.journalImage.create({ data: { workspaceId, tradeId: c.tradeId, fileId: id, position, category: c.side === "entry" ? "Entry" : "Exit", source: "mt5_capture" } });
  return { fileId: id };
}

/**
 * Ends a validation that did not produce a ready file. `rejected`: refused content, never written. `failed`: the write, read-back or
 * link failed. When the write's outcome is unknown (timeout, lost connection) the deadline is kept, so the purge removes a late object
 * before the row goes; otherwise the deadline ends now. Frees the slot and audits. Then purges.
 */
async function endValidation(viewer: VerifiedClaims, fileId: string, status: "rejected" | "failed", reason: string, writeUncertain = false) {
  await inWorkspace(viewer, async (db, workspaceId) => {
    const ended = await db.$executeRaw`
      UPDATE app.files SET status = ${status}, failure_reason = ${reason}, write_token_sha256 = NULL, client_key = NULL, updated_at = now(),
        upload_deadline = CASE WHEN ${writeUncertain} THEN upload_deadline ELSE LEAST(upload_deadline, now()) END
      WHERE id = ${fileId}::uuid AND workspace_id = ${workspaceId}::uuid AND status = 'validating'`;
    if (!ended) return;
    await release(db, workspaceId, [fileId]);
    await audit(db, viewer, workspaceId, status === "rejected" ? "file.rejected" : "file.failed", "file", fileId, { reason });
  });
  await purgeDeleting(viewer).catch(() => undefined);
}

export type CancelOutcome = { cancelled: true } | { cancelled: false; status: "validating" | "ready" | "gone" };

/** The browser cancelled before sending the bytes: the reservation goes. Once validation started, the server finishes it. */
export async function cancelFile(viewer: VerifiedClaims, fileId: string): Promise<CancelOutcome> {
  const outcome = await inWorkspace(viewer, async (db, workspaceId): Promise<CancelOutcome> => {
    const cancelled = await db.$executeRaw`
      UPDATE app.files SET status = 'deleting', client_key = NULL, updated_at = now()
      WHERE id = ${fileId}::uuid AND workspace_id = ${workspaceId}::uuid AND status = 'pending'`;
    if (cancelled) {
      await release(db, workspaceId, [fileId]);
      await audit(db, viewer, workspaceId, "file.cancelled", "file", fileId, {});
      return { cancelled: true };
    }
    const row = await db.file.findFirst({ where: { workspaceId, id: fileId }, select: { status: true } });
    return { cancelled: false, status: row?.status === "validating" || row?.status === "ready" ? row.status : "gone" };
  });
  if (outcome.cancelled) await purgeDeleting(viewer).catch(() => undefined);
  return outcome;
}

export type Completed =
  | { purpose: "journal"; tradeId: string; image: JournalImage }
  | { purpose: "strategy"; strategyId: string; image: StoredFile }
  | { purpose: "receipt"; recordId: string; file: StoredFile; replaced: boolean }
  | { purpose: "certificate"; certificate: Certificate; replaced: boolean }
  | { purpose: "profile"; file: StoredFile; replaced: boolean };

async function linkedView(db: Db, workspaceId: string, viewer: VerifiedClaims, file: FileRow, replaced = false): Promise<Completed> {
  const view = await db.file.findFirstOrThrow({ where: { id: file.id }, select: FILE_VIEW });
  switch (file.purpose as FilePurpose) {
    case "journal": {
      const link = await db.journalImage.findFirst({ where: { workspaceId, fileId: file.id }, select: { tradeId: true, category: true, source: true } });
      if (!link) throw new RecordError("missing", MISSING_TARGET.journal);
      return { purpose: "journal", tradeId: link.tradeId, image: toJournalImage({ ...link, file: view }) };
    }
    case "strategy": {
      const link = await db.strategyImage.findFirst({ where: { workspaceId, fileId: file.id }, select: { strategyId: true } });
      if (!link) throw new RecordError("missing", MISSING_TARGET.strategy);
      return { purpose: "strategy", strategyId: link.strategyId, image: toStoredFile(view) };
    }
    case "receipt": {
      const entry = await db.ledgerEntry.findFirst({ where: { workspaceId, receiptFileId: file.id }, select: { id: true } });
      if (!entry) throw new RecordError("missing", MISSING_TARGET.receipt);
      return { purpose: "receipt", recordId: entry.id, file: toStoredFile(view), replaced };
    }
    case "certificate": {
      const row = await db.certificate.findFirst({ where: { workspaceId, fileId: file.id }, select: CERTIFICATE });
      if (!row) throw new RecordError("missing", MISSING_TARGET.certificate);
      return { purpose: "certificate", certificate: toCertificate(row), replaced };
    }
    case "profile": {
      const profile = await db.userProfile.findFirst({ where: { id: viewer.sub, photoFileId: file.id }, select: { id: true } });
      if (!profile) throw new RecordError("missing", MISSING_TARGET.profile);
      return { purpose: "profile", file: toStoredFile(view), replaced };
    }
  }
}

/** Marks the file that a replacement retires. Its object goes in the purge after the commit. */
const retire = (db: Db, workspaceId: string, id: string | null | undefined) =>
  id ? db.file.updateMany({ where: { workspaceId, id, status: "ready" }, data: { status: "deleting" } }) : null;

/** Links a validated file to its record, in the transaction that marks it ready. A record that disappeared refuses the link. */
async function link(db: Db, workspaceId: string, viewer: VerifiedClaims, file: FileRow): Promise<boolean> {
  const target = file.targetId ?? "";
  switch (file.purpose as FilePurpose) {
    case "journal":
      if (!(await lockRow(db, "trades", workspaceId, target, "AND voided_at IS NULL"))) throw new RecordError("missing", MISSING_TARGET.journal);
      if (!(await db.journalImage.count({ where: { workspaceId, fileId: file.id } }))) throw new RecordError("missing", MISSING_TARGET.journal);
      return false;
    case "strategy":
      if (!(await db.strategyImage.count({ where: { workspaceId, fileId: file.id } }))) throw new RecordError("missing", MISSING_TARGET.strategy);
      return false;
    case "receipt": {
      if (!(await lockRow(db, "ledger_entries", workspaceId, target))) throw new RecordError("missing", MISSING_TARGET.receipt);
      const entry = await db.ledgerEntry.findFirstOrThrow({ where: { id: target }, select: { receiptFileId: true } });
      await retire(db, workspaceId, entry.receiptFileId);
      // Only the file link changes: no amount, date, status, currency, rate or deductibility.
      await db.ledgerEntry.update({ where: { id: target }, data: { receiptFileId: file.id } });
      await audit(db, viewer, workspaceId, entry.receiptFileId ? "ledger_entry.receipt_replaced" : "ledger_entry.receipt_attached", "ledger_entry", target, { fileId: file.id });
      return Boolean(entry.receiptFileId);
    }
    case "certificate": {
      if (file.targetId) {
        if (!(await lockRow(db, "certificates", workspaceId, target, SAVED_CERTIFICATE))) throw new RecordError("missing", MISSING_TARGET.certificate);
        const current = await db.certificate.findFirstOrThrow({ where: { id: target }, select: { fileId: true } });
        await retire(db, workspaceId, current.fileId);
        await db.certificate.update({ where: { id: target }, data: { fileId: file.id } });
        await audit(db, viewer, workspaceId, "certificate.file_replaced", "certificate", target, { fileId: file.id });
        return true;
      }
      // Reserved with its file; it becomes visible now. Its account must still be one of this workspace.
      const reserved = await db.certificate.findFirst({ where: { workspaceId, fileId: file.id }, select: { id: true, accountId: true } });
      if (!reserved || !(await db.account.count({ where: { workspaceId, id: reserved.accountId } }))) throw new RecordError("missing", "The certificate's account no longer exists. Nothing was saved.");
      await audit(db, viewer, workspaceId, "certificate.created", "certificate", reserved.id, { fields: ["title", "type", "account", "issuedOn", "notes"], fileId: file.id });
      return false;
    }
    case "profile": {
      const profile = await db.userProfile.findUniqueOrThrow({ where: { id: viewer.sub }, select: { photoFileId: true } });
      await retire(db, workspaceId, profile.photoFileId);
      await db.userProfile.update({ where: { id: viewer.sub }, data: { photoFileId: file.id } });
      await audit(db, viewer, workspaceId, "profile.photo_changed", "user_profile", viewer.sub, { fileId: file.id });
      return Boolean(profile.photoFileId);
    }
  }
}

/** Test seam: lets the database tests pause a validation at a named step to run something concurrently. Unset in the app. */
export const validationProbe: { at?: (step: "validating" | "written" | "verified", fileId: string) => Promise<void> } = {};

/**
 * Stores the bytes of one reserved file. Repeating it after success answers with the same result and changes nothing. Only one request
 * can move a reservation to `validating`; every other one is refused while it runs. See the lifecycle at the top of this file.
 */
export async function storeFile(viewer: VerifiedClaims, fileId: string, bytes: Uint8Array): Promise<Completed> {
  const writeToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(writeToken).digest("hex");

  // 1. Atomically claim the reservation. The conditional update takes the row lock: a concurrent request waits, then matches nothing.
  const claimed = await inWorkspace(viewer, async (db, workspaceId) => {
    const rows = await db.$queryRaw<FileRow[]>`
      UPDATE app.files SET status = 'validating', write_token_sha256 = ${tokenHash},
        upload_deadline = now() + make_interval(secs => ${VALIDATION_SECONDS}), updated_at = now()
      WHERE id = ${fileId}::uuid AND workspace_id = ${workspaceId}::uuid AND status = 'pending'
        AND created_at > now() - make_interval(mins => ${PENDING_MINUTES})
      RETURNING id, workspace_id AS "workspaceId", object_key AS "objectKey", purpose, original_name AS "originalName", mime,
        byte_size AS "byteSize", status, source, client_key AS "clientKey", target_id AS "targetId", created_at AS "createdAt"`;
    if (rows.length) return { row: rows[0], replay: false };
    const current = await db.file.findFirst({ where: { workspaceId, id: fileId }, select: FILE });
    if (current?.status === "ready") return { row: current, replay: true };
    if (!current) throw new RecordError("missing", "This upload no longer exists. Choose the file again.");
    if (current.status === "validating") throw new RecordError("changed", "This file is already being checked. Nothing was changed.");
    throw new RecordError("changed", current.status === "pending" ? "This upload expired. Choose the file again." : "This upload was cancelled or has ended. Choose the file again.");
  });
  const file = claimed.row;
  // A replay of a saved file: the stored object is never touched again.
  if (claimed.replay) return inWorkspace(viewer, (db, workspaceId) => linkedView(db, workspaceId, viewer, file));
  await validationProbe.at?.("validating", file.id);

  // 2. The bytes themselves decide. Refused content never reaches Storage. More bytes than reserved would pass the storage quota.
  const check = inspectFile(bytes, { name: file.originalName, mime: file.mime }, file.purpose as FilePurpose);
  if (!check.ok) {
    await endValidation(viewer, file.id, "rejected", "content");
    throw new RecordError("invalid", `${check.error} The file was not saved.`);
  }
  if (bytes.length > file.byteSize) {
    await endValidation(viewer, file.id, "rejected", "content");
    throw new RecordError("invalid", "The file is larger than the one that was chosen. Choose it again. Nothing was saved.");
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  // 3. Write exactly these bytes once, then read the stored object back and compare.
  try {
    await writeObject(file.objectKey, bytes, check.mime, writeToken);
  } catch (error) {
    await endValidation(viewer, file.id, "failed", "write", error instanceof StorageFault && error.uncertain);
    throw error;
  }
  await validationProbe.at?.("written", file.id);
  let stored: Uint8Array | null;
  try {
    stored = await readObject(file.objectKey, writeToken);
  } catch (error) {
    await endValidation(viewer, file.id, "failed", "verify");
    throw error;
  }
  if (!stored || stored.length !== bytes.length || createHash("sha256").update(stored).digest("hex") !== sha256) {
    await endValidation(viewer, file.id, "failed", "verify");
    throw new RecordError("changed", "The stored file did not match what was sent. Nothing was saved. Try again.");
  }
  await validationProbe.at?.("verified", file.id);

  // 4. Ready and linked in one transaction, only if this validation still owns the row.
  let result: Completed;
  try {
    result = await inWorkspace(viewer, async (db, workspaceId) => {
      const done = await db.$executeRaw`
        UPDATE app.files SET status = 'ready', sha256 = ${sha256}, byte_size = ${bytes.length}, width = ${check.width}, height = ${check.height},
          validated_at = now(), write_token_sha256 = NULL, upload_deadline = LEAST(upload_deadline, now()), updated_at = now()
        WHERE id = ${file.id}::uuid AND workspace_id = ${workspaceId}::uuid AND status = 'validating' AND write_token_sha256 = ${tokenHash}`;
      if (!done) throw new RecordError("changed", "This upload was cancelled while it was checked. Nothing was saved.");
      const replaced = await link(db, workspaceId, viewer, file);
      await audit(db, viewer, workspaceId, "file.uploaded", "file", file.id, { purpose: file.purpose, byteSize: bytes.length, mime: check.mime, sha256 });
      return linkedView(db, workspaceId, viewer, file, replaced);
    });
  } catch (error) {
    // The record is gone or the row was taken over: the stored object must not stay. A database fault leaves the row validating; it
    // expires at its deadline and is purged.
    if (error instanceof RecordError) await endValidation(viewer, file.id, "failed", "record");
    throw error;
  }
  await purgeDeleting(viewer).catch(() => undefined);
  return result;
}

export interface RemoveOutcome {
  /** The stored object is gone too. False: queued and retried later. */
  objectRemoved: boolean;
}

/** Unlinks one file from its record and removes it. The record itself never changes otherwise. A certificate is removed as a whole. */
export async function removeFile(viewer: VerifiedClaims, fileId: string): Promise<RemoveOutcome> {
  await inWorkspace(viewer, async (db, workspaceId) => {
    const locked = await db.$queryRaw<{ purpose: string; status: string }[]>`
      SELECT purpose, status FROM app.files WHERE id = ${fileId}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
    if (!locked.length || locked[0].status !== "ready") throw new RecordError("missing", "This file no longer exists. Nothing was changed.");
    const purpose = locked[0].purpose as FilePurpose;
    if (purpose === "certificate") throw new RecordError("invalid", "Remove the certificate instead; it cannot stay without its file.");
    if (purpose === "journal") await db.journalImage.deleteMany({ where: { workspaceId, fileId } });
    if (purpose === "strategy") await db.strategyImage.deleteMany({ where: { workspaceId, fileId } });
    if (purpose === "receipt") await db.ledgerEntry.updateMany({ where: { workspaceId, receiptFileId: fileId }, data: { receiptFileId: null } });
    if (purpose === "profile") await db.userProfile.updateMany({ where: { id: viewer.sub, photoFileId: fileId }, data: { photoFileId: null } });
    await db.file.update({ where: { id: fileId }, data: { status: "deleting" } });
    await audit(db, viewer, workspaceId, "file.removed", "file", fileId, { purpose });
  });
  const purge = await purgeDeleting(viewer);
  return { objectRemoved: !purge.failed.includes(fileId) };
}

/** Removes a certificate and its file, after the owner confirmed. The account and every other record stay. */
export async function removeCertificate(viewer: VerifiedClaims, id: string): Promise<RemoveOutcome & { id: string }> {
  const fileId = await inWorkspace(viewer, async (db, workspaceId) => {
    if (!(await lockRow(db, "certificates", workspaceId, id, SAVED_CERTIFICATE))) throw new RecordError("missing", "This certificate no longer exists. Nothing was changed.");
    const row = await db.certificate.findFirstOrThrow({ where: { id }, select: { fileId: true } });
    await db.certificate.delete({ where: { id } });
    await db.file.update({ where: { id: row.fileId }, data: { status: "deleting" } });
    await audit(db, viewer, workspaceId, "certificate.deleted", "certificate", id, { fileId: row.fileId });
    return row.fileId;
  });
  const purge = await purgeDeleting(viewer);
  return { id, objectRemoved: !purge.failed.includes(fileId) };
}

/** Edits the permitted certificate fields. The file, the account's status and payouts never change here. */
export function updateCertificate(viewer: VerifiedClaims, id: string, details: CertificateDetails) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    if (!(await lockRow(db, "certificates", workspaceId, id, SAVED_CERTIFICATE))) throw new RecordError("missing", "This certificate no longer exists. Nothing was changed.");
    const checked = await checkedDetails(db, workspaceId, details);
    const row = await db.certificate.update({ where: { id }, data: certificateData(checked), select: CERTIFICATE });
    await audit(db, viewer, workspaceId, "certificate.updated", "certificate", id, { fields: ["title", "type", "account", "issuedOn", "notes"] });
    return toCertificate(row);
  });
}

/**
 * Cleanup of rejected, failed, expired and deleting files: removes their exact objects, then drops each row whose object is confirmed gone
 * and whose write deadline has passed. Storage first, so a failure leaves the row listed for the next run; a row whose write may still
 * be in flight stays until its deadline and its key is removed again then. Idempotent. Returns the ids still waiting.
 */
export async function purgeDeleting(viewer: VerifiedClaims): Promise<{ cleaned: number; failed: string[]; waiting: number }> {
  const rows = await inWorkspace(viewer, (db, workspaceId) =>
    db.file.findMany({ where: { workspaceId, status: { in: [...CLEANUP_STATES] } }, orderBy: { updatedAt: "asc" }, take: PURGE_BATCH, select: { id: true, objectKey: true } }),
  );
  if (!rows.length) return { cleaned: 0, failed: [], waiting: 0 };
  try {
    await removeObjects(rows.map((r) => r.objectKey));
  } catch {
    return { cleaned: 0, failed: rows.map((r) => r.id), waiting: rows.length };
  }
  const ids = rows.map((r) => r.id);
  const cleaned = await inWorkspace(
    viewer,
    (db, workspaceId) => db.$executeRaw`
      DELETE FROM app.files WHERE workspace_id = ${workspaceId}::uuid AND id = ANY (${ids}::uuid[])
        AND status IN ('rejected', 'failed', 'expired', 'deleting') AND (upload_deadline IS NULL OR upload_deadline < now())`,
  );
  return { cleaned, failed: [], waiting: rows.length - cleaned };
}

/** Expires abandoned reservations and interrupted validations, then cleans up. Reports what is still waiting, never more than is true. */
export async function reconcileFiles(viewer: VerifiedClaims) {
  const expired = await inWorkspace(viewer, (db, workspaceId) => expireStale(db, workspaceId));
  const purge = await purgeDeleting(viewer);
  const waiting = await inWorkspace(viewer, (db, workspaceId) =>
    db.file.groupBy({ by: ["status"], where: { workspaceId, status: { not: "ready" } }, _count: { _all: true } }),
  );
  const count = (...statuses: string[]) => waiting.filter((w) => statuses.includes(w.status)).reduce((n, w) => n + w._count._all, 0);
  return { expired, cleaned: purge.cleaned, pending: count("pending"), validating: count("validating"), cleanup: count(...CLEANUP_STATES) };
}

export interface FileAddress {
  id: string;
  url: string;
  expiresAt: string;
}

/**
 * Drops automatic screenshots whose capture is not `published`. Their file is already `ready` while publication re-checks authorization
 * (or removes the file after a revocation), and it must not be readable in between. Call it AFTER reading the rows, in the same
 * transaction: `published` is final, so a capture seen as published here was authorized; anything else stays hidden.
 */
export async function onlyPublished<T>(db: Db, workspaceId: string, rows: T[], captureFileId: (row: T) => string | null): Promise<T[]> {
  const ids = rows.flatMap((r) => captureFileId(r) ?? []);
  if (!ids.length) return rows;
  const published = await db.tradeCapture.findMany({ where: { workspaceId, status: "published", fileId: { in: ids } }, select: { fileId: true } });
  const allowed = new Set(published.map((c) => c.fileId));
  return rows.filter((r) => {
    const id = captureFileId(r);
    return id === null || allowed.has(id);
  });
}

/** Short-lived read addresses for validated files of this workspace. Ids of other workspaces, or not ready, are simply absent. */
export async function fileAddresses(viewer: VerifiedClaims, ids: string[], download: boolean): Promise<FileAddress[]> {
  const rows = await inWorkspace(viewer, async (db, workspaceId) => {
    const ready = await db.file.findMany({ where: { workspaceId, id: { in: ids }, status: "ready" }, select: { id: true, objectKey: true, originalName: true, source: true } });
    return onlyPublished(db, workspaceId, ready, (r) => (r.source === "mt5_capture" ? r.id : null));
  });
  const expiresAt = new Date(Date.now() + READ_SECONDS * 1000 - 15_000).toISOString();
  if (download) {
    return Promise.all(rows.map(async (r) => ({ id: r.id, url: await signRead(r.objectKey, r.originalName), expiresAt })));
  }
  const urls = await signReads(rows.map((r) => r.objectKey));
  return rows.flatMap((r) => (urls.has(r.objectKey) ? [{ id: r.id, url: urls.get(r.objectKey)!, expiresAt }] : []));
}

/**
 * Called inside a parent's permanent deletion, before its rows go: marks the files that go with it. Archive never calls this.
 * `accountId`: journal images of its trades, its certificates and the receipts of its own financial records (a general expense that only
 * links the account keeps its receipt). `ledgerEntryId`: that record's receipt. A file still validating loses its write token here, so
 * its validation cannot finish; the purge waits for its deadline.
 */
export async function stageParentFiles(db: Db, workspaceId: string, parent: { accountId: string } | { ledgerEntryId: string }) {
  const ids: string[] = [];
  if ("accountId" in parent) {
    const { accountId } = parent;
    const [images, certificates, receipts] = await Promise.all([
      db.journalImage.findMany({ where: { workspaceId, trade: { accountId } }, select: { fileId: true } }),
      db.certificate.findMany({ where: { workspaceId, accountId }, select: { fileId: true } }),
      db.ledgerEntry.findMany({ where: { workspaceId, accountId, receiptFileId: { not: null }, group: { notIn: ["overhead", "overheadRefund", "payable"] } }, select: { receiptFileId: true } }),
    ]);
    ids.push(...images.map((i) => i.fileId), ...certificates.map((c) => c.fileId), ...receipts.map((r) => r.receiptFileId!));
  } else {
    const entry = await db.ledgerEntry.findFirst({ where: { workspaceId, id: parent.ledgerEntryId }, select: { receiptFileId: true } });
    if (entry?.receiptFileId) ids.push(entry.receiptFileId);
  }
  if (ids.length) await db.file.updateMany({ where: { workspaceId, id: { in: ids } }, data: { status: "deleting", writeTokenSha256: null, clientKey: null } });
  return ids.length;
}

export { BUCKET };
