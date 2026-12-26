import type { NextRequest } from "next/server";
import { parseConnectRequest } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { enterInTurn } from "@/server/concurrency";
import { noteToken, RATE, sha256, withinLimit } from "@/server/connector-auth";
import { answer, BODY, clientKey, readJson, refuse, UNKNOWN_CLIENT } from "@/server/connector-route";
import { takeRate } from "@/server/rate-limit";
import { redeemConnectCode } from "@/server/dal/connector";

/**
 * P2J-R2: TradeAxis Connector exchanges the connection code shown in the dashboard for one device token per selected account. No session:
 * the code is the authorization, valid 10 minutes, used once. A wrong, expired, replaced or used code gets the same answer, so the
 * answers tell a guesser nothing. The code is never logged.
 */
export const dynamic = "force-dynamic";

const TOO_MANY = "Too many attempts. Wait 10 minutes, then use a new code.";

export async function POST(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "unavailable", "Connectors connect only with the private workspace.");
  // Attempts are limited per address and never for everyone together. Senders without a known address share one count, so there only a
  // wrong code is refused by it: a correct one always connects.
  const client = clientKey(request);
  const local = withinLimit(`connect:${client}`, RATE.connect.limit, RATE.connect.windowMs);
  // The count all server processes share; not asked once this one already refuses.
  const shared = local ? await takeRate("connect", client) : null;
  const within = shared?.ok === true;
  const wait = shared && !shared.ok ? shared.retryAfter : RATE.connect.windowMs / 1000;
  if (!within && client !== UNKNOWN_CLIENT) return refuse(429, "rate", TOO_MANY, wait);
  const body = await readJson(request, BODY.small);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  const parsed = parseConnectRequest(body.value);
  if ("error" in parsed) return refuse(422, "invalid", parsed.error);
  // Codes are looked up a few at a time, so a flood of them leaves the database to everyone else.
  const leave = await enterInTurn("connect", 2, 50, 10_000);
  if (!leave) return refuse(503, "unavailable", "TradeAxis is busy. Try the same code again in a moment.");
  try {
    const result = await redeemConnectCode(parsed.code);
    if (result) {
      for (const account of result.accounts) noteToken(sha256(account.token), true, client);
      return answer(200, { ok: true, ...result });
    }
    if (!within) return refuse(429, "rate", TOO_MANY, wait);
    return refuse(410, "code", "This code does not work. It may be mistyped, expired, already used or replaced by a newer one. Generate a new code in TradeAxis.");
  } catch (error) {
    console.error("connector code failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not complete the connection right now. Try the same code again.");
  } finally {
    leave();
  }
}
