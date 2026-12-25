import type { NextRequest } from "next/server";
import { parseCaptureRequest } from "@/lib/connector/capture";
import { countDenied, deviceGate } from "@/server/connector-gate";
import { answer, readJson, refuse } from "@/server/connector-route";
import { authorizeCapture } from "@/server/dal/captures";

/**
 * P2J-R1: a connector asks for one single-use upload ticket for one automatic chart screenshot of one synchronized deal (or reports that
 * MT5 could not capture it). Device token only; no session, no cookie. The answer never contains a Storage address or key.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = deviceGate(request);
  if ("refusal" in gate) return gate.refusal;
  const body = await readJson(request);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  const parsed = parseCaptureRequest(body.value);
  if ("error" in parsed) return refuse(422, "invalid", parsed.error);
  try {
    const result = await authorizeCapture(gate.hash, parsed);
    if (countDenied(result.status, gate.client)) return refuse(429, "rate", "Too many refused requests. Wait 10 minutes.");
    return answer(result.status, result.body);
  } catch (error) {
    console.error("capture authorization failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not authorize this screenshot. The connector tries again.");
  }
}
