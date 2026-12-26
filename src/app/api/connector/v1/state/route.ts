import type { NextRequest } from "next/server";
import { parseStateReport } from "@/lib/connector/capture";
import { deviceAnswer, deviceGate } from "@/server/connector-gate";
import { BODY, readJson, refuse } from "@/server/connector-route";
import { reportState } from "@/server/dal/captures";

/** P2J-R1: the connector reports Pause/Resume of one account and its screenshot component's status. Device token only. */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await deviceGate(request, { rate: "capture", atOnce: 2 });
  if ("refusal" in gate) return gate.refusal;
  try {
    const body = await readJson(request, BODY.small);
    if ("error" in body) return refuse(body.status, "invalid", body.error);
    const parsed = parseStateReport(body.value);
    if ("error" in parsed) return refuse(422, "invalid", parsed.error);
    return await deviceAnswer(gate, await reportState(gate.hash, parsed));
  } catch (error) {
    console.error("connector state failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not save the connector state. The connector tries again.");
  } finally {
    gate.done();
  }
}
