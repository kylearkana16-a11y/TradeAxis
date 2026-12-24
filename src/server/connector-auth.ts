import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { PAIRING } from "@/lib/connector/protocol";

/**
 * P2J connector secrets. A pairing code (shown once, 10 minutes) and a device token (32 random bytes, given to the connector once) are
 * stored only as SHA-256 hashes; neither is ever logged. Rate limits are per process and in memory: enough for the local personal server,
 * and reviewed again for public hosting in P2K.
 */

export const sha256 = (secret: string) => createHash("sha256").update(secret, "utf8").digest("hex");

export function newPairingCode(): string {
  let code = "";
  for (let i = 0; i < PAIRING.length; i++) code += PAIRING.alphabet[randomInt(PAIRING.alphabet.length)];
  return code;
}

export const newDeviceToken = () => `tax1_${randomBytes(32).toString("base64url")}`;

/** "Bearer <token>" with the exact token shape, or null. */
export function bearerToken(header: string | null): string | null {
  const match = /^Bearer (tax1_[A-Za-z0-9_-]{43})$/.exec(header ?? "");
  return match ? match[1] : null;
}

const buckets = new Map<string, { count: number; resetAt: number }>();

/** True while `key` stays within `limit` requests per `windowMs`. */
export function withinLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  if (buckets.size > 10_000) for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count++;
  return bucket.count <= limit;
}

export const RATE = {
  /** Pairing attempts per client address. With 50-bit codes valid 10 minutes, guessing is hopeless; this also limits the noise. */
  pair: { limit: 10, windowMs: 10 * 60_000 },
  /** Messages per device token: the connector needs about 2 a minute, plus history pages during a backfill. */
  sync: { limit: 120, windowMs: 60_000 },
  /** Failed device-token presentations per client address. */
  denied: { limit: 30, windowMs: 10 * 60_000 },
} as const;
