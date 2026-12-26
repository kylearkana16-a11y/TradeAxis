import type { NextRequest } from "next/server";
import { parseCaptureRequest } from "@/lib/connector/capture";
import { deviceAnswer, deviceGate } from "@/server/connector-gate";
import { BODY, readJson, refuse } from "@/server/connector-route";
import { authorizeCapture } from "@/server/dal/captures";

/**
 * P2J-R1: a connector asks for one single-use upload ticket for one automatic chart screenshot of one synchronized deal (or reports that
 * MT5 could not capture it). Device token only; no session, no cookie. The answer never contains a Storage address or key.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await deviceGate(request, { rate: "capture", atOnce: 2 });
  if ("refusal" in gate) return gate.refusal;
  try {
    const body = await readJson(request, BODY.small);
    if ("error" in body) return refuse(body.status, "invalid", body.error);
    const parsed = parseCaptureRequest(body.value);
    if ("error" in parsed) return refuse(422, "invalid", parsed.error);
    return await deviceAnswer(gate, await authorizeCapture(gate.hash, parsed));
  } catch (error) {
    console.error("capture authorization failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not authorize this screenshot. The connector tries again.");
  } finally {
    gate.done();
  }
}
