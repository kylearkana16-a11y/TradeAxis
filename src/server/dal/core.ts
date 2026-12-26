import "server-only";
import type { AccountRecord, AccountSnapshotRecord } from "@/lib/accounts/account-input";
import type { AccountConnectionState, AccountEnvironment, AccountStage, AccountStatus, AccountType } from "@/lib/domain/types";
import { accountSync, type DeviceState } from "@/lib/connector/state";
import { Prisma } from "@/generated/prisma/client";
import { DESKTOP } from "@/lib/connector/protocol";
import { type VerifiedClaims, withUser } from "@/server/db";
import { forgetDevices } from "@/server/live-shared";

export type Db = Prisma.TransactionClient;

/** A refusal the owner can act on. Anything else is a fault and is reported as unavailable. */
export class RecordError extends Error {
  constructor(
    readonly code: "invalid" | "duplicate" | "missing" | "changed" | "dependent" | "limited",
    message: string,
    /** With `limited`: after how many seconds the same request can work. Absent when waiting alone does not help (a full storage). */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export const ACCOUNT = {
  id: true,
  propFirmId: true,
  providerName: true,
  broker: true,
  label: true,
  code: true,
  type: true,
  status: true,
  size: true,
  login: true,
  server: true,
  platform: true,
  openedOn: true,
  openingBalance: true,
  createdAt: true,
  archivedAt: true,
  environment: true,
  stage: true,
  currency: true,
  connection: {
    select: {
      method: true, status: true, lastSuccessAt: true, brokerTimezone: true, captureEnabled: true, captureEntry: true, captureExit: true, captureConsentAt: true,
      captureRevokedAt: true,
    },
  },
  // P2J: the account's connectors, for its derived connection state.
  devices: {
    orderBy: { createdAt: "desc" }, take: 10,
    select: {
      status: true, pairingExpiresAt: true, lastSeenAt: true, lastSuccessAt: true, lastError: true, terminalConnected: true, backfillDone: true, pausedAt: true,
      captureStatus: true,
    },
  },
} as const satisfies Prisma.AccountSelect;

type SavedAccount = Prisma.AccountGetPayload<{ select: typeof ACCOUNT }>;
interface NewestSnapshot {
  observedAt: Date;
  balance: Prisma.Decimal;
  equity: Prisma.Decimal | null;
  margin: Prisma.Decimal | null;
  freeMargin: Prisma.Decimal | null;
  floatingPl: Prisma.Decimal | null;
  source: string;
}
export type AccountRow = SavedAccount & { snapshot: NewestSnapshot | null };

/**
 * Adds each account's newest snapshot: the pages show the latest recorded balance and never a history that was not recorded. One indexed
 * lookup per account inside one statement (P2K.3); a relation with `take: 1` reads the whole history of every account to keep one row.
 */
export async function withSnapshots(db: Db, workspaceId: string, rows: SavedAccount[]): Promise<AccountRow[]> {
  if (!rows.length) return [];
  const newest = await db.$queryRaw<(NewestSnapshot & { accountId: string })[]>(Prisma.sql`
    SELECT a.id AS "accountId", s.observed_at AS "observedAt", s.balance, s.equity, s.margin, s.free_margin AS "freeMargin",
      s.floating_pl AS "floatingPl", s.source
    FROM unnest(${rows.map((r) => r.id)}::uuid[]) AS a(id) CROSS JOIN LATERAL (
      SELECT * FROM app.account_snapshots n WHERE n.account_id = a.id AND n.workspace_id = ${workspaceId}::uuid
      ORDER BY n.observed_at DESC, n.created_at DESC LIMIT 1) s`);
  const of = new Map(newest.map((s) => [s.accountId, s]));
  return rows.map((row) => ({ ...row, snapshot: of.get(row.id) ?? null }));
}

const manilaDay = (instant: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(instant);
export const isoDate = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
export const dateColumn = (day: string | null) => (day ? new Date(`${day}T00:00:00Z`) : null);

export function toRecord(row: AccountRow): AccountRecord {
  return {
    id: row.id,
    propFirmId: row.propFirmId,
    providerName: row.providerName,
    broker: row.broker,
    label: row.label,
    code: row.code,
    type: row.type as AccountType,
    status: row.status as AccountStatus,
    size: row.size?.toFixed(2) ?? null,
    login: row.login,
    server: row.server,
    platform: "MT5",
    openedOn: isoDate(row.openedOn),
    openingBalance: row.openingBalance?.toFixed(2) ?? null,
    createdOn: manilaDay(row.createdAt),
    archivedOn: row.archivedAt ? manilaDay(row.archivedAt) : null,
    environment: row.environment as AccountEnvironment,
    stage: row.stage as AccountStage | null,
    currency: row.currency,
    connection: row.connection && {
      method: row.connection.method as AccountConnectionState["method"],
      status: row.connection.status as AccountConnectionState["status"],
      lastSuccessAt: row.connection.lastSuccessAt?.toISOString() ?? null,
      brokerTimezone: row.connection.brokerTimezone,
      ...(row.devices.length && { sync: accountSync(row.devices.map(deviceState)) }),
      capture: {
        enabled: row.connection.captureEnabled, entry: row.connection.captureEntry, exit: row.connection.captureExit,
        consentAt: row.connection.captureConsentAt?.toISOString() ?? null, revokedAt: row.connection.captureRevokedAt?.toISOString() ?? null,
        status: row.devices.find((d) => d.status === "active")?.captureStatus ?? null,
      },
    },
    ...(row.snapshot && {
      snapshot: {
        observedAt: row.snapshot.observedAt.toISOString(),
        balance: row.snapshot.balance.toFixed(2),
        equity: row.snapshot.equity?.toFixed(2) ?? null,
        margin: row.snapshot.margin?.toFixed(2) ?? null,
        freeMargin: row.snapshot.freeMargin?.toFixed(2) ?? null,
        floatingPl: row.snapshot.floatingPl?.toFixed(2) ?? null,
        source: row.snapshot.source as AccountSnapshotRecord["source"],
      },
    }),
  };
}

const deviceState = (d: AccountRow["devices"][number]): DeviceState => ({
  status: d.status as DeviceState["status"], pairingExpiresAt: d.pairingExpiresAt?.toISOString() ?? null, lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
  lastSuccessAt: d.lastSuccessAt?.toISOString() ?? null, lastError: d.lastError, terminalConnected: d.terminalConnected, backfillDone: d.backfillDone,
  pausedAt: d.pausedAt?.toISOString() ?? null,
});

/**
 * The signed-in user's personal workspace, found on the server from the verified user id. Request input never names a workspace, so a
 * client can neither choose nor spoof one. Row level security repeats the check.
 */
async function ownWorkspace(db: Db, viewer: VerifiedClaims): Promise<string> {
  const workspace = await db.workspace.findFirst({
    where: { ownerId: viewer.sub, isTest: false },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!workspace) throw new RecordError("missing", "Your workspace is not ready yet. Reload the page.");
  return workspace.id;
}

/** Runs `work` for the viewer's own workspace, in one transaction limited by row level security. */
export const inWorkspace = <T>(viewer: VerifiedClaims, work: (db: Db, workspaceId: string) => Promise<T>) =>
  withUser(viewer, async (db) => work(db, await ownWorkspace(db, viewer)));

/**
 * P2J-R1-R: for work that can end or change a connection (revoke, replace, edit, archive, delete). Afterwards, committed or not, the
 * workspace's connectors are checked in the database again at their next live message.
 */
export async function inWorkspaceThenRecheck<T>(viewer: VerifiedClaims, work: (db: Db, workspaceId: string) => Promise<T>): Promise<T> {
  let changed: string | null = null;
  try {
    return await inWorkspace(viewer, (db, workspaceId) => work(db, (changed = workspaceId)));
  } finally {
    if (changed) await forgetDevices(changed);
  }
}

/**
 * P2J-R: a token unused for DESKTOP.idleDays no longer works, on any endpoint. Only accepted synchronizations renew it. An account
 * authorized with a connection code may never have been opened in MT5, so its pairing counts.
 */
export const idleTooLong = (device: { lastSeenAt: Date | null; pairedAt: Date | null }, at: Date): boolean => {
  const lastUse = device.lastSeenAt ?? device.pairedAt;
  return lastUse !== null && at.getTime() - lastUse.getTime() > DESKTOP.idleDays * 86_400_000;
};
export const EXPIRED = "This connector was not used for 90 days and its authorization expired. Authorize it again.";

/** One audit line. It names the changed fields, never their values, so no amount outlives a permanent deletion. */
export const audit = (db: Db, viewer: VerifiedClaims, workspaceId: string, action: string, entityType: string, entityId: string, changes: object) =>
  db.auditEvent.create({ data: { workspaceId, actorId: viewer.sub, actorType: "user", action, entityType, entityId, changes } });

/** Walks an error and its causes, for the database's own SQLSTATE. Prisma's codes (P1xxx to P6xxx) are none; it keeps the driver's error in `meta`. */
export function sqlState(error: unknown): string | undefined {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 5; depth++) {
    const record = current as { code?: unknown; originalCode?: unknown; cause?: unknown; meta?: { code?: unknown; driverAdapterError?: unknown } };
    for (const code of [record.originalCode, record.meta?.code, record.code]) if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) && !/^P[1-9]/.test(code)) return code;
    current = record.cause ?? record.meta?.driverAdapterError;
  }
  return undefined;
}

export const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "P2002";

/** Every account of the workspace, archived ones included, oldest first. */
export async function accountRecords(db: Db, workspaceId: string): Promise<AccountRecord[]> {
  const rows = await db.account.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, select: ACCOUNT });
  return (await withSnapshots(db, workspaceId, rows)).map(toRecord);
}
