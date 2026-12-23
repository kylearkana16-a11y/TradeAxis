import "server-only";
import { createHash, randomUUID } from "node:crypto";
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
import { BUCKET, readObject, removeObjects, signRead, signReads, signUpload } from "@/server/storage";
import { audit, type Db, dateColumn, inWorkspace, isoDate, isUniqueViolation, RecordError } from "./core";

/**
 * P2H private files. Storage and the database share no transaction, so every file follows one explicit lifecycle:
 *
 *   reserve   -> a `pending` row (and, for screenshots and strategy images, its slot) in one transaction; then a one-time upload address.
 *   upload    -> the browser sends the bytes straight to Storage (no deployment request-size limit), only to that key.
 *   complete  -> the server reads the object back, checks its real content, stores size, dimensions and SHA-256, and marks it `ready`
 *                and links it in one transaction. Only then does the page say Saved.
 *   remove    -> unlink and mark `deleting` in one transaction; then remove the object; then drop the row. A failed removal leaves the
 *                row `deleting`, so it is retried and never reported as done.
 *
 * Failure handling: a reservation that never completes expires after PENDING_HOURS (the upload token lives 2 hours) and is purged with
 * its object, if any; a file whose content is refused, or whose record disappeared before completion, is removed at once. Rows in
 * `pending` or `deleting` are the tracked reconciliation list. The workspace always comes from the verified session.
 */

export const PENDING_HOURS = 3;
const PURGE_BATCH = 25;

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

export const FILE_VIEW = { id: true, originalName: true, mime: true, byteSize: true, createdAt: true, status: true } as const satisfies Prisma.FileSelect;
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

export type Reservation = { fileId: string; uploadUrl: string } | { fileId: string; done: true };

/** Marks stale reservations of the workspace for removal and frees their slots. The purge removes their objects. */
async function expireStale(db: Db, workspaceId: string) {
  const stale = await db.file.findMany({
    where: { workspaceId, status: "pending", createdAt: { lt: new Date(Date.now() - PENDING_HOURS * 3600_000) } },
    select: { id: true },
    take: 50,
  });
  if (!stale.length) return;
  const ids = stale.map((f) => f.id);
  await db.journalImage.deleteMany({ where: { workspaceId, fileId: { in: ids } } });
  await db.strategyImage.deleteMany({ where: { workspaceId, fileId: { in: ids } } });
  await db.file.updateMany({ where: { workspaceId, id: { in: ids }, status: "pending" }, data: { status: "deleting" } });
}

/** The first free slot of a parent with a per-parent limit, after locking the parent so concurrent uploads queue. */
function freeSlot(taken: { position: number }[], limit: number, message: string): number {
  const used = new Set(taken.map((t) => t.position));
  for (let p = 0; p < limit; p++) if (!used.has(p)) return p;
  return invalid(message);
}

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

  const reserve = () =>
    inWorkspace(viewer, async (db, workspaceId) => {
      const known = await db.file.findFirst({ where: { workspaceId, clientKey: input.clientKey }, select: FILE });
      if (known) {
        if (known.purpose !== input.purpose || known.targetId !== input.targetId) throw new RecordError("changed", "This upload belongs to another record. Choose the file again.");
        if (known.status === "ready") return { row: known, done: true };
        if (known.status === "pending" && known.createdAt.getTime() > Date.now() - 2 * 3600_000) return { row: known, done: false };
        throw new RecordError("changed", "This upload was cancelled or expired. Choose the file again.");
      }
      await expireStale(db, workspaceId);
      const id = randomUUID();
      const base = {
        id,
        workspaceId,
        objectKey: `${workspaceId}/${input.purpose}/${id}`,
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
          if (input.targetId && !(await lockRow(db, "certificates", workspaceId, target))) throw new RecordError("missing", MISSING_TARGET.certificate);
          if (!input.targetId) await checkedDetails(db, workspaceId, input.certificate);
          await db.file.create({ data: base });
          break;
        case "profile":
          await db.file.create({ data: base });
          break;
      }
      return { row: { ...base, status: "pending", createdAt: new Date() } as FileRow, done: false };
    });

  let reserved: { row: FileRow; done: boolean };
  try {
    reserved = await reserve();
  } catch (error) {
    // A concurrent duplicate of the same submission, or a concurrent upload that took the last slot.
    if (!isUniqueViolation(error)) throw error;
    reserved = await reserve().catch((again: unknown) => {
      throw isUniqueViolation(again) ? new RecordError("invalid", "Too many uploads at once for this record. Try again.") : again;
    });
  }
  if (reserved.done) return { fileId: reserved.row.id, done: true };
  try {
    return { fileId: reserved.row.id, uploadUrl: (await signUpload(reserved.row.objectKey)).url };
  } catch (error) {
    await discardFile(viewer, reserved.row.id, "file.reservation_failed").catch(() => undefined);
    throw error;
  }
}

