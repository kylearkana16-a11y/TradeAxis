"use server";

import type { Trade } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { listAccountData } from "@/server/dal/accounts";
import { listTrading } from "@/server/dal/trading";
import { requireUser } from "@/server/session";
import { limitUser } from "@/server/user-limits";
import { describeFailure, type Result } from "./results";

/** P2J-R1-R: the saved records a synchronization can change, in one request: accounts always, trades when asked. */
export async function loadSyncedRecordsAction(withTrades: boolean): Promise<Result<{ accounts: Awaited<ReturnType<typeof listAccountData>>; trades: Trade[] | null }>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Saving needs the private workspace." };
  const viewer = await requireUser();
  try {
    await limitUser(viewer, "records");
    const [accounts, trading] = await Promise.all([listAccountData(viewer), withTrades === true ? listTrading(viewer) : null]);
    return { ok: true, data: { accounts, trades: trading?.trades ?? null } };
  } catch (error) {
    return describeFailure("refresh synchronized records", error);
  }
}
