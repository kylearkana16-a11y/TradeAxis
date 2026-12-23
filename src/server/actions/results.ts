import "server-only";
import { RecordError } from "@/server/dal/accounts";

export type FailureCode = "invalid" | "duplicate" | "missing" | "changed" | "dependent" | "denied" | "unavailable";
export type Result<T> = { ok: true; data: T } | { ok: false; code: FailureCode; error: string };

/** Walks an error and its causes, for the database's own SQLSTATE. */
function sqlState(error: unknown): string | undefined {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 5; depth++) {
    const record = current as { code?: unknown; originalCode?: unknown; cause?: unknown; meta?: { code?: unknown } };
    for (const code of [record.originalCode, record.meta?.code, record.code]) if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = record.cause;
  }
  return undefined;
}

/**
 * The answer the browser gets for a failed action. Refusals keep their message. A fault gets a general one and its code goes to the
 * server log, never a value, a query or a connection setting.
 */
export function describeFailure<T>(action: string, error: unknown): Result<T> {
  if (error instanceof RecordError) return { ok: false, code: error.code, error: error.message };
  const state = sqlState(error);
  const prisma = (error as { code?: unknown } | null)?.code;
  console.error(`db: ${action} failed (${typeof prisma === "string" ? prisma : (state ?? (error as Error)?.name ?? "unknown")})`);
  if (state === "42501") return { ok: false, code: "denied", error: "Permission denied. Nothing was changed. Sign in again." };
  return { ok: false, code: "unavailable", error: "The database could not be reached. Nothing was changed. Try again in a moment." };
}
