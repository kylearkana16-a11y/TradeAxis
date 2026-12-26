import type { NextRequest } from "next/server";
import { deviceAnswer, deviceGate } from "@/server/connector-gate";
import { refuse } from "@/server/connector-route";
import { revokeSelf } from "@/server/dal/connector";

/** P2J-R: a connector disconnects itself with its own device token. Records stay; the token never works again. */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await deviceGate(request, { rate: "capture", atOnce: 1, unpaired: "This connector is not paired." });
  if ("refusal" in gate) return gate.refusal;
  try {
    const revoked = await revokeSelf(gate.hash);
    return await deviceAnswer(gate, revoked
      ? { status: 200, body: { ok: true, status: "revoked" } }
      : { status: 401, body: { ok: false, code: "revoked", error: "This connector was already disconnected." } });
  } catch (error) {
    console.error("connector revoke failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not disconnect the connector right now. Try again.");
  } finally {
    gate.done();
  }
}
