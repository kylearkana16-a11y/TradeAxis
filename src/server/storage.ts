import "server-only";
import { READ_SECONDS } from "@/lib/attachments";
import { serverAuthClient } from "./auth-client";
import { readServerEnv } from "./env";

/**
 * P2H private bucket. Every call below runs with the signed-in user's own session, so Storage applies the storage.objects policies
 * (`app_storage.object_access`): no service key, no privileged client. Signed read addresses are returned to the caller only, and are never
 * stored, logged or put into an error message.
 *
 * P2H-R strict write mode: no upload address is ever created for the browser. Storage checks a signed upload token only when it is issued
 * and commits every upload as its own superuser, so a token outlives the reservation it was made for. Only this server writes, once per
 * file, to a key the browser never learns, with a one-time token the row holds by hash (`x-tradeaxis-write-token`).
 */
export const BUCKET = "workspace-files";
export const WRITE_TOKEN_HEADER = "x-tradeaxis-write-token";
/** A write that has not finished by then is abandoned; the file's upload deadline leaves ample room after it. */
export const WRITE_TIMEOUT_MS = 60_000;

export class StorageFault extends Error {
  constructor(
    readonly operation: string,
    readonly status: number | null,
    /** True when Storage may still commit the write (timeout or lost connection): the purge waits for the deadline. */
    readonly uncertain = false,
  ) {
    super(`storage ${operation} failed${status ? ` (${status})` : ""}`);
  }
}

const statusOf = (error: unknown) => {
  const e = error as { statusCode?: unknown; status?: unknown } | null;
  const raw = e?.statusCode ?? e?.status;
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Logs the operation and HTTP status only. */
function fault(operation: string, error: unknown, uncertain = false): StorageFault {
  const status = statusOf(error);
  console.error(`storage: ${operation} failed (${status ?? (error as Error)?.name ?? "unknown"})`);
  return new StorageFault(operation, status, uncertain);
}

const bucket = async () => (await serverAuthClient()).storage.from(BUCKET);

/** Each path segment encoded; keys are generated on the server from ids, so this only guards the format. */
const objectPath = (key: string) => key.split("/").map(encodeURIComponent).join("/");

/** The headers of a direct Storage request made with the user's own access token. Storage verifies the token itself. */
async function userHeaders(): Promise<Record<string, string>> {
  const { supabasePublishableKey } = readServerEnv();
  const { data } = await (await serverAuthClient()).auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new StorageFault("session", 401);
  return { apikey: supabasePublishableKey, authorization: `Bearer ${token}` };
}

/**
 * Writes the validated bytes to their key, once. Never upserts: an existing object makes Storage refuse, so nothing is ever replaced. The
 * content type is the one the bytes proved, not the one the browser declared, and no cache may keep the file.
 */
export async function writeObject(key: string, bytes: Uint8Array, mime: string, writeToken: string): Promise<void> {
  const { supabaseUrl } = readServerEnv();
  let response: Response;
  try {
    response = await fetch(`${supabaseUrl}/storage/v1/object/${BUCKET}/${objectPath(key)}`, {
      method: "POST",
      headers: { ...(await userHeaders()), "content-type": mime, "cache-control": "no-store", "x-upsert": "false", [WRITE_TOKEN_HEADER]: writeToken },
      body: bytes as BodyInit,
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof StorageFault) throw error;
    // Timed out or the connection dropped: Storage may still have committed the bytes.
    throw fault("write", error, true);
  }
  await response.body?.cancel().catch(() => undefined);
  if (!response.ok) throw fault("write", { status: response.status });
}

/**
 * The stored bytes, or null when no object exists at the key. While a file is validating, the read-back carries its write token: the
 * policies show a validating object to nothing else.
 */
export async function readObject(key: string, writeToken?: string): Promise<Uint8Array | null> {
  const { supabaseUrl } = readServerEnv();
  let response: Response;
  try {
    response = await fetch(`${supabaseUrl}/storage/v1/object/authenticated/${BUCKET}/${objectPath(key)}`, {
      headers: { ...(await userHeaders()), ...(writeToken ? { [WRITE_TOKEN_HEADER]: writeToken } : {}) },
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof StorageFault) throw error;
    throw fault("read", error);
  }
  if (response.status === 400 || response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw fault("read", { status: response.status });
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** Short-lived read addresses. With `downloadAs`, the response asks the browser to save the file under that name. */
export async function signRead(key: string, downloadAs?: string): Promise<string> {
  const { data, error } = await (await bucket()).createSignedUrl(key, READ_SECONDS, downloadAs ? { download: downloadAs } : undefined);
  if (error || !data) throw fault("sign read", error);
  return data.signedUrl;
}

export async function signReads(keys: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!keys.length) return out;
  const { data, error } = await (await bucket()).createSignedUrls(keys, READ_SECONDS);
  if (error || !data) throw fault("sign reads", error);
  for (const item of data) if (item.path && item.signedUrl && !item.error) out.set(item.path, item.signedUrl);
  return out;
}

/**
 * Removes these exact objects. A key with no object counts as removed. Storage answers success even when a policy refused the delete, so
 * every key it did not report as removed is checked again; one that still exists is a failure. Throws when anything stays or Storage
 * cannot be reached, so the caller keeps the file row and retries later.
 */
export async function removeObjects(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const files = await bucket();
  const { data, error } = await files.remove(keys);
  if (error) throw fault("remove", error);
  const removed = new Set((data ?? []).map((o) => o.name));
  for (const key of keys) {
    if (removed.has(key)) continue;
    if (await stillStored(files, key)) throw fault("remove (refused)", null);
  }
}

/**
 * Storage reports a missing object as HTTP 404, or (v1.62.5, the version CI runs) as HTTP 400 with body statusCode "404" and no error
 * code; `exists()` throws for the second form instead of answering false. Cleanup states allow the metadata read, so "missing" here means
 * the object is gone. Any other failure is a fault, and the purge keeps the row for the next attempt.
 */
export const isMissingObject = (error: unknown) => {
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown } | null;
  return e?.code === "NoSuchKey" || Number(e?.status) === 404 || String(e?.statusCode) === "404";
};

async function stillStored(files: Awaited<ReturnType<typeof bucket>>, key: string): Promise<boolean> {
  try {
    const { data, error } = await files.exists(key);
    if (error && !isMissingObject(error)) throw error;
    return data === true;
  } catch (error) {
    if (isMissingObject(error)) return false;
    throw fault("remove check", error);
  }
}
