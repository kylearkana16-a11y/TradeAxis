import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { type Prisma, PrismaClient } from "@/generated/prisma/client";
import { readServerEnv } from "./env";

/** Claims of a session that the server has verified. Never build them from request input. */
export interface VerifiedClaims {
  sub: string;
  /** Supabase's session id. With it, a session that was ended stops working at once instead of when its access token expires. */
  sessionId?: string;
}

/** The session was ended elsewhere, or its account was deleted. Nothing was read or written. */
export class SessionEnded extends Error {
  constructor() {
    super("session ended");
  }
}

// Kept on `globalThis` so a development reload reuses the pool instead of opening another.
const shared = globalThis as { tradeAxisDb?: PrismaClient };
function client() {
  if (shared.tradeAxisDb) return shared.tradeAxisDb;
  const { databaseUrl: connectionString, databaseTls: ssl } = readServerEnv();
  return (shared.tradeAxisDb = new PrismaClient({
    adapter: new PrismaPg({ connectionString, ssl, max: 5 }),
    // A new encrypted connection to the pooler can take longer than Prisma's two seconds when the database is on another continent.
    transactionOptions: { maxWait: 10_000, timeout: 15_000 },
  }));
}

/** The user of this transaction for row level security, and UTC: saved instants must not depend on the server's or role's own time zone. */
async function actAs(db: Prisma.TransactionClient, sub: string, sessionId: string | null = null) {
  // P2K.5: the check travels with the statement every transaction needs anyway, so it costs no extra round trip.
  const [{ ended }] = await db.$queryRaw<{ ended: boolean }[]>`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub })}, true),
    set_config('TimeZone', 'UTC', true), app.session_ended(${sub}::uuid, ${sessionId}::uuid) AS ended`;
  if (ended) throw new SessionEnded();
}

/**
 * The only way to the database. Runs `work` in one transaction that row level security limits to this user.
 * The claims end with the transaction, so a pooled connection never carries them to another user.
 */
export function withUser<T>(claims: VerifiedClaims, work: (db: Prisma.TransactionClient) => Promise<T>, timeout?: number): Promise<T> {
  return client().$transaction(async (db) => {
    await actAs(db, claims.sub, claims.sessionId);
    return work(db);
  }, timeout ? { timeout } : undefined);
}

export interface ConnectorOwner {
  ownerId: string;
  workspaceId: string;
  deviceId: string;
}

/**
 * P2J: the only way a connector reaches the database. The connector has no user session; it presents a secret, which the caller hashes.
 * `app.connector_device` (device token) or `app.connector_pairing` (pairing code) returns the ids of a live match and nothing else. The rest
 * of the transaction then runs as that workspace's owner under the same row level security as `withUser`, so a device cannot reach another
 * workspace. Returns null, having done nothing, when the hash matches no live device.
 */
export function withConnector<T>(
  kind: "device" | "pairing",
  secretHash: string,
  work: (db: Prisma.TransactionClient, owner: ConnectorOwner) => Promise<T>,
): Promise<T | null> {
  return client().$transaction(async (db) => {
    const rows =
      kind === "device"
        ? await db.$queryRaw<{ owner_id: string; workspace_id: string; device_id: string }[]>`SELECT * FROM app.connector_device(${secretHash})`
        : await db.$queryRaw<{ owner_id: string; workspace_id: string; device_id: string }[]>`SELECT * FROM app.connector_pairing(${secretHash})`;
    if (rows.length !== 1) return null;
    const { owner_id: ownerId, workspace_id: workspaceId, device_id: deviceId } = rows[0];
    await actAs(db, ownerId);
    return work(db, { ownerId, workspaceId, deviceId });
  });
}

/**
 * Which of these pairing hashes match a live approval, in one statement (P2K.2): an app asking for several terminals that nobody approved
 * costs one short query. It returns only the caller's own hashes; each match is then claimed through `withConnector`.
 */
export async function livePairings(hashes: readonly string[]): Promise<Set<string>> {
  const rows = await client().$queryRaw<{ hash: string }[]>`
    SELECT h.hash FROM unnest(${[...hashes]}::text[]) AS h(hash) CROSS JOIN LATERAL app.connector_pairing(h.hash) AS p`;
  return new Set(rows.map((r) => r.hash));
}

