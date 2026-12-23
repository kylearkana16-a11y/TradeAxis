import "server-only";
import type { VerifiedClaims } from "@/server/db";
import { accountDataOf } from "./accounts";
import { inWorkspace } from "./core";
import { ratesOf, reportingCurrencyOf } from "./currency";
import { certificatesOf } from "./files";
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
    // P2G-R: the reporting currency and every rate come from the same moment, so every view converts the same way.
    return {
      ...accountData,
      ...ledger,
      ...trading,
      reportingCurrency: await reportingCurrencyOf(db, workspaceId),
      rates: await ratesOf(db, workspaceId),
      // P2H: certificate metadata; the files stay private and are opened through short-lived addresses.
      certificates: await certificatesOf(db, workspaceId),
    };
  });

export type WorkspaceRecordSet = Awaited<ReturnType<typeof loadWorkspaceRecords>>;
