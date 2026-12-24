import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { inspectFile } from "@/lib/attachments";
import { CAPTURE, SIDE_ENTRIES, captureSwitches, type CaptureRequest, type StateReport } from "@/lib/connector/capture";
import { serverKeyOf } from "@/lib/connector/protocol";
import type { Prisma } from "@/generated/prisma/client";
import { sha256 } from "@/server/connector-auth";
import { type ConnectorOwner, type VerifiedClaims, withConnector } from "@/server/db";
import { audit, type Db, inWorkspace, RecordError } from "./core";
import { reserveCaptureFile, storeFile } from "./files";

/**
 * P2J-R1 automatic trade screenshots (docs/backend/security.md "Automatic trade screenshots").
 *
 * Connector side (`withConnector`, as the device's workspace owner under row level security; never a Storage call):
 *   1. `authorizeCapture`: an active, unpaused device of an account whose owner consented to this side asks for one upload ticket naming the
 *      exact deal, side, checksum and size. The deal must already be stored for this account (authoritative synchronization) with the
 *      same position, symbol, order and an entry of that side; otherwise nothing is created (not yet synchronized: the connector keeps the
 *      file and retries; mismatch: refused). One row per account, deal and side, so a capture is never repeated or overwritten.
 *   2. `receiveCapture`: the bytes, once, against the ticket (SHA-256 stored, 2 minutes). Validated by content (P2H rules) and checksum, then
 *      held in the row (`received`) in one conditional update; a replay or a second writer matches nothing.
 *   An "unavailable" report records that MT5 could not capture, so the journal says so instead of showing nothing or a wrong image.
 *
 * Owner side (`inWorkspace`, the signed-in session): `publishCaptures` turns held bytes into a journal file through the unchanged P2H-R path
 * (`storeFile`: write once, read back, SHA-256, ready) once the deal's trade exists, then drops the bytes from the row.
 */

type Row = Record<string, unknown>;
export type CaptureAnswer =
  | { status: 200; body: Row }
  | { status: 401 | 403 | 409 | 413 | 422 | 429; body: { ok: false; code: string; error: string } };

const refuse = (status: 401 | 403 | 409 | 413 | 422 | 429, code: string, error: string): CaptureAnswer => ({ status, body: { ok: false, code, error } });
const done = (status: string): CaptureAnswer => ({ status: 200, body: { ok: true, done: true, status } });
const HOLDING = ["authorized", "received", "publishing"] as const;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export const newUploadTicket = () => `taup_${randomBytes(32).toString("base64url")}`;

const systemAudit = (db: Db, owner: ConnectorOwner, action: string, entityId: string, changes: object) =>
  db.auditEvent.create({ data: { workspaceId: owner.workspaceId, actorId: owner.ownerId, actorType: "system", action, entityType: "trade_capture", entityId, changes } });

interface DeviceGate {
  id: string;
  accountId: string;
  connection: { id: string; captureEnabled: boolean; captureEntry: boolean; captureExit: boolean; captureConsentAt: Date | null };
}