/**
 * P2K.4 shared counters and places (src/server/rate-limit.ts). Each call is one short statement of its own, outside any transaction, on
 * tables the app role cannot read or change: only these functions reach them.
 */
export const rateStore = {
  async take(keys: string[], limits: number[], seconds: number[], cost: number) {
    const [row] = await client().$queryRaw<{ granted: number; ends_in: number; refused: number }[]>`
      SELECT * FROM app.take_rate(${keys}::text[], ${limits}::int[], ${seconds}::int[], ${cost}::int)`;
    return { granted: row.granted, endsIn: row.ends_in, refused: row.refused };
  },
  async refund(keys: string[]) {
    await client().$queryRaw`SELECT 1 FROM (SELECT app.refund_rate(${keys}::text[])) AS r`;
  },
  async takeSlot(key: string, places: number, seconds: number) {
    const [row] = await client().$queryRaw<{ token: string | null }[]>`SELECT app.take_slot(${key}, ${places}::int, ${seconds}::int)::text AS token`;
    return row.token;
  },
  async releaseSlot(key: string, token: string) {
    await client().$queryRaw`SELECT 1 FROM (SELECT app.release_slot(${key}, ${token}::uuid)) AS r`;
  },
};

/**
 * P2K.7 live pictures shared by all server processes (src/server/live-shared.ts). Each call is one short statement of its own. The app role
 * cannot read or change the tables: the functions find the account from the device token, and check ownership and the session of every
 * page at every poll. Counters are bigints and travel as text.
 */
export const liveStore = {
  async put(tokenHash: string, expected: string | null, server: string, message: object, sentAt: Date) {
    const [row] = await client().$queryRaw<{ outcome: "stored" | "older" | "recheck" | "revoked"; saved: string | null; known_digits: Record<string, number> | null; watched: boolean; elsewhere: boolean }[]>`
      SELECT outcome, saved::text, known_digits, watched, elsewhere
      FROM app.live_put(${tokenHash}, ${expected}::text::bigint, ${server}::uuid, ${JSON.stringify(message)}::text::jsonb, ${sentAt.toISOString()}::text::timestamptz)`;
    return row;
  },
  async pause(tokenHash: string, paused: boolean) {
    await client().$queryRaw`SELECT 1 FROM (SELECT app.live_pause(${tokenHash}, ${paused})) AS r`;
  },
  async bump(workspaceId: string, what: "records" | "captures" | "connections") {
    const [row] = await client().$queryRaw<{ n: string }[]>`SELECT app.live_bump(${workspaceId}::uuid, ${what})::text AS n`;
    return row.n;
  },
  /** Read inside the transaction that checks a device, before its rows. */
  async connections(db: Prisma.TransactionClient, workspaceId: string) {
    const [row] = await db.$queryRaw<{ n: string }[]>`SELECT app.live_connections(${workspaceId}::uuid)::text AS n`;
    return row.n;
  },
  async poll(server: string, pages: readonly { workspaceId: string; sub: string; sessionId?: string }[], known: Record<string, string>) {
    const [row] = await client().$queryRaw<{ answer: LiveAnswer }[]>`
      SELECT app.live_poll(${server}::uuid, ${pages.map((p) => p.workspaceId)}::text[]::uuid[], ${pages.map((p) => p.sub)}::text[]::uuid[],
        ${pages.map((p) => p.sessionId ?? null)}::text[]::uuid[], ${JSON.stringify(known)}::text::jsonb) AS answer`;
    return row.answer;
  },
  async unwatch(server: string, workspaceId: string) {
    await client().$queryRaw`SELECT 1 FROM (SELECT app.live_unwatch(${server}::uuid, ${workspaceId}::uuid)) AS r`;
  },
};
export interface LiveAnswer {
  /** Pages (counted from 1) whose session ended or that never owned the workspace. */
  ended: number[];
  rooms: Record<string, { records: number; captures: number; connections: number; pictures: { a: string; v: number; s: number; age: number; d: Record<string, number>; p: object | null }[] }>;
}
