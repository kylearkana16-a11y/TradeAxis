"use server";

import type { Usage } from "@/lib/usage";
import { PERSONAL } from "@/lib/mode";
import { loadUsage } from "@/server/dal/usage";
import { requireUser } from "@/server/session";
import { limitUser } from "@/server/user-limits";
import { describeFailure, type Result } from "./results";

/** P2K.4: storage and connected accounts of the signed-in user's own workspace. */
export async function loadUsageAction(): Promise<Result<Usage>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Usage needs the private workspace." };
  const viewer = await requireUser();
  try {
    await limitUser(viewer, "records");
    return { ok: true, data: await loadUsage(viewer) };
  } catch (error) {
    return describeFailure("load usage", error);
  }
}
