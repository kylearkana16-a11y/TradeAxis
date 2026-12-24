import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { LIMITS } from "@/lib/connector/protocol";

/** Shared handling of the two connector endpoints: JSON only, bounded body, no caching, no session and no cookies. */

export const answer = (status: number, body: object) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export const refuse = (status: number, code: string, error: string) => answer(status, { ok: false, code, error });

/** The client address as the local server sees it; only a key for rate limits, never stored. */
export const clientKey = (request: NextRequest) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

/** Reads at most LIMITS.bodyBytes and parses JSON. Oversized or malformed bodies are refused without reading on. */
export async function readJson(request: NextRequest): Promise<{ value: unknown } | { status: number; error: string }> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return { status: 415, error: "Send JSON." };
  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > LIMITS.bodyBytes) return { status: 413, error: "The message is too large." };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400, error: "The message is empty." };
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > LIMITS.bodyBytes) {
      await reader.cancel().catch(() => undefined);
      return { status: 413, error: "The message is too large." };
    }
    chunks.push(value);
  }
  try {
    return { value: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { status: 400, error: "The message is not valid JSON." };
  }
}
