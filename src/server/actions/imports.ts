"use server";

import { PERSONAL } from "@/lib/mode";
import * as dal from "@/server/dal/imports";
import { requireUser } from "@/server/session";
import { describeFailure, type Result } from "./results";

/** The files themselves go to `/api/imports` (P2K.6). */
export async function listImportsAction(): Promise<Result<Awaited<ReturnType<typeof dal.listImports>>>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Importing needs the private workspace." };
  const viewer = await requireUser();
  try {
    return { ok: true, data: await dal.listImports(viewer) };
  } catch (error) {
    return describeFailure("list imports", error);
  }
}
