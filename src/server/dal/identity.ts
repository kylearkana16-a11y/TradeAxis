import "server-only";
import { CONSENT_DOCUMENTS, CONSENTS, type ConsentDocument, type ConsentRecord, isGranted } from "@/lib/consent";
import { Prisma } from "@/generated/prisma/client";
import { type VerifiedClaims, withUser } from "@/server/db";
import { readServerEnv } from "@/server/env";
import { forgetDevices } from "@/server/live-shared";
import { audit, type Db, inWorkspace, RecordError, sqlState } from "./core";
import { purgeDeleting, reconcileFiles } from "./files";

/** P2K.5: sessions, consent records, the export of a user's own data and the deletion of an account. docs/backend/security.md "Public accounts". */

// ---- Sessions

export interface SessionItem { id: string; device: string; createdAt: string; lastSeenAt: string; current: boolean }

export const listSessions = (viewer: VerifiedClaims): Promise<SessionItem[]> =>
  withUser(viewer, async (db) => {
    const rows = await db.userSession.findMany({ where: { userId: viewer.sub, endedAt: null }, orderBy: { lastSeenAt: "desc" }, take: 50 });
    return rows
      .map((s) => ({ id: s.id, device: s.device || "Unknown browser", createdAt: s.createdAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString(), current: s.id === viewer.sessionId }))
      .sort((a, b) => Number(b.current) - Number(a.current));
  });

