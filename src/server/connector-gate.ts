import "server-only";
import type { NextRequest } from "next/server";
import { PERSONAL } from "@/lib/mode";
import { enter } from "@/server/concurrency";
import { bearerToken, noteToken, RATE, sha256, tokenBlocked, tokenKnown, withinLimit } from "@/server/connector-auth";
import { answer, clientKey, refuse } from "@/server/connector-route";
import { noteDenied, takeRate } from "@/server/rate-limit";

type Refusal = ReturnType<typeof refuse>;
interface Options {
  /** Which limit per device token applies. */
  rate: "sync" | "live" | "capture";
  /** Messages of one device handled at the same time; a connector sends one after another. */
  atOnce: number;
  /** What the refusals call the action. */
  unpaired?: string;
}

const DENIED_WAIT = RATE.denied.windowMs / 1000;
const SLOWER = "Too many requests. The connector slows down and retries.";

/**
 * The device-token checks of every endpoint a connector calls: personal mode only, exact token shape, then the limits, all before the
 * message is read or the database is asked. The refused addresses come first, so invented tokens neither reach the database nor fill the
 * counts per token. The limits shared by all server processes (P2K.4) follow the ones in memory: an unknown token counts for its address, one
 * the database accepted for its device, mostly from a lease in memory, so near-real-time messages do not wait for it. Returns the token hash, or the refusal to send. `done` must be called when the request is over.
 */
export async function deviceGate(
  request: NextRequest, { rate, atOnce, unpaired }: Options,
): Promise<{ hash: string; client: string; done: () => void } | { refusal: Refusal }> {
  if (!PERSONAL) return { refusal: refuse(404, "unavailable", "Connectors work only with the private workspace.") };
  const token = bearerToken(request.headers.get("authorization"));
  const client = clientKey(request);
  if (!token) {
    withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs);
    return { refusal: refuse(401, "token", unpaired ?? "This connector is not authorized. Authorize it in TradeAxis.") };
  }
  const hash = sha256(token);
  if (tokenBlocked(hash, client)) return { refusal: refuse(429, "rate", "Too many refused requests. Wait 10 minutes.", DENIED_WAIT) };
  if (!withinLimit(`${rate}:${hash}`, RATE[rate].limit, RATE[rate].windowMs)) return { refusal: refuse(429, "rate", SLOWER, RATE[rate].windowMs / 1000) };
  const done = enter(`${rate}:${hash}`, atOnce);
  if (!done) return { refusal: refuse(429, "busy", "An earlier message of this connector is still being saved. It retries.", 2) };
  // Accepted devices are never limited by their address: many can share one.
  const shared = tokenKnown(hash) ? await takeRate(rate, hash) : await takeRate("seen", client);
  if (!shared.ok) {
    done();
    return { refusal: refuse(429, "rate", SLOWER, shared.retryAfter) };
  }
  return { hash, client, done };
}

/** Sends the result of a device's request; a refused token counts toward the address limit, an accepted one is remembered. */
export async function deviceAnswer(gate: { hash: string; client: string }, result: { status: number; body: object }) {
  const usedUp = noteToken(gate.hash, result.status !== 401, gate.client);
  if (result.status === 401) {
    const shared = await noteDenied(gate.client);
    if (usedUp || !shared.ok) return refuse(429, "rate", "Too many refused requests. Wait 10 minutes.", shared.ok ? DENIED_WAIT : shared.retryAfter);
  }
  // The connector keeps a refused screenshot and asks again; nothing changes until the owner saved some or freed space.
  return answer(result.status, result.body, result.status === 429 ? 600 : undefined);
}