/** Unlinks a file that never became ready and queues its object for removal, then purges. Used for refused and abandoned uploads. */
async function discardFile(viewer: VerifiedClaims, fileId: string, action: string) {
  await inWorkspace(viewer, async (db, workspaceId) => {
    const row = await db.file.findFirst({ where: { workspaceId, id: fileId, status: "pending" }, select: { id: true, purpose: true } });
    if (!row) return;
    await db.journalImage.deleteMany({ where: { workspaceId, fileId } });
    await db.strategyImage.deleteMany({ where: { workspaceId, fileId } });
    await db.file.update({ where: { id: fileId }, data: { status: "deleting" } });
    await audit(db, viewer, workspaceId, action, "file", fileId, { purpose: row.purpose });
  });
  await purgeDeleting(viewer);
}

/** The browser cancelled an upload: the reservation and any partial object go. */
export const cancelFile = (viewer: VerifiedClaims, fileId: string) => discardFile(viewer, fileId, "file.cancelled");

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
async function link(db: Db, workspaceId: string, viewer: VerifiedClaims, file: FileRow, details?: CertificateDetails): Promise<boolean> {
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
        if (!(await lockRow(db, "certificates", workspaceId, target))) throw new RecordError("missing", MISSING_TARGET.certificate);
        const current = await db.certificate.findFirstOrThrow({ where: { id: target }, select: { fileId: true } });
        await retire(db, workspaceId, current.fileId);
        await db.certificate.update({ where: { id: target }, data: { fileId: file.id } });
        await audit(db, viewer, workspaceId, "certificate.file_replaced", "certificate", target, { fileId: file.id });
        return true;
      }
      const checked = await checkedDetails(db, workspaceId, details);
      const created = await db.certificate.create({
        data: { workspaceId, accountId: checked.accountId, title: checked.title, type: checked.type, issuedOn: dateColumn(checked.issuedOn)!, notes: checked.notes, fileId: file.id },
        select: { id: true },
      });
      await audit(db, viewer, workspaceId, "certificate.created", "certificate", created.id, { fields: ["title", "type", "account", "issuedOn", "notes"], fileId: file.id });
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

/**
 * Validates the uploaded object and saves its metadata and link. Repeating it after success answers with the same result. A refused file
 * or a record that disappeared removes the object; a database fault leaves the row `pending`, tracked until it expires and is purged.
 */