/** Ends one session of the user, or all of them except `keep`. They stop at their next request and cannot be renewed. */
export const endSessions = (viewer: VerifiedClaims, target: string | null, keep: string | null = null) =>
  withUser(viewer, async (db) => {
    const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT app.end_sessions(${target}::uuid, ${keep}::uuid) AS n`;
    return n;
  });

// ---- Consent

export async function consentsOf(db: Db, userId: string): Promise<ConsentRecord[]> {
  const rows = await db.$queryRaw<{ document: string; version: string; granted: boolean; recorded_at: Date }[]>`
    SELECT DISTINCT ON (document) document, version, granted, recorded_at FROM app.user_consents WHERE user_id = ${userId}::uuid ORDER BY document, recorded_at DESC, id`;
  return rows.map((r) => ({ document: r.document as ConsentDocument, version: r.version, granted: r.granted, recordedAt: r.recorded_at.toISOString() }));
}

/** Adds one line; the database writes its time. Nothing is ever changed or removed. */
export const recordConsent = (db: Db, userId: string, document: ConsentDocument, granted: boolean) =>
  db.$executeRaw`INSERT INTO app.user_consents (user_id, document, version, granted) VALUES (${userId}::uuid, ${document}, ${CONSENTS[document].version}, ${granted})`;

/** The user's answers to these documents. An answer that did not change adds no line. A required document can only be accepted. */
export function saveConsents(viewer: VerifiedClaims, answers: Partial<Record<ConsentDocument, boolean>>) {
  return inWorkspace(viewer, async (db) => {
    await db.$queryRaw`SELECT 1 FROM app.user_profiles WHERE id = ${viewer.sub}::uuid FOR UPDATE`;
    const known = await consentsOf(db, viewer.sub);
    for (const document of CONSENT_DOCUMENTS) {
      const granted = answers[document];
      // Screenshots are agreed to for each account, where their switch is.
      if (granted === undefined || document === "screenshots") continue;
      if (CONSENTS[document].required && !granted) throw new RecordError("invalid", `${CONSENTS[document].title} must be accepted to use TradeAxis.`);
      const last = known.find((r) => r.document === document);
      if (last?.version === CONSENTS[document].version && last.granted === granted) continue;
      if (!last && !granted) continue;
      await recordConsent(db, viewer.sub, document, granted);
    }
    return consentsOf(db, viewer.sub);
  });
}

/** Public accounts connect MT5 only after agreeing to read-only synchronization. The owner of a personal installation decided that in P2J. */
export async function requireSyncConsent(db: Db, viewer: VerifiedClaims) {
  if (readServerEnv().registration && !isGranted(await consentsOf(db, viewer.sub), "mt5_sync")) {
    throw new RecordError("invalid", "Agree to read-only MT5 synchronization first.");
  }
}

// ---- Export

/** Every table with records of a workspace, and the columns that hold a secret or a storage address. Compared with the database in tests. */
export const EXPORT_TABLES: Record<string, string[]> = {
  prop_firms: [], accounts: [], account_connections: [], account_snapshots: [], account_symbols: [], sync_runs: [], trades: [], trade_deals: [],
  strategies: [], strategy_accounts: [], strategy_images: [], journal_entries: [], journal_images: [], ledger_entries: [], payout_settlements: [], goals: [],
  certificates: [], files: ["bucket", "object_key", "write_token_sha256", "client_key"], import_batches: [], import_rows: [], exchange_rates: [],
  open_positions: [], pending_orders: [], trading_events: [], trade_captures: ["content", "upload_token_sha256"],
  connector_devices: ["pairing_code_hash", "token_hash"], audit_events: [],
};
const PAGE = 1_000;

/**
 * The user's own records as one JSON document, piece by piece, so a large workspace never has to fit in memory. Amounts are written as the
 * database holds them, exactly. Saved images are listed by name; they open in the app.
 */
export async function* exportData(viewer: VerifiedClaims & { email: string }): AsyncGenerator<string> {
  const head = await inWorkspace(viewer, async (db, workspaceId) => {
    const rows = await db.$queryRaw<{ profile: string; consents: string; sessions: string; workspace: string }[]>`
      SELECT (SELECT to_jsonb(p)::text FROM app.user_profiles p WHERE p.id = ${viewer.sub}::uuid) AS profile,
        (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.recorded_at), '[]')::text FROM app.user_consents c WHERE c.user_id = ${viewer.sub}::uuid) AS consents,
        (SELECT coalesce(jsonb_agg(to_jsonb(s) - 'id' ORDER BY s.created_at), '[]')::text FROM app.user_sessions s WHERE s.user_id = ${viewer.sub}::uuid) AS sessions,
        (SELECT to_jsonb(w)::text FROM app.workspaces w WHERE w.id = ${workspaceId}::uuid) AS workspace`;
    await audit(db, viewer, workspaceId, "account.exported", "user_profile", viewer.sub, {});
    return rows[0];
  });
  yield `{"format":"tradeaxis-export-1","exported_at":${JSON.stringify(new Date().toISOString())},"email":${JSON.stringify(viewer.email)},"profile":${head.profile},"consents":${head.consents},"sessions":${head.sessions},"workspace":${head.workspace},"records":{`;
  let first = true;
  for (const [table, hidden] of Object.entries(EXPORT_TABLES)) {
    yield `${first ? "" : ","}\n${JSON.stringify(table)}:[`;
    first = false;
    for (let offset = 0; ; offset += PAGE) {
      const rows = await inWorkspace(viewer, (db, workspaceId) => db.$queryRaw<{ row: string }[]>(Prisma.sql`
        SELECT (to_jsonb(t) - ${hidden}::text[])::text AS row FROM ${Prisma.raw(`app."${table}"`)} t WHERE t.workspace_id = ${workspaceId}::uuid
        ORDER BY t.created_at, t.ctid LIMIT ${PAGE} OFFSET ${offset}`));
      if (rows.length) yield `${offset ? "," : ""}\n${rows.map((r) => r.row).join(",\n")}`;
      if (rows.length < PAGE) break;
    }
    yield "]";
  }
  yield "}}\n";
}

// ---- Deletion

/**
 * Deletes the user for good. The caller has checked the password and the typed confirmation. First every connector stops and every private
 * file is removed through the Storage API; then `app.delete_account` removes the records, the profile and the sign-in account together, or
 * nothing. A file that cannot be removed yet stops the deletion, and it can be repeated.
 */
export async function deleteAccount(viewer: VerifiedClaims): Promise<void> {
  const workspaceId = await inWorkspace(viewer, async (db, id) => {
    await db.connectorDevice.updateMany({ where: { workspaceId: id, status: { not: "revoked" } }, data: { status: "revoked", tokenHash: null, pairingCodeHash: null, revokedAt: new Date() } });
    await db.accountConnection.updateMany({ where: { workspaceId: id }, data: { captureEnabled: false, captureEntry: false, captureExit: false } });
    await db.$executeRaw`UPDATE app.trade_captures SET status = 'withdrawn', failure_reason = 'consent', content = NULL, upload_token_sha256 = NULL, updated_at = now()
      WHERE workspace_id = ${id}::uuid AND status IN ('authorized', 'received', 'publishing')`;
    await db.userProfile.update({ where: { id: viewer.sub }, data: { photoFileId: null } });
    await db.journalImage.deleteMany({ where: { workspaceId: id } });
    await db.strategyImage.deleteMany({ where: { workspaceId: id } });
    await db.certificate.deleteMany({ where: { workspaceId: id } });
    await db.ledgerEntry.updateMany({ where: { workspaceId: id, receiptFileId: { not: null } }, data: { receiptFileId: null } });
    await db.file.updateMany({ where: { workspaceId: id, status: { in: ["pending", "validating", "ready"] } }, data: { status: "deleting", writeTokenSha256: null, clientKey: null } });
    await audit(db, viewer, id, "account.deletion_started", "user_profile", viewer.sub, {});
    return id;
  });
  await forgetDevices(workspaceId);
  // Batches until nothing is left or nothing moves any more.
  await reconcileFiles(viewer);
  for (let purge = await purgeDeleting(viewer); purge.cleaned > 0; purge = await purgeDeleting(viewer));
  try {
    await withUser(viewer, (db) => db.$executeRaw`SELECT app.delete_account()`, 60_000);
  } catch (error) {
    if (sqlState(error) !== "TX005") throw error;
    throw new RecordError("changed", "Some private files could not be removed yet, so your account and records are still here. Your connectors are disconnected and saved images are being removed. Try again in about five minutes.");
  }
}
