import type { NextRequest } from "next/server";
import { parseBatch } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { bearerToken, RATE, sha256, withinLimit } from "@/server/connector-auth";
import { answer, clientKey, readJson, refuse } from "@/server/connector-route";
import { receiveLive } from "@/server/dal/connector";

/**
 * P2J-R1-R: the newest account figures, open positions and pending orders of one account, for the live pages only. Same device token and
 * same message format as /sync, but nothing is stored: deals, history and snapshots go through /sync.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "unavailable", "Connectors sync only with the private workspace.");
  const token = bearerToken(request.headers.get("authorization"));
  const client = clientKey(request);
  const denied = () => !withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs);
  if (!token) {
    denied();
    return refuse(401, "token", "This connector is not paired. Pair it in TradeAxis.");
  }
  const hash = sha256(token);
  if (!withinLimit(`live:${hash}`, RATE.live.limit, RATE.live.windowMs)) return refuse(429, "rate", "Too many live messages. The connector slows down.");
  const body = await readJson(request);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  const batch = parseBatch(body.value);
  if ("error" in batch) return refuse(422, "invalid", batch.error);
  try {
    const result = await receiveLive(hash, batch);
    if (result.status === 401 && denied()) return refuse(429, "rate", "Too many refused messages. Wait 10 minutes.");
    return answer(result.status, result.body);
  } catch (error) {
    console.error("connector live failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not check this connector. It tries again.");
  }
}