export async function completeFile(viewer: VerifiedClaims, fileId: string, details?: CertificateDetails): Promise<Completed> {
  const file = await inWorkspace(viewer, (db, workspaceId) => db.file.findFirst({ where: { workspaceId, id: fileId }, select: FILE }));
  if (!file) throw new RecordError("missing", "This upload no longer exists. Choose the file again.");
  if (file.status === "ready") return inWorkspace(viewer, (db, workspaceId) => linkedView(db, workspaceId, viewer, file));
  if (file.status !== "pending") throw new RecordError("changed", "This upload was cancelled. Choose the file again.");

  const bytes = await readObject(file.objectKey);
  if (!bytes) throw new RecordError("missing", "The file did not reach storage. Nothing was saved. Try again.");
  const check = inspectFile(bytes, { name: file.originalName, mime: file.mime }, file.purpose as FilePurpose);
  if (!check.ok) {
    await discardFile(viewer, file.id, "file.rejected").catch(() => undefined);
    throw new RecordError("invalid", `${check.error} The file was not saved.`);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  let result: Completed;
  try {
    result = await inWorkspace(viewer, async (db, workspaceId) => {
      const locked = await db.$queryRaw<{ status: string }[]>`
        SELECT status FROM app.files WHERE id = ${file.id}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
      if (locked[0]?.status === "ready") return linkedView(db, workspaceId, viewer, file);
      if (locked[0]?.status !== "pending") throw new RecordError("changed", "This upload was cancelled. Choose the file again.");
      await db.file.update({
        where: { id: file.id },
        data: { status: "ready", sha256, byteSize: bytes.length, width: check.width, height: check.height, validatedAt: new Date() },
      });
      const replaced = await link(db, workspaceId, viewer, file, details);
      await audit(db, viewer, workspaceId, "file.uploaded", "file", file.id, { purpose: file.purpose, byteSize: bytes.length, mime: check.mime });
      return linkedView(db, workspaceId, viewer, file, replaced);
    });
  } catch (error) {
    // The record is gone or the details were refused: the stored object must not stay unlinked.
    if (error instanceof RecordError) await discardFile(viewer, file.id, "file.rejected").catch(() => undefined);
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
    if (!(await lockRow(db, "certificates", workspaceId, id))) throw new RecordError("missing", "This certificate no longer exists. Nothing was changed.");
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
    if (!(await lockRow(db, "certificates", workspaceId, id))) throw new RecordError("missing", "This certificate no longer exists. Nothing was changed.");
    const checked = await checkedDetails(db, workspaceId, details);
    const row = await db.certificate.update({
      where: { id },
      data: { accountId: checked.accountId, title: checked.title, type: checked.type, issuedOn: dateColumn(checked.issuedOn)!, notes: checked.notes },
      select: CERTIFICATE,
    });
    await audit(db, viewer, workspaceId, "certificate.updated", "certificate", id, { fields: ["title", "type", "account", "issuedOn", "notes"] });
    return toCertificate(row);
  });
}

/**
 * Removes the objects of `deleting` rows, then the rows. Storage first: a row is dropped only after its object is confirmed gone, so a
 * failure leaves it listed and it is retried by the next purge. Returns the ids that are still waiting.
 */
export async function purgeDeleting(viewer: VerifiedClaims): Promise<{ cleaned: number; failed: string[] }> {
  const rows = await inWorkspace(viewer, (db, workspaceId) =>
    db.file.findMany({ where: { workspaceId, status: "deleting" }, orderBy: { updatedAt: "asc" }, take: PURGE_BATCH, select: { id: true, objectKey: true } }),
  );
  if (!rows.length) return { cleaned: 0, failed: [] };
  try {
    await removeObjects(rows.map((r) => r.objectKey));
  } catch {
    return { cleaned: 0, failed: rows.map((r) => r.id) };
  }
  const ids = rows.map((r) => r.id);
  await inWorkspace(viewer, (db, workspaceId) => db.file.deleteMany({ where: { workspaceId, id: { in: ids }, status: "deleting" } }));
  return { cleaned: ids.length, failed: [] };
}

/** Expires stale reservations and retries queued removals. Reports what is still waiting, never more than is true. */
export async function reconcileFiles(viewer: VerifiedClaims) {
  await inWorkspace(viewer, (db, workspaceId) => expireStale(db, workspaceId));
  const purge = await purgeDeleting(viewer);
  const waiting = await inWorkspace(viewer, (db, workspaceId) =>
    db.file.groupBy({ by: ["status"], where: { workspaceId, status: { in: ["pending", "deleting"] } }, _count: { _all: true } }),
  );
  const count = (status: string) => waiting.find((w) => w.status === status)?._count._all ?? 0;
  return { cleaned: purge.cleaned, pending: count("pending"), deleting: count("deleting") };
}

export interface FileAddress {
  id: string;
  url: string;
  expiresAt: string;
}

/** Short-lived read addresses for validated files of this workspace. Ids of other workspaces, or not ready, are simply absent. */
export async function fileAddresses(viewer: VerifiedClaims, ids: string[], download: boolean): Promise<FileAddress[]> {
  const rows = await inWorkspace(viewer, (db, workspaceId) =>
    db.file.findMany({ where: { workspaceId, id: { in: ids }, status: "ready" }, select: { id: true, objectKey: true, originalName: true } }),
  );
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
 * links the account keeps its receipt). `ledgerEntryId`: that record's receipt.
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
  if (ids.length) await db.file.updateMany({ where: { workspaceId, id: { in: ids } }, data: { status: "deleting" } });
  return ids.length;
}

export { BUCKET };
