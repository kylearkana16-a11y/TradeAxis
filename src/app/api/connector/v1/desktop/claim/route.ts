import type { NextRequest } from "next/server";
import { DESKTOP, parseDesktopClaim } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { noteToken, RATE, sha256, withinLimit } from "@/server/connector-auth";
import { answer, BODY, clientKey, readJson, refuse } from "@/server/connector-route";
import { takeRate } from "@/server/rate-limit";
import { claimDesktop } from "@/server/dal/connector";

/**
 * P2J-R: TradeAxis Connector (Windows) claims the accounts the signed-in owner approved in the browser. No session: the secret verifier,
 * whose hash the browser approval holds, is the authorization; each approval is bound to one exact MT5 identity, valid 10 minutes, used once.
 * Unapproved terminals answer "waiting", so the connector simply asks again (every 3 seconds) until the owner approves or it gives up.
 */
export const dynamic = "force-dynamic";

const TOO_MANY = "Too many requests. Wait 10 minutes.";

export async function POST(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "unavailable", "Connectors authorize only with the private workspace.");
  const client = clientKey(request);
  if (!withinLimit(`claim:${client}`, RATE.claim.limit, RATE.claim.windowMs)) return refuse(429, "rate", TOO_MANY, RATE.claim.windowMs / 1000);
  const shared = await takeRate("claim", client);
  if (!shared.ok) return refuse(429, "rate", TOO_MANY, shared.retryAfter);
  const body = await readJson(request, BODY.claim);
  if ("error" in body) return refuse(body.status, "invalid", body.error);
  const parsed = parseDesktopClaim(body.value);
  if ("error" in parsed) return refuse(422, "invalid", parsed.error);
  try {
    const terminals = await claimDesktop(parsed);
    for (const t of terminals) if (t.status === "active") noteToken(sha256(t.token), true, client);
    return answer(200, { ok: true, terminals, poll: 3, expiresInMinutes: DESKTOP.claimMinutes });
  } catch (error) {
    console.error("connector claim failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not complete the authorization right now. The connector tries again.");
  }
}
