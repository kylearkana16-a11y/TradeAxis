import type { NextRequest } from "next/server";
import { parsePairRequest } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { enterInTurn } from "@/server/concurrency";
import { RATE, withinLimit } from "@/server/connector-auth";
import { answer, BODY, clientKey, readJson, refuse, UNKNOWN_CLIENT } from "@/server/connector-route";
import { takeRate } from "@/server/rate-limit";
import { pairConnector } from "@/server/dal/connector";

/**
 * P2J: the TradeAxis MT5 connector exchanges a one-time pairing code (created by the signed-in owner) for its device token. No session;
 * the code itself is the authorization, valid 10 minutes, used once. The device then waits for the owner's approval before any data counts.
 */
export const dynamic = "force-dynamic";

const TOO_MANY = "Too many pairing attempts. Wait 10 minutes.";

export async function POST(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "unavailable", "Connectors pair only with the private workspace.");
  // As for connection codes: without a known address only a wrong code is refused by the shared count.
  const client = clientKey(request);
  const local = withinLimit(`pair:${client}`, RATE.pair.limit, RATE.pair.windowMs);
  // The count all server processes share; not asked once this one already refuses.
  const shared = local ? await takeRate("pair", client) : null;
  const within = shared?.ok === true;
  const wait = shared && !shared.ok ? shared.retryAfter : RATE.pair.windowMs / 1000;
  if (!within && client !== UNKNOWN_CLIENT) return refuse(429, "rate", TOO_MANY, wait);
  const body = await readJson(request, BODY.small);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  const parsed = parsePairRequest(body.value);
  if ("error" in parsed) return refuse(422, "invalid", parsed.error);
  const leave = await enterInTurn("connect", 2, 50, 10_000);
  if (!leave) return refuse(503, "unavailable", "TradeAxis is busy. Try again in a minute.");
  try {
    const result = await pairConnector(parsed);
    if (result.status === 401 && !within) return refuse(429, "rate", TOO_MANY, wait);
    return answer(result.status, result.body);
  } catch (error) {
    console.error("connector pair failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not pair the connector right now. Try again in a minute.");
  } finally {
    leave();
  }
}
