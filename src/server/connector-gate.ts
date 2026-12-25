import "server-only";
import type { NextRequest } from "next/server";
import { PERSONAL } from "@/lib/mode";
import { enter } from "@/server/concurrency";
import { bearerToken, noteToken, RATE, sha256, tokenBlocked, withinLimit } from "@/server/connector-auth";
import { answer, clientKey, refuse } from "@/server/connector-route";

type Refusal = ReturnType<typeof refuse>;
interface Options {
  /** Which limit per device token applies. */
  rate: "sync" | "live" | "capture";
  /** Messages of one device handled at the same time; a connector sends one after another. */
  atOnce: number;
  /** What the refusals call the action. */
  unpaired?: string;
}

/**
 * The device-token checks of every endpoint a connector calls: personal mode only, exact token shape, then the limits, all before the
 * message is read or the database is asked. The refused addresses come first, so invented tokens neither reach the database nor fill the
 * counts per token. Returns the token hash, or the refusal to send. `done` must be called when the request is over.
 */
export function deviceGate(request: NextRequest, { rate, atOnce, unpaired }: Options): { hash: string; client: string; done: () => void } | { refusal: Refusal } {
  if (!PERSONAL) return { refusal: refuse(404, "unavailable", "Connectors work only with the private workspace.") };
  const token = bearerToken(request.headers.get("authorization"));
  const client = clientKey(request);
  if (!token) {
    withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs);
    return { refusal: refuse(401, "token", unpaired ?? "This connector is not authorized. Authorize it in TradeAxis.") };
  }
  const hash = sha256(token);
  if (tokenBlocked(hash, client)) return { refusal: refuse(429, "rate", "Too many refused requests. Wait 10 minutes.") };
  if (!withinLimit(`${rate}:${hash}`, RATE[rate].limit, RATE[rate].windowMs)) return { refusal: refuse(429, "rate", "Too many requests. The connector slows down and retries.") };
  // Live messages come every second and are not stored: only their limit per token applies.
  if (rate !== "live" && !withinLimit(`seen:${client}`, 1_000, RATE.denied.windowMs)) {
    return { refusal: refuse(429, "rate", "Too many requests from this address.") };
  }
  const done = enter(`${rate}:${hash}`, atOnce);
  if (!done) return { refusal: refuse(429, "busy", "An earlier message of this connector is still being saved. It retries.") };
  return { hash, client, done };
}

/** Sends the result of a device's request; a refused token counts toward the address limit, an accepted one is remembered. */
export function deviceAnswer(gate: { hash: string; client: string }, result: { status: number; body: object }) {
  if (noteToken(gate.hash, result.status !== 401, gate.client)) return refuse(429, "rate", "Too many refused requests. Wait 10 minutes.");
  return answer(result.status, result.body);
}
