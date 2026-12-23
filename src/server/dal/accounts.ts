import "server-only";
import type { AccountValues, AccountRecord, FirmRecord, FirmValues } from "@/lib/accounts/account-input";
import { initials } from "@/lib/accounts/manual-account";
import type { AccountConnectionState, AccountEnvironment, AccountStage, AccountStatus, AccountType } from "@/lib/domain/types";
import type { Prisma } from "@/generated/prisma/client";
import { type VerifiedClaims, withUser } from "@/server/db";

type Db = Prisma.TransactionClient;

/** A refusal the owner can act on. Anything else is a fault and is reported as unavailable. */
export class RecordError extends Error {
  constructor(
    readonly code: "invalid" | "duplicate" | "missing" | "changed" | "dependent",
    message: string,
  ) {
    super(message);
  }
}

export interface AccountLinkCounts {
  trades: number;
  financialRecords: number;
  certificates: number;
  journalRecords: number;
  goals: number;
  generalExpenses: number;
}

const GENERAL_GROUPS = ["overhead", "overheadRefund", "payable"];
const DUPLICATE_ACCOUNT = "A matching MT5 account number and server already exists.";
const DUPLICATE_FIRM = "A prop firm with this name already exists.";
const MISSING_ACCOUNT = "This account no longer exists. It may have been deleted in another tab.";

const ACCOUNT = {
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
  connection: { select: { method: true, status: true, lastSuccessAt: true } },
} as const satisfies Prisma.AccountSelect;

const FIRM = { id: true, name: true, code: true } as const satisfies Prisma.PropFirmSelect;
const firmOf = ({ id, name, code }: FirmRecord): FirmRecord => ({ id, name, code });

type AccountRow = Prisma.AccountGetPayload<{ select: typeof ACCOUNT }>;

const manilaDay = (instant: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(instant);
const isoDate = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
const dateColumn = (day: string | null) => (day ? new Date(`${day}T00:00:00Z`) : null);

function toRecord(row: AccountRow): AccountRecord {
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
    connection: row.connection && {
      method: row.connection.method as AccountConnectionState["method"],
      status: row.connection.status as AccountConnectionState["status"],
      lastSuccessAt: row.connection.lastSuccessAt?.toISOString() ?? null,
    },
  };
}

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
const inWorkspace = <T>(viewer: VerifiedClaims, work: (db: Db, workspaceId: string) => Promise<T>) =>
  withUser(viewer, async (db) => work(db, await ownWorkspace(db, viewer)));

/** One audit line. It names the changed fields, never their values, so no amount outlives a permanent deletion. */
const audit = (db: Db, viewer: VerifiedClaims, workspaceId: string, action: string, entityType: string, entityId: string, changes: object) =>
  db.auditEvent.create({ data: { workspaceId, actorId: viewer.sub, actorType: "user", action, entityType, entityId, changes } });

const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "P2002";

/** Every prop firm and account of the workspace, archived ones included. */
export function listAccountData(viewer: VerifiedClaims): Promise<{ firms: FirmRecord[]; accounts: AccountRecord[] }> {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const firms = await db.propFirm.findMany({ where: { workspaceId }, orderBy: { name: "asc" }, select: FIRM });
    const rows = await db.account.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, select: ACCOUNT });
    return { firms, accounts: rows.map(toRecord) };
  });
}

/** The firm with this name, or a new one. Names differing only in case or spacing are the same firm. */
async function firmNamed(db: Db, workspaceId: string, name: string, nameKey: string): Promise<FirmRecord & { created: boolean }> {
  const known = await db.propFirm.findUnique({ where: { workspaceId_nameKey: { workspaceId, nameKey } }, select: FIRM });
  if (known) return { ...known, created: false };
  // Two saves at once may both miss it; the unique key keeps one, and the other reads it back.
  await db.propFirm.createMany({ data: [{ workspaceId, name, nameKey, code: initials(name) }], skipDuplicates: true });
  const firm = await db.propFirm.findUniqueOrThrow({ where: { workspaceId_nameKey: { workspaceId, nameKey } }, select: FIRM });
  return { ...firm, created: true };
}

async function accountRow(db: Db, workspaceId: string, id: string) {
  const row = await db.account.findFirst({ where: { id, workspaceId }, select: ACCOUNT });
  if (!row) throw new RecordError("missing", MISSING_ACCOUNT);
  return row;
}

