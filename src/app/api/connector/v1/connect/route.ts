import type { NextRequest } from "next/server";
import { parseConnectRequest } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { limitReached, RATE, withinLimit } from "@/server/connector-auth";
import { answer, clientKey, readJson, refuse } from "@/server/connector-route";
import { redeemConnectCode } from "@/server/dal/connector";

/**
 * P2J-R2: TradeAxis Connector exchanges the connection code shown in the dashboard for one device token per selected account. No session:
 * the code is the authorization, valid 10 minutes, used once. A wrong, expired, replaced or used code gets the same answer, so the
 * answers tell a guesser nothing. The code is never logged.
 */
export const dynamic = "force-dynamic";

const WRONG = "connect-wrong";

export async function POST(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "unavailable", "Connectors connect only with the private workspace.");
  if (!withinLimit(`connect:${clientKey(request)}`, RATE.connect.limit, RATE.connect.windowMs) || limitReached(WRONG, RATE.connectWrong.limit)) {
    return refuse(429, "rate", "Too many attempts. Wait 10 minutes, then use a new code.");
  }
  const body = await readJson(request);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  const parsed = parseConnectRequest(body.value);
  if ("error" in parsed) return refuse(422, "invalid", parsed.error);
  try {
    const result = await redeemConnectCode(parsed.code);
    if (result) return answer(200, { ok: true, ...result });
    withinLimit(WRONG, RATE.connectWrong.limit, RATE.connectWrong.windowMs);
    return refuse(410, "code", "This code does not work. It may be mistyped, expired, already used or replaced by a newer one. Generate a new code in TradeAxis.");
  } catch (error) {
    console.error("connector code failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not complete the connection right now. Try the same code again.");
  }
}
