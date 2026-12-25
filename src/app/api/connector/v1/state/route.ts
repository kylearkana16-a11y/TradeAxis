import type { NextRequest } from "next/server";
import { parseStateReport } from "@/lib/connector/capture";
import { countDenied, deviceGate } from "@/server/connector-gate";
import { answer, readJson, refuse } from "@/server/connector-route";
import { reportState } from "@/server/dal/captures";

/** P2J-R1: the connector reports Pause/Resume of one account and its screenshot component's status. Device token only. */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = deviceGate(request);
  if ("refusal" in gate) return gate.refusal;
  const body = await readJson(request);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  const parsed = parseStateReport(body.value);
  if ("error" in parsed) return refuse(422, "invalid", parsed.error);
  try {
    const result = await reportState(gate.hash, parsed);
    if (countDenied(result.status, gate.client)) return refuse(429, "rate", "Too many refused requests. Wait 10 minutes.");
    return answer(result.status, result.body);
  } catch (error) {
    console.error("connector state failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not save the connector state. The connector tries again.");
  }
}