/** The checks every capture call repeats: an active device of a live account, not paused, identity unchanged, consent for this side. */
async function gate(db: Db, owner: ConnectorOwner, identity: { login: string; server: string } | null, side: "entry" | "exit" | null): Promise<DeviceGate | CaptureAnswer> {
  const [device] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM app.connector_devices WHERE id = ${owner.deviceId}::uuid FOR UPDATE`;
  if (!device) return refuse(401, "revoked", "This connector was revoked. Authorize it again in TradeAxis.");
  const d = await db.connectorDevice.findUniqueOrThrow({ where: { id: owner.deviceId } });
  if (d.status !== "active" || !d.accountId) return refuse(409, "pending", "This connector is not approved yet. Nothing was saved.");
  if (d.pausedAt) return refuse(409, "paused", "Synchronization of this account is paused. Nothing was saved.");
  if (identity && (identity.login !== d.mt5Login || serverKeyOf(identity.server) !== d.mt5ServerKey)) {
    return refuse(409, "identity", "This screenshot comes from another MT5 account than the authorized one. Nothing was saved.");
  }
  const account = await db.account.findFirst({ where: { id: d.accountId, workspaceId: owner.workspaceId }, select: { archivedAt: true } });
  if (!account || account.archivedAt) return refuse(409, "account", "The TradeAxis account is archived or deleted. Nothing was saved.");
  const connection = await db.accountConnection.findUnique({
    where: { workspaceId_accountId: { workspaceId: owner.workspaceId, accountId: d.accountId } },
    select: { id: true, captureEnabled: true, captureEntry: true, captureExit: true, captureConsentAt: true },
  });
  if (!connection) return refuse(409, "account", "This account has no MT5 connection. Nothing was saved.");
  if (side && !captureSwitches(connection)[side]) {
    return refuse(403, "consent", `Automatic ${side} screenshots are off for this account in TradeAxis. Nothing was captured or saved.`);
  }
  return { id: d.id, accountId: d.accountId, connection };
}

/**
 * Expires what waited too long. A ticket itself is dead after `ticketSeconds` (checked at upload), but its capture stays re-authorizable for
 * the same image until the hold deadline, so an interrupted upload can always be retried. Bounded and cheap (indexed by status).
 */
async function expireCaptures(db: Db, workspaceId: string) {
  await db.$executeRaw`UPDATE app.trade_captures SET status = 'expired', failure_reason = 'expired', upload_token_sha256 = NULL, updated_at = now()
    WHERE workspace_id = ${workspaceId}::uuid AND status = 'authorized' AND expires_at < now()`;
  await db.$executeRaw`UPDATE app.trade_captures SET status = 'expired', failure_reason = 'expired', content = NULL, updated_at = now()
    WHERE workspace_id = ${workspaceId}::uuid AND status = 'received' AND expires_at < now()`;
}

export async function authorizeCapture(tokenHash: string, request: CaptureRequest): Promise<CaptureAnswer> {
  const result = await withConnector("device", tokenHash, async (db, owner) => {
    const checked = await gate(db, owner, request, request.side);
    if ("status" in checked) return checked;
    const { accountId } = checked;
    const where = { workspaceId: owner.workspaceId, accountId };

    const existing = await db.tradeCapture.findUnique({ where: { accountId_dealTicket_side: { accountId, dealTicket: request.deal, side: request.side } } });
    if (existing) {
      // Never a second image for the same deal and side, never a replacement.
      if (existing.status === "authorized" && request.image && existing.sha256 === request.image.sha256 && existing.byteSize === request.image.size) {
        const ticket = newUploadTicket();
        await db.tradeCapture.update({ where: { id: existing.id }, data: { uploadTokenSha256: sha256(ticket), uploadExpiresAt: new Date(Date.now() + CAPTURE.ticketSeconds * 1000) } });
        return { status: 200, body: { ok: true, captureId: existing.id, uploadTicket: ticket, expiresIn: CAPTURE.ticketSeconds, maxBytes: CAPTURE.maxBytes } } as CaptureAnswer;
      }
      if (request.image && existing.sha256 && existing.sha256 !== request.image.sha256) {
        return refuse(409, "conflict", "A different screenshot of this deal was already saved. This one was not.");
      }
      return done(existing.status);
    }

    // Association only with an authoritative, already synchronized broker deal of this account; never by symbol, volume or time alone.
    const deal = await db.tradeDeal.findUnique({ where: { accountId_dealTicket: { accountId, dealTicket: request.deal } } });
    if (!deal || deal.workspaceId !== owner.workspaceId) return refuse(409, "not_synced", "This deal is not synchronized yet. The connector keeps the screenshot and tries again.");
    const mismatch =
      (deal.type !== "buy" && deal.type !== "sell") || !SIDE_ENTRIES[request.side].includes(deal.entry ?? "") || deal.symbol !== request.symbol
      || (request.position !== null && deal.positionTicket !== request.position) || (request.order !== null && deal.orderTicket !== null && deal.orderTicket !== request.order);
    if (mismatch) return refuse(422, "mismatch", "The screenshot does not match the synchronized deal (side, symbol, position or order). It was not saved.");

    await expireCaptures(db, owner.workspaceId);
    const base = {
      ...where, deviceId: checked.id, dealTicket: request.deal, orderTicket: request.order ?? deal.orderTicket, positionId: request.position ?? deal.positionTicket,
      symbol: request.symbol, side: request.side, timeframe: request.timeframe, executedAt: deal.executedAt, capturedAt: new Date(request.capturedAt),
      tradeId: deal.tradeId, expiresAt: new Date(Date.now() + CAPTURE.holdDays * 86_400_000),
    };
    if (request.unavailable) {
      const row = await db.tradeCapture.create({ data: { ...base, status: "unavailable", failureReason: request.unavailable } });
      await systemAudit(db, owner, "capture.unavailable", row.id, { side: request.side, reason: request.unavailable });
      return { status: 200, body: { ok: true, done: true, status: "unavailable" } } as CaptureAnswer;
    }
    const [held] = await db.$queryRaw<{ n: bigint; bytes: bigint | null }[]>`
      SELECT count(*) AS n, sum(byte_size) AS bytes FROM app.trade_captures WHERE workspace_id = ${owner.workspaceId}::uuid AND status IN ('authorized', 'received', 'publishing')`;
    if (Number(held.n) >= CAPTURE.holdCount || Number(held.bytes ?? 0) + request.image!.size > CAPTURE.holdBytes) {
      return refuse(429, "queue_full", "Screenshots are waiting to be saved. Open TradeAxis to save them; the connector tries again later.");
    }
    const ticket = newUploadTicket();
    const row = await db.tradeCapture.create({
      data: {
        ...base, status: "authorized", sha256: request.image!.sha256, byteSize: request.image!.size, uploadTokenSha256: sha256(ticket),
        uploadExpiresAt: new Date(Date.now() + CAPTURE.ticketSeconds * 1000),
      },
    });
    return { status: 200, body: { ok: true, captureId: row.id, uploadTicket: ticket, expiresIn: CAPTURE.ticketSeconds, maxBytes: CAPTURE.maxBytes } } as CaptureAnswer;
  });
  return result ?? refuse(401, "revoked", "This connector is not authorized or was revoked. Authorize it again in TradeAxis.");
}

/** Test seam: pauses a receive between validation and the conditional update. Unset in the app. */
export const captureProbe: { beforeHold?: (captureId: string) => Promise<void> } = {};

export async function receiveCapture(tokenHash: string, captureId: string, ticket: string, bytes: Uint8Array): Promise<CaptureAnswer> {
  const ticketHash = sha256(ticket);
  const result = await withConnector("device", tokenHash, async (db, owner) => {
    const row = await db.tradeCapture.findFirst({ where: { id: captureId, workspaceId: owner.workspaceId } });
    // Another device's or account's capture is indistinguishable from none.
    if (!row || row.deviceId !== owner.deviceId) return refuse(409, "missing", "This upload is not authorized. Nothing was saved.");
    const checked = await gate(db, owner, null, row.side as "entry" | "exit");
    if ("status" in checked) {
      if (checked.body.code === "consent" && row.status === "authorized") {
        await db.tradeCapture.update({ where: { id: row.id }, data: { status: "withdrawn", failureReason: "consent", uploadTokenSha256: null } });
      }
      return checked;
    }
    if (row.accountId !== checked.accountId) return refuse(409, "missing", "This upload is not authorized. Nothing was saved.");
    if (row.status !== "authorized" || row.uploadTokenSha256 !== ticketHash) return refuse(409, "used", "This upload ticket was already used or replaced. Nothing was changed.");
    if (!row.uploadExpiresAt || row.uploadExpiresAt.getTime() < Date.now()) return refuse(409, "expired", "This upload ticket expired. The connector asks for a new one.");

    // The bytes decide: exact authorized size and checksum, and a real PNG or JPEG image within the P2H journal rules.
    const reject = async (reason: "content" | "checksum", error: string) => {
      await db.tradeCapture.update({ where: { id: row.id }, data: { status: "rejected", failureReason: reason, uploadTokenSha256: null } });
      await systemAudit(db, owner, "capture.rejected", row.id, { reason });
      return refuse(422, reason, error);
    };
    if (bytes.length !== row.byteSize || hash(bytes) !== row.sha256) return reject("checksum", "The screenshot does not match its authorized checksum or size. It was not saved.");
    const check = inspectFile(bytes, { name: `${row.side}-${row.dealTicket}.png`, mime: "image/png" }, "journal");
    if (!check.ok) return reject("content", `${check.error} The screenshot was not saved.`);
    await captureProbe.beforeHold?.(row.id);
    const held = await db.$executeRaw`
      UPDATE app.trade_captures SET status = 'received', content = ${Buffer.from(bytes)}, width = ${check.width}, height = ${check.height},
        upload_token_sha256 = NULL, updated_at = now()
      WHERE id = ${row.id}::uuid AND status = 'authorized' AND upload_token_sha256 = ${ticketHash} AND upload_expires_at >= now()`;
    if (!held) return refuse(409, "used", "This upload ticket was already used. Nothing was changed.");
    await systemAudit(db, owner, "capture.received", row.id, { side: row.side, byteSize: bytes.length, sha256: row.sha256 });
    return { status: 200, body: { ok: true, status: "received" } } as CaptureAnswer;
  });
  return result ?? refuse(401, "revoked", "This connector is not authorized or was revoked. Authorize it again in TradeAxis.");
}

/** Pause/resume and the screenshot component's status, as the owner set them in TradeAxis Connector. */
export async function reportState(tokenHash: string, report: StateReport): Promise<CaptureAnswer> {
  const result = await withConnector("device", tokenHash, async (db, owner) => {
    const [device] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM app.connector_devices WHERE id = ${owner.deviceId}::uuid FOR UPDATE`;
    if (!device) return refuse(401, "revoked", "This connector was revoked. Authorize it again in TradeAxis.");
    const d = await db.connectorDevice.findUniqueOrThrow({ where: { id: owner.deviceId } });
    if (d.status !== "active" || !d.accountId) return refuse(409, "pending", "This connector is not approved yet.");
    const at = new Date();
    const data: Prisma.ConnectorDeviceUpdateInput = {};
    if (report.captureStatus !== null) data.captureStatus = report.captureStatus;
    if (report.paused !== null && report.paused !== (d.pausedAt !== null)) {
      data.pausedAt = report.paused ? at : null;
      const kind = report.paused ? "sync_paused" : "sync_resumed";
      await db.tradingEvent.createMany({
        data: [{ workspaceId: owner.workspaceId, accountId: d.accountId, kind, eventKey: `conn:${d.id}:${kind}:${at.toISOString()}`, occurredAt: at }],
        skipDuplicates: true,
      });
      await db.auditEvent.create({
        data: { workspaceId: owner.workspaceId, actorId: owner.ownerId, actorType: "system", action: report.paused ? "connector.paused" : "connector.resumed", entityType: "connector_device", entityId: d.id, changes: {} },
      });
    }
    if (Object.keys(data).length) await db.connectorDevice.update({ where: { id: d.id }, data });
    const connection = await db.accountConnection.findUnique({ where: { workspaceId_accountId: { workspaceId: owner.workspaceId, accountId: d.accountId } } });
    return { status: 200, body: { ok: true, paused: report.paused ?? d.pausedAt !== null, capture: captureSwitches(connection) } } as CaptureAnswer;
  });
  return result ?? refuse(401, "revoked", "This connector is not authorized or was revoked. Authorize it again in TradeAxis.");
}

