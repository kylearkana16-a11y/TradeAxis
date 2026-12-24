import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { type Prisma, PrismaClient } from "@/generated/prisma/client";
import { readServerEnv } from "./env";

/** Claims of a session that the server has verified. Never build them from request input. */
export interface VerifiedClaims {
  sub: string;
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

/**
 * The only way to the database. Runs `work` in one transaction that row level security limits to this user.
 * The claims end with the transaction, so a pooled connection never carries them to another user.
 */
export function withUser<T>(claims: VerifiedClaims, work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return client().$transaction(async (db) => {
    await db.$queryRaw`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: claims.sub })}, true)`;
    return work(db);
  });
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
    await db.$queryRaw`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: ownerId })}, true)`;
    return work(db, { ownerId, workspaceId, deviceId });
  });
}
