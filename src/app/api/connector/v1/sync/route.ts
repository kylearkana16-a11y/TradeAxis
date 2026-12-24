import type { NextRequest } from "next/server";
import { parseBatch } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { bearerToken, RATE, sha256, withinLimit } from "@/server/connector-auth";
import { answer, clientKey, readJson, refuse } from "@/server/connector-route";
import { ingestBatch } from "@/server/dal/connector";

/**
 * P2J: one message from a paired MT5 connector (heartbeat, account figures, open positions, orders, deals). Authorized only by the device
 * token in the Authorization header, hashed here and resolved by the database; never by a session or cookie. Read-only by design: the answer
 * carries acknowledgement, cursor and cadence, never an instruction to trade.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "unavailable", "Connectors sync only with the private workspace.");
  const token = bearerToken(request.headers.get("authorization"));
  const client = clientKey(request);
  if (!token) {
    withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs);
    return refuse(401, "token", "This connector is not paired. Pair it in TradeAxis.");
  }
  const hash = sha256(token);
  if (!withinLimit(`sync:${hash}`, RATE.sync.limit, RATE.sync.windowMs)) return refuse(429, "rate", "Too many messages. The connector slows down and retries.");
  if (!withinLimit(`seen:${client}`, 1_000, RATE.denied.windowMs)) return refuse(429, "rate", "Too many messages from this address.");
  const body = await readJson(request);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  try {
    const result = await ingestBatch(hash, parseBatch(body.value));
    if (result.status === 401 && !withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs)) {
      return refuse(429, "rate", "Too many refused messages. Wait 10 minutes.");
    }
    return answer(result.status, result.body);
  } catch (error) {
    console.error("connector sync failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not save this message. The connector retries it.");
  }
}
