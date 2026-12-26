import type { NextRequest } from "next/server";
import { parseBatch } from "@/lib/connector/protocol";
import { deviceAnswer, deviceGate } from "@/server/connector-gate";
import { BODY, readJson, refuse } from "@/server/connector-route";
import { receiveLive } from "@/server/dal/connector";

/**
 * P2J-R1-R: the newest account figures, open positions and pending orders of one account, for the live pages only. Same device token and
 * same message format as /sync, but nothing is stored: deals, history and snapshots go through /sync.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await deviceGate(request, { rate: "live", atOnce: 4, unpaired: "This connector is not paired. Pair it in TradeAxis." });
  if ("refusal" in gate) return gate.refusal;
  try {
    const body = await readJson(request, BODY.sync);
    if ("error" in body) return refuse(body.status, "invalid", body.error);
    const batch = parseBatch(body.value);
    if ("error" in batch) return refuse(422, "invalid", batch.error);
    return await deviceAnswer(gate, await receiveLive(gate.hash, batch));
  } catch (error) {
    console.error("connector live failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not check this connector. It tries again.");
  } finally {
    gate.done();
  }
}
