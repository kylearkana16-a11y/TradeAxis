import "server-only";
import { freeMb, type Usage, usedMb } from "@/lib/usage";
import type { VerifiedClaims } from "@/server/db";
import { type Db, inWorkspace, RecordError, sqlState } from "./core";

/**
 * P2K.4 quotas. The database decides (triggers `files_storage_quota`, `trade_captures_storage_quota`, `connector_devices_account_limit`),
 * so no code path and no number of servers can pass a limit; this module takes the same locks early, explains a refusal and reads the
 * figures. Nothing here ever removes a file or a connection because of a limit.
 */

/** Before any record lock, so an upload and a screenshot authorization of one workspace always wait in the same order. */
export const lockUsage = (db: Db, kind: "storage" | "accounts", workspaceId: string) =>
  db.$queryRaw`SELECT 1 FROM (SELECT app.lock_usage(${kind}, ${workspaceId}::uuid)) AS l`;

async function usageOf(db: Db, workspaceId: string): Promise<Usage> {
  const [row] = await db.$queryRaw<{ stored: bigint; reserved: bigint; storage_bytes: bigint; connected_accounts: number; connected: bigint }[]>`
    SELECT u.stored, u.reserved, l.storage_bytes, l.connected_accounts,
      (SELECT count(DISTINCT d.account_id) FROM app.connector_devices d WHERE d.workspace_id = ${workspaceId}::uuid AND d.status = 'active') AS connected
    FROM app.storage_usage(${workspaceId}::uuid) u, app.usage_limits_of(${workspaceId}::uuid) l`;
  return { stored: Number(row.stored), reserved: Number(row.reserved), storageLimit: Number(row.storage_bytes), connected: Number(row.connected), accountLimit: row.connected_accounts };
}
export const loadUsage = (viewer: VerifiedClaims) => inWorkspace(viewer, usageOf);

export type QuotaRefusal = "storage" | "size" | "unfinished" | "accounts";
const STATES: Record<string, QuotaRefusal> = { TX001: "storage", TX002: "size", TX003: "unfinished", TX004: "accounts" };
/** Which quota refused, when the database answered with one of its own quota codes. */
export const quotaRefusal = (error: unknown): QuotaRefusal | null => STATES[sqlState(error) ?? ""] ?? null;

export async function storageFull(viewer: VerifiedClaims, needed: number): Promise<RecordError> {
  const u = await loadUsage(viewer);
  const held = u.reserved ? ", files still being saved included" : "";
  return new RecordError("limited", `Storage is full: ${usedMb(u.stored + u.reserved)} of ${freeMb(u.storageLimit)} are used${held}, and this file needs ${usedMb(needed)}. Remove files you no longer need, then try again. Nothing was saved.`);
}

/**
 * The accounts connected now and how many more may connect, under the lock that connecting takes. An account connected already never
 * needs a new place: a new connector replaces its old one.
 */
export async function accountPlaces(db: Db, workspaceId: string) {
  await lockUsage(db, "accounts", workspaceId);
  const rows = await db.connectorDevice.findMany({ where: { workspaceId, status: "active", accountId: { not: null } }, distinct: ["accountId"], select: { accountId: true } });
  const [{ connected_accounts: limit }] = await db.$queryRaw<{ connected_accounts: number }[]>`SELECT connected_accounts FROM app.usage_limits_of(${workspaceId}::uuid)`;
  const connected = new Set(rows.map((r) => r.accountId!));
  return {
    limit,
    /** Takes a place for the account; false when none is left. */
    take(accountId: string): boolean {
      if (connected.has(accountId)) return true;
      if (connected.size >= limit) return false;
      connected.add(accountId);
      return true;
    },
  };
}
export const accountsFull = (limit: number) => `At most ${limit} MT5 accounts can be connected at the same time. Disconnect one first; its records stay.`;
