import type { NextRequest } from "next/server";
import { PERSONAL } from "@/lib/mode";
import { bearerToken, RATE, sha256, withinLimit } from "@/server/connector-auth";
import { answer, clientKey, refuse } from "@/server/connector-route";
import { revokeSelf } from "@/server/dal/connector";

/** P2J-R: a connector disconnects itself with its own device token. Records stay; the token never works again. */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "unavailable", "Connectors are available only with the private workspace.");
  const token = bearerToken(request.headers.get("authorization"));
  const client = clientKey(request);
  if (!token || !withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs)) {
    return refuse(token ? 429 : 401, token ? "rate" : "token", token ? "Too many requests. Wait 10 minutes." : "This connector is not paired.");
  }
  try {
    return (await revokeSelf(sha256(token))) ? answer(200, { ok: true, status: "revoked" }) : refuse(401, "revoked", "This connector was already disconnected.");
  } catch (error) {
    console.error("connector revoke failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not disconnect the connector right now. Try again.");
  }
}
