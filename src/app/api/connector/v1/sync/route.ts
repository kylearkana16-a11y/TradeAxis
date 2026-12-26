import type { NextRequest } from "next/server";
import { parseBatch } from "@/lib/connector/protocol";
import { deviceAnswer, deviceGate } from "@/server/connector-gate";
import { BODY, readJson, refuse } from "@/server/connector-route";
import { ingestBatch } from "@/server/dal/connector";

/**
 * P2J: one message from a paired MT5 connector (heartbeat, account figures, open positions, orders, deals). Authorized only by the device
 * token in the Authorization header, hashed here and resolved by the database; never by a session or cookie. Read-only by design: the answer
 * carries acknowledgement, cursor and cadence, never an instruction to trade.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  // Two at once: a repeated message may wait for the one it repeats.
  const gate = await deviceGate(request, { rate: "sync", atOnce: 2, unpaired: "This connector is not paired. Pair it in TradeAxis." });
  if ("refusal" in gate) return gate.refusal;
  try {
    const body = await readJson(request, BODY.sync);
    if ("error" in body) return refuse(body.status, "invalid", body.error);
    return await deviceAnswer(gate, await ingestBatch(gate.hash, parseBatch(body.value)));
  } catch (error) {
    console.error("connector sync failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not save this message. The connector retries it.");
  } finally {
    gate.done();
  }
}
