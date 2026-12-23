import "server-only";
import type { VerifiedClaims } from "@/server/db";
import { accountDataOf } from "./accounts";
import { inWorkspace } from "./core";
import { ledgerOf } from "./ledger";
import { tradingOf } from "./trading";

/**
 * P2G: every record the analytics read, in one read-only pass of one transaction under row level security. Accounts (with their newest
 * recorded snapshot), prop firms, the financial ledger with settlements and reversals, closed trades with risk and strategy, strategies,
 * plans and journal notes come from the same moment, so Overview, Calendar, Analytics, Accounts, Strategies and Reports, which all
 * compute from this one set with the shared engine, always agree. The workspace is found from the verified user id, never from the
 * request. Nothing is written and nothing synthetic is added; a failure is thrown, never turned into an empty workspace.
 */
export const loadWorkspaceRecords = (viewer: VerifiedClaims) =>
  inWorkspace(viewer, async (db, workspaceId) => {
    const accountData = await accountDataOf(db, workspaceId);
    const ledger = await ledgerOf(db, workspaceId);
    const trading = await tradingOf(db, workspaceId);
    return { ...accountData, ...ledger, ...trading };
  });

export type WorkspaceRecordSet = Awaited<ReturnType<typeof loadWorkspaceRecords>>;