/** Saves a manually entered account with its manual connection. It creates no trade, balance, payout or ledger record. */
export async function createAccount(viewer: VerifiedClaims, values: AccountValues, firmKey: string) {
  try {
    return await inWorkspace(viewer, async (db, workspaceId) => {
      const prop = values.type !== "Personal Live";
      const firm = prop ? await firmNamed(db, workspaceId, values.providerName, firmKey) : null;
      const name = firm?.name ?? values.providerName;
      const created = await db.account.create({
        data: {
          workspaceId,
          propFirmId: firm?.id ?? null,
          providerName: name,
          broker: name,
          label: values.label,
          code: firm?.code ?? "MT5",
          type: values.type,
          status: "Created",
          size: values.size,
          login: values.login,
          server: values.server,
          serverKey: values.serverKey,
          openedOn: dateColumn(values.openedOn),
          openingBalance: values.openingBalance,
          environment: values.environment,
          stage: values.stage,
        },
        select: { id: true },
      });
      // Manual setup: the connection records how the account was registered. It never synchronizes.
      await db.accountConnection.create({ data: { workspaceId, accountId: created.id, method: "manual", status: "never" } });
      const row = await accountRow(db, workspaceId, created.id);
      if (firm?.created) await audit(db, viewer, workspaceId, "prop_firm.created", "prop_firm", firm.id, { fields: ["name", "code"] });
      await audit(db, viewer, workspaceId, "account.created", "account", row.id, { fields: Object.keys(values) });
      return { account: toRecord(row), firms: firm?.created ? [firmOf(firm)] : [] };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new RecordError("duplicate", DUPLICATE_ACCOUNT);
    throw error;
  }
}

/** Corrects an account's details. Its id stays, so every record that refers to it is unchanged. Prop and live never switch. */
export async function updateAccount(viewer: VerifiedClaims, id: string, values: AccountValues, firmKey: string) {
  try {
    return await inWorkspace(viewer, async (db, workspaceId) => {
      const before = await accountRow(db, workspaceId, id);
      const prop = before.type !== "Personal Live";
      if (prop !== (values.type !== "Personal Live")) throw new RecordError("invalid", "A prop account cannot become a live account, or the reverse.");
      const renamed = values.providerName !== before.providerName;
      const firm = prop && renamed ? await firmNamed(db, workspaceId, values.providerName, firmKey) : null;
      const name = firm?.name ?? values.providerName;
      const data = {
        propFirmId: prop ? (firm?.id ?? before.propFirmId) : null,
        providerName: name,
        broker: renamed && before.broker === before.providerName ? name : before.broker,
        code: firm?.code ?? before.code,
        label: values.label,
        type: values.type,
        status: values.status,
        size: values.size,
        login: values.login,
        server: values.server,
        serverKey: values.serverKey,
        openedOn: dateColumn(values.openedOn),
        openingBalance: values.openingBalance,
        environment: values.environment,
        stage: values.stage,
      };
      const row = await db.account.update({ where: { id: before.id }, data, select: ACCOUNT });
      const after = toRecord(row);
      const old = toRecord(before);
      const fields = (Object.keys(after) as (keyof AccountRecord)[]).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(old[k]));
      if (firm?.created) await audit(db, viewer, workspaceId, "prop_firm.created", "prop_firm", firm.id, { fields: ["name", "code"] });
      await audit(db, viewer, workspaceId, "account.updated", "account", row.id, { fields });
      return { account: after, firms: firm?.created ? [firmOf(firm)] : [] };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new RecordError("duplicate", DUPLICATE_ACCOUNT);
    throw error;
  }
}

/** Archive and restore. Only the date changes; the account, its relationships and its history stay. */
export function setAccountArchived(viewer: VerifiedClaims, id: string, archived: boolean) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const before = await accountRow(db, workspaceId, id);
    const row = await db.account.update({ where: { id: before.id }, data: { archivedAt: archived ? new Date() : null }, select: ACCOUNT });
    await audit(db, viewer, workspaceId, archived ? "account.archived" : "account.restored", "account", row.id, {});
    return toRecord(row);
  });
}

/** Saved records that a permanent deletion of the account removes, or only unlinks for general expenses. */
async function linkCounts(db: Db, workspaceId: string, accountId: string): Promise<AccountLinkCounts> {
  const ofAccount = { workspaceId, accountId };
  const [trades, financialRecords, generalExpenses, certificates, goals, journalRecords] = await Promise.all([
    db.trade.count({ where: ofAccount }),
    db.ledgerEntry.count({ where: { ...ofAccount, group: { notIn: GENERAL_GROUPS } } }),
    db.ledgerEntry.count({ where: { ...ofAccount, group: { in: GENERAL_GROUPS } } }),
    db.certificate.count({ where: ofAccount }),
    db.goal.count({ where: ofAccount }),
    db.journalEntry.count({ where: { workspaceId, trade: { accountId } } }),
  ]);
  return { trades, financialRecords, certificates, journalRecords, goals, generalExpenses };
}