/* ---------------- owner side ---------------- */

/** Test seam: replaces the P2H store step in database tests (Storage is not available there). Unset in the app. */
export const publishSeam: { store?: typeof storeFile } = {};

/**
 * Publishes held captures whose trade exists, at most `publishPerRequest` per call, through the P2H-R path in the owner's session. Cheap
 * when nothing waits (one indexed query). A failure leaves the capture held for a later request, up to `maxAttempts`.
 */
export async function publishCaptures(viewer: VerifiedClaims): Promise<{ published: number; waiting: number }> {
  const plan = await inWorkspace(viewer, async (db, workspaceId) => {
    const waiting = await db.tradeCapture.count({ where: { workspaceId, status: { in: ["received", "publishing"] } } });
    if (!waiting) return { workspaceId, waiting, picks: [] as string[] };
    await expireCaptures(db, workspaceId);
    // Trade links: deals are linked to their trade when the position's trade is built, which may be after the capture (open positions).
    await db.$executeRaw`UPDATE app.trade_captures c SET trade_id = d.trade_id, updated_at = now() FROM app.trade_deals d
      WHERE c.workspace_id = ${workspaceId}::uuid AND c.trade_id IS NULL AND c.status IN ('received', 'unavailable')
        AND d.account_id = c.account_id AND d.deal_ticket = c.deal_ticket AND d.trade_id IS NOT NULL`;
    // A publication interrupted after its file was reserved: finish it if the file is ready, otherwise hold the bytes again.
    const stuck = await db.tradeCapture.findMany({ where: { workspaceId, status: "publishing", updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } }, select: { id: true, fileId: true } });
    for (const s of stuck) {
      const file = s.fileId ? await db.file.findFirst({ where: { workspaceId, id: s.fileId }, select: { status: true } }) : null;
      await db.tradeCapture.update({ where: { id: s.id }, data: file?.status === "ready" ? { status: "published", content: null } : { status: "received", fileId: null } });
    }
    const picks = await db.tradeCapture.findMany({
      where: { workspaceId, status: "received", tradeId: { not: null } }, orderBy: { createdAt: "asc" }, take: CAPTURE.publishPerRequest, select: { id: true },
    });
    return { workspaceId, waiting, picks: picks.map((p) => p.id) };
  });
  let published = 0;
  for (const id of plan.picks) if (await publishOne(viewer, id)) published++;
  return { published, waiting: Math.max(0, plan.waiting - published) };
}

