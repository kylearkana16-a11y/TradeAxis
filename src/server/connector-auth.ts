import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { CONNECT_CODE, PAIRING } from "@/lib/connector/protocol";

/**
 * P2J connector secrets. A pairing code (shown once, 10 minutes) and a device token (32 random bytes, given to the connector once) are
 * stored only as SHA-256 hashes; neither is ever logged. The rate limits here are the first, per-process check in memory; the limits all processes share are in rate-limit.ts.
 */

export const sha256 = (secret: string) => createHash("sha256").update(secret, "utf8").digest("hex");

function randomCode(length: number): string {
  let code = "";
  for (let i = 0; i < length; i++) code += PAIRING.alphabet[randomInt(PAIRING.alphabet.length)];
  return code;
}
export const newPairingCode = () => randomCode(PAIRING.length);

/**
 * P2J-R2 connection code: one code, one stored hash per selected account (its slot), because every device row keeps its own unique hash.
 * The prefix separates it from the Expert Advisor's pairing codes and the browser authorization, so neither can redeem the other.
 */
export const newConnectCode = () => randomCode(CONNECT_CODE.length);
export const connectCodeHash = (code: string, slot: number) => sha256(`connect:v1:${slot}:${code}`);

export const newDeviceToken = () => `tax1_${randomBytes(32).toString("base64url")}`;

/**
 * P2J-R desktop authorization. The browser approval stores, per approved account, only this hash of the challenge (SHA-256 of the
 * connector's secret verifier) and that account's exact MT5 identity. The connector claims it by presenting the verifier itself, from the
 * same terminal identity: a different login, server or currency, the challenge alone, or a second use finds nothing.
 */
export const challengeOf = (verifier: string) => sha256(verifier);
export const desktopClaimHash = (challenge: string, login: string, serverKey: string, currency: string) =>
  sha256(`desktop:v1:${challenge}:${login}:${serverKey}:${currency}`);

/** "Bearer <token>" with the exact token shape, or null. */
export function bearerToken(header: string | null): string | null {
  const match = /^Bearer (tax1_[A-Za-z0-9_-]{43})$/.exec(header ?? "");
  return match ? match[1] : null;
}

interface Limits {
  buckets: Map<string, { count: number; resetAt: number }>;
  sweptAt: number;
  /** Hashes of device tokens the database accepted lately, oldest first. */
  known: Map<string, true>;
}
// On `globalThis`: every route is a separate bundle of one process, and they share these counts.
const shared = globalThis as { tradeAxisLimits?: Limits };
const limits = () => (shared.tradeAxisLimits ??= { buckets: new Map(), sweptAt: 0, known: new Map() });
/** Expired counts are removed at most every 10 seconds, and never more than this many are kept: the oldest go first. */
const MAX_BUCKETS = 50_000;
const MAX_KNOWN = 10_000;

/** True once `key` used up its `limit`, without counting this look. */
export function limitReached(key: string, limit: number, now = Date.now()): boolean {
  const bucket = limits().buckets.get(key);
  return bucket !== undefined && bucket.resetAt > now && bucket.count >= limit;
}

/** True while `key` stays within `limit` requests per `windowMs`. */
export function withinLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const state = limits();
  const { buckets } = state;
  if (buckets.size > 10_000 && Math.abs(now - state.sweptAt) > 10_000) {
    state.sweptAt = now;
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.delete(key);
    if (buckets.size >= MAX_BUCKETS) buckets.delete(buckets.keys().next().value!);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count++;
  return bucket.count <= limit;
}
/** Marks `key` as used up until `until`: another process counted the rest. */
export function exhaust(key: string, until: number) {
  limits().buckets.set(key, { count: Number.MAX_SAFE_INTEGER, resetAt: until });
}
/** For tests: how many counts are kept. */
export const countedKeys = () => limits().buckets.size;

/**
 * Whether a token from an address with too many refused tokens is turned away before the database is asked. A token the database accepted
 * lately still passes: one wrong or old connector never stops the others behind the same address.
 */
export const tokenBlocked = (hash: string, client: string) => limitReached(`denied:${client}`, RATE.denied.limit) && !limits().known.has(hash);

/** Whether the database accepted this token lately. */
export const tokenKnown = (hash: string) => limits().known.has(hash);

/** Records the database's answer about a token. True when the address has now used up its refusals. */
export function noteToken(hash: string, accepted: boolean, client: string): boolean {
  const { known } = limits();
  known.delete(hash);
  if (!accepted) return !withinLimit(`denied:${client}`, RATE.denied.limit, RATE.denied.windowMs);
  if (known.size >= MAX_KNOWN) known.delete(known.keys().next().value!);
  known.set(hash, true);
  return false;
}

export const RATE = {
  /** Pairing attempts per client address. With 50-bit codes valid 10 minutes, guessing is hopeless; this also limits the noise. */
  pair: { limit: 10, windowMs: 10 * 60_000 },
  /** P2J-R2 connection codes: attempts per client address. No limit is shared by everyone, so nobody can use up another user's attempts. */
  connect: { limit: 10, windowMs: 10 * 60_000 },
  /** Messages per device token: the connector needs about 2 a minute, plus history pages during a backfill. */
  sync: { limit: 120, windowMs: 60_000 },
  /** P2J-R1-R live pictures per device token: at most one a second, plus one for each position or order change. Never stored. */
  live: { limit: 150, windowMs: 60_000 },
  /** Desktop claims per client address: the connector asks every 3 seconds, for all its terminals in one message, for 10 minutes at most. */
  claim: { limit: 300, windowMs: 10 * 60_000 },
  /** P2J-R1: capture authorizations, uploads and state reports per device token (a few per trade; retries back off). */
  capture: { limit: 60, windowMs: 60_000 },
  /** Failed device-token presentations per client address. */
  denied: { limit: 30, windowMs: 10 * 60_000 },
} as const;
