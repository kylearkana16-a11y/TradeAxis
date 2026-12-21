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