async function publishOne(viewer: VerifiedClaims, captureId: string): Promise<boolean> {
  const reserved = await inWorkspace(viewer, async (db, workspaceId) => {
    const [row] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM app.trade_captures WHERE id = ${captureId}::uuid AND workspace_id = ${workspaceId}::uuid AND status = 'received' FOR UPDATE`;
    if (!row) return null;
    const c = await db.tradeCapture.findUniqueOrThrow({ where: { id: captureId } });
    const file = await reserveCaptureFile(db, workspaceId, {
      id: c.id, accountId: c.accountId, tradeId: c.tradeId!, side: c.side as "entry" | "exit", dealTicket: c.dealTicket, positionId: c.positionId, symbol: c.symbol,
      timeframe: c.timeframe, capturedAt: c.capturedAt, byteSize: c.byteSize!,
    });
    if (file === "limit" || file === "missing") {
      // Never displace an existing image; a voided trade gets nothing.
      await db.tradeCapture.update({ where: { id: c.id }, data: { status: file === "limit" ? "limit" : "failed", failureReason: file === "limit" ? "limit" : "trade", content: null } });
      await audit(db, viewer, workspaceId, `capture.${file === "limit" ? "limit_reached" : "trade_missing"}`, "trade_capture", c.id, { side: c.side });
      return null;
    }
    await db.tradeCapture.update({ where: { id: c.id }, data: { status: "publishing", fileId: file.fileId, attempts: { increment: 1 } } });
    return { fileId: file.fileId, bytes: new Uint8Array(c.content!), attempts: c.attempts + 1 };
  });
  if (!reserved) return false;
  try {
    await (publishSeam.store ?? storeFile)(viewer, reserved.fileId, reserved.bytes);
  } catch (error) {
    await inWorkspace(viewer, async (db) => {
      const giveUp = reserved.attempts >= CAPTURE.maxAttempts || (error instanceof RecordError && error.code === "invalid");
      await db.tradeCapture.updateMany({
        where: { id: captureId, status: "publishing" },
        data: giveUp ? { status: "failed", failureReason: "publish", content: null } : { status: "received", fileId: null },
      });
    });
    console.error("capture publish failed:", (error as Error).name);
    return false;
  }
  await inWorkspace(viewer, async (db, workspaceId) => {
    await db.tradeCapture.updateMany({ where: { id: captureId, status: "publishing" }, data: { status: "published", content: null } });
    await audit(db, viewer, workspaceId, "capture.published", "trade_capture", captureId, { fileId: reserved.fileId });
  });
  return true;
}

export interface CaptureSettings {
  enabled: boolean;
  entry: boolean;
  exit: boolean;
  /** Required to switch capture on while no consent is recorded: the owner ticked the explanation. */
  consent?: boolean;
}

/** The owner's per-account screenshot settings. Switching on needs explicit consent; the consent time and every change are audited. */
export function setCaptureSettings(viewer: VerifiedClaims, accountId: string, settings: CaptureSettings) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const connection = await db.accountConnection.findUnique({ where: { workspaceId_accountId: { workspaceId, accountId } } });
    if (!connection || connection.method !== "agent") throw new RecordError("missing", "Connect this account with TradeAxis Connector first.");
    const on = settings.enabled && (settings.entry || settings.exit);
    if (on && !connection.captureConsentAt && settings.consent !== true) {
      throw new RecordError("invalid", "Read and accept what automatic screenshots capture before switching them on.");
    }
    const consentAt = on && !connection.captureConsentAt ? new Date() : connection.captureConsentAt;
    const updated = await db.accountConnection.update({
      where: { id: connection.id },
      data: { captureEnabled: settings.enabled && on, captureEntry: settings.entry, captureExit: settings.exit, captureConsentAt: consentAt },
    });
    await audit(db, viewer, workspaceId, consentAt && !connection.captureConsentAt ? "capture.consent_given" : "capture.settings_changed", "account_connection", connection.id, {
      enabled: updated.captureEnabled, entry: updated.captureEntry, exit: updated.captureExit,
    });
    return captureState(updated);
  });
}

/** Revokes consent: future capture and upload stop for this account; anything not yet in the journal is discarded. Saved files stay. */
export function revokeCaptureConsent(viewer: VerifiedClaims, accountId: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const connection = await db.accountConnection.findUnique({ where: { workspaceId_accountId: { workspaceId, accountId } } });
    if (!connection) throw new RecordError("missing", "This account has no MT5 connection.");
    const updated = await db.accountConnection.update({
      where: { id: connection.id },
      data: { captureEnabled: false, captureEntry: false, captureExit: false, captureConsentAt: null, captureRevokedAt: new Date() },
    });
    await db.$executeRaw`UPDATE app.trade_captures SET status = 'withdrawn', failure_reason = 'consent', content = NULL, upload_token_sha256 = NULL, updated_at = now()
      WHERE workspace_id = ${workspaceId}::uuid AND account_id = ${accountId}::uuid AND status IN ('authorized', 'received', 'publishing') AND (status <> 'publishing' OR file_id IS NULL)`;
    await audit(db, viewer, workspaceId, "capture.consent_revoked", "account_connection", connection.id, {});
    return captureState(updated);
  });
}

export const captureState = (c: { captureEnabled: boolean; captureEntry: boolean; captureExit: boolean; captureConsentAt: Date | null; captureRevokedAt: Date | null }) => ({
  enabled: c.captureEnabled, entry: c.captureEntry, exit: c.captureExit, consentAt: c.captureConsentAt?.toISOString() ?? null, revokedAt: c.captureRevokedAt?.toISOString() ?? null,
});

/** Journal notes for captures that did not become an image: unavailable in MT5, over the limit, or failed. Per trade. */
export async function captureNotesOf(db: Db, workspaceId: string): Promise<Record<string, { side: string; reason: string; capturedAt: string }[]>> {
  const rows = await db.tradeCapture.findMany({
    where: { workspaceId, tradeId: { not: null }, status: { in: ["unavailable", "limit", "failed"] } },
    orderBy: { capturedAt: "asc" }, select: { tradeId: true, side: true, status: true, failureReason: true, capturedAt: true }, take: 2000,
  });
  const out: Record<string, { side: string; reason: string; capturedAt: string }[]> = {};
  for (const r of rows) {
    (out[r.tradeId!] ??= []).push({ side: r.side, reason: r.status === "unavailable" ? (r.failureReason ?? "capture_failed") : r.status, capturedAt: r.capturedAt.toISOString() });
  }
  return out;
}

export { HOLDING };
