import type { NextRequest } from "next/server";
import { parsePairRequest } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { RATE, withinLimit } from "@/server/connector-auth";
import { answer, clientKey, readJson, refuse } from "@/server/connector-route";
import { pairConnector } from "@/server/dal/connector";

/**
 * P2J: the TradeAxis MT5 connector exchanges a one-time pairing code (created by the signed-in owner) for its device token. No session;
 * the code itself is the authorization, valid 10 minutes, used once. The device then waits for the owner's approval before any data counts.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "unavailable", "Connectors pair only with the private workspace.");
  if (!withinLimit(`pair:${clientKey(request)}`, RATE.pair.limit, RATE.pair.windowMs)) return refuse(429, "rate", "Too many pairing attempts. Wait 10 minutes.");
  const body = await readJson(request);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  const parsed = parsePairRequest(body.value);
  if ("error" in parsed) return refuse(422, "invalid", parsed.error);
  try {
    const result = await pairConnector(parsed);
    return answer(result.status, result.body);
  } catch (error) {
    console.error("connector pair failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not pair the connector right now. Try again in a minute.");
  }
}
