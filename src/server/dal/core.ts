import "server-only";
import type { AccountRecord, AccountSnapshotRecord } from "@/lib/accounts/account-input";
import type { AccountConnectionState, AccountEnvironment, AccountStage, AccountStatus, AccountType } from "@/lib/domain/types";
import { accountSync, type DeviceState } from "@/lib/connector/state";
import type { Prisma } from "@/generated/prisma/client";
import { DESKTOP } from "@/lib/connector/protocol";
import { type VerifiedClaims, withUser } from "@/server/db";
import { forgetDevices } from "@/server/live-hub";

export type Db = Prisma.TransactionClient;

/** A refusal the owner can act on. Anything else is a fault and is reported as unavailable. */
export class RecordError extends Error {
  constructor(
    readonly code: "invalid" | "duplicate" | "missing" | "changed" | "dependent",
    message: string,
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
  // Only the newest snapshot: the pages show the latest recorded balance and never a history that was not recorded.
  snapshots: { orderBy: [{ observedAt: "desc" }, { createdAt: "desc" }], take: 1, select: { observedAt: true, balance: true, equity: true, margin: true, freeMargin: true, floatingPl: true, source: true } },
  // P2J: the account's connectors, for its derived connection state.
  devices: {
    orderBy: { createdAt: "desc" }, take: 10,
    select: {
      status: true, pairingExpiresAt: true, lastSeenAt: true, lastSuccessAt: true, lastError: true, terminalConnected: true, backfillDone: true, pausedAt: true,
      captureStatus: true,
    },
  },
} as const satisfies Prisma.AccountSelect;

export type AccountRow = Prisma.AccountGetPayload<{ select: typeof ACCOUNT }>;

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
    ...(row.snapshots[0] && {
      snapshot: {
        observedAt: row.snapshots[0].observedAt.toISOString(),
        balance: row.snapshots[0].balance.toFixed(2),
        equity: row.snapshots[0].equity?.toFixed(2) ?? null,
        margin: row.snapshots[0].margin?.toFixed(2) ?? null,
        freeMargin: row.snapshots[0].freeMargin?.toFixed(2) ?? null,
        floatingPl: row.snapshots[0].floatingPl?.toFixed(2) ?? null,
        source: row.snapshots[0].source as AccountSnapshotRecord["source"],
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
    if (changed) forgetDevices(changed);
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

export const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "P2002";

/** Every account of the workspace, archived ones included, oldest first. */
export async function accountRecords(db: Db, workspaceId: string): Promise<AccountRecord[]> {
  return (await db.account.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, select: ACCOUNT })).map(toRecord);
}