export function accountDeletionPreview(viewer: VerifiedClaims, id: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const row = await accountRow(db, workspaceId, id);
    return { phrase: `DELETE ${row.label}`, counts: await linkCounts(db, workspaceId, row.id) };
  });
}

const sameCounts = (a: AccountLinkCounts, b: AccountLinkCounts) =>
  (Object.keys(a) as (keyof AccountLinkCounts)[]).every((key) => a[key] === b[key]);

/**
 * Permanent deletion, in one transaction. The account row is locked, its records are counted again and compared with what the owner
 * confirmed, together with the exact text. Any difference deletes nothing. General expenses lose the link and stay; the account's own
 * records go with it through the database's cascade. Strategies, prop firms and other accounts stay.
 */
export function deleteAccount(viewer: VerifiedClaims, id: string, phrase: string, confirmed: AccountLinkCounts) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const locked = await db.$queryRaw<{ id: string; label: string }[]>`
      SELECT id, label FROM app.accounts WHERE id = ${id}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
    if (!locked.length) throw new RecordError("missing", "This account no longer exists. Nothing was deleted.");
    if (phrase !== `DELETE ${locked[0].label}`) throw new RecordError("changed", "The confirmation text does not match the account. Nothing was deleted.");
    const counts = await linkCounts(db, workspaceId, id);
    if (!sameCounts(counts, confirmed)) {
      throw new RecordError("changed", "The linked records changed while this was open. Nothing was deleted. Review the new counts and confirm again.");
    }
    // The account key on ledger entries takes no action on delete, so the entries are handled first.
    await db.ledgerEntry.updateMany({ where: { workspaceId, accountId: id, group: { in: GENERAL_GROUPS } }, data: { accountId: null } });
    await db.ledgerEntry.deleteMany({ where: { workspaceId, accountId: id } });
    await db.account.delete({ where: { id } });
    await audit(db, viewer, workspaceId, "account.deleted", "account", id, { counts });
    return { id };
  });
}

export async function createFirm(viewer: VerifiedClaims, values: FirmValues): Promise<{ firm: FirmRecord; accounts: AccountRecord[] }> {
  try {
    return await inWorkspace(viewer, async (db, workspaceId) => {
      const firm = await db.propFirm.create({ data: { workspaceId, ...values }, select: FIRM });
      await audit(db, viewer, workspaceId, "prop_firm.created", "prop_firm", firm.id, { fields: ["name", "code"] });
      return { firm, accounts: [] };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new RecordError("duplicate", DUPLICATE_FIRM);
    throw error;
  }
}

/** Renames a firm. Its accounts show the new name; their ids and records stay. */
export async function updateFirm(viewer: VerifiedClaims, id: string, values: FirmValues) {
  try {
    return await inWorkspace(viewer, async (db, workspaceId) => {
      const before = await db.propFirm.findFirst({ where: { id, workspaceId }, select: FIRM });
      if (!before) throw new RecordError("missing", "This prop firm no longer exists.");
      const firm = await db.propFirm.update({ where: { id }, data: values, select: FIRM });
      if (before.name !== firm.name) {
        await db.account.updateMany({ where: { workspaceId, propFirmId: id, broker: before.name }, data: { broker: firm.name } });
      }
      await db.account.updateMany({ where: { workspaceId, propFirmId: id }, data: { providerName: firm.name, code: firm.code } });
      const fields = (["name", "code"] as const).filter((k) => before[k] !== firm[k]);
      await audit(db, viewer, workspaceId, "prop_firm.updated", "prop_firm", id, { fields });
      const rows = await db.account.findMany({ where: { workspaceId, propFirmId: id }, select: ACCOUNT });
      return { firm, accounts: rows.map(toRecord) };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new RecordError("duplicate", DUPLICATE_FIRM);
    throw error;
  }
}

/** Deletes a firm that no account uses, archived ones included. It never deletes or moves an account. */
export function deleteFirm(viewer: VerifiedClaims, id: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const locked = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.prop_firms WHERE id = ${id}::uuid AND workspace_id = ${workspaceId}::uuid FOR UPDATE`;
    if (!locked.length) throw new RecordError("missing", "This prop firm no longer exists.");
    const accounts = await db.account.count({ where: { workspaceId, propFirmId: id } });
    if (accounts) {
      throw new RecordError(
        "dependent",
        `This firm still has ${accounts} account${accounts === 1 ? "" : "s"}, archived ones included. Move them to another firm or delete them first. Nothing was deleted.`,
      );
    }
    await db.propFirm.delete({ where: { id } });
    await audit(db, viewer, workspaceId, "prop_firm.deleted", "prop_firm", id, {});
    return { id };
  });
}
