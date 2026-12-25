import "server-only";
import type { NextRequest } from "next/server";
import { PERSONAL } from "@/lib/mode";
import { bearerToken, RATE, sha256, withinLimit } from "@/server/connector-auth";
import { clientKey, refuse } from "@/server/connector-route";

/**
 * P2J-R1: the device-token checks shared by the capture and state endpoints, as in the sync endpoint: personal mode only, exact token
 * shape, per-token and per-address limits. Returns the token hash, or the refusal to send.
 */
export function deviceGate(request: NextRequest): { hash: string; client: string } | { refusal: ReturnType<typeof refuse> } {
  if (!PERSONAL) return { refusal: refuse(404, "unavailable", "Connectors work only with the private workspace.") };
  const token = bearerToken(request.headers.get("authorization"));
  const client = clientKey(request);
  if (!token) {
    withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs);
    return { refusal: refuse(401, "token", "This connector is not authorized. Authorize it in TradeAxis.") };
  }
  if (!withinLimit(`seen:${client}`, 1_000, RATE.denied.windowMs)) {
    return { refusal: refuse(429, "rate", "Too many requests from this address.") };
  }
  const hash = sha256(token);
  if (!withinLimit(`capture:${hash}`, RATE.capture.limit, RATE.capture.windowMs)) return { refusal: refuse(429, "rate", "Too many requests. The connector slows down and retries.") };
  return { hash, client };
}

/** Counts a refused token toward the address limit, as the sync endpoint does. */
export function countDenied(status: number, client: string): boolean {
  return status === 401 && !withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs);
}
