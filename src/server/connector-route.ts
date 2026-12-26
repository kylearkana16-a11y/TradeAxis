import "server-only";
import { isIP } from "node:net";
import { NextResponse, type NextRequest } from "next/server";
import { LIMITS } from "@/lib/connector/protocol";
import { readBody } from "@/server/request-body";

/** Shared handling of the connector endpoints: JSON only, bounded body, no caching, no session and no cookies. */

export const answer = (status: number, body: object, retryAfter?: number) =>
  NextResponse.json(body, {
    status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...(retryAfter !== undefined && { "retry-after": String(Math.max(1, Math.ceil(retryAfter))) }) },
  });

/** `retryAfter` (seconds) goes with every 429. */
export const refuse = (status: number, code: string, error: string, retryAfter?: number) => answer(status, { ok: false, code, error }, retryAfter);

/** The key of every sender whose address is not known. */
export const UNKNOWN_CLIENT = "unknown";
/**
 * The client address as the hosting proxy reports it; only a key for rate limits, never stored. A sender can write any `x-forwarded-for`
 * itself, so the header counts only behind a proxy that sets it (Vercel, or TRADEAXIS_TRUSTED_PROXY=1 on another host), and only its last
 * entry, the one that proxy added. Everywhere else all senders share one key. An IPv6 sender counts as its /64 network.
 */
export const clientKey = (request: Request) => clientOf(request.headers);
export function clientOf(headers: Pick<Headers, "get">): string {
  if (process.env.VERCEL !== "1" && process.env.TRADEAXIS_TRUSTED_PROXY !== "1") return UNKNOWN_CLIENT;
  const address = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim().toLowerCase() ?? "";
  const version = isIP(address);
  if (version === 4) return address;
  if (version !== 6) return UNKNOWN_CLIENT;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) return mapped[1];
  const [head, tail] = address.split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    // "::" stands for the missing groups; an IPv4 ending fills two.
    const end = tail ? tail.split(":") : [];
    const width = end.length + (end.at(-1)?.includes(".") ? 1 : 0);
    while (groups.length + width < 8) groups.push("0");
    groups.push(...end);
  }
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Largest message of each endpoint, in bytes: an account list or a code never needs the room of a synchronization. */
export const BODY = { sync: LIMITS.bodyBytes, claim: 64_000, small: 16_000 } as const;

/** Reads at most `limit` bytes and parses JSON. Oversized, slow or malformed bodies are refused without reading on. */
export async function readJson(request: NextRequest, limit: number): Promise<{ value: unknown } | { status: number; error: string }> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return { status: 415, error: "Send JSON." };
  const body = await readBody(request, limit);
  if ("refused" in body) {
    return body.refused === "too-large" ? { status: 413, error: "The message is too large." } : { status: 408, error: "The message did not arrive completely." };
  }
  if (!body.bytes.length) return { status: 400, error: "The message is empty." };
  try {
    return { value: JSON.parse(Buffer.from(body.bytes.buffer).toString("utf8")) };
  } catch {
    return { status: 400, error: "The message is not valid JSON." };
  }
}
