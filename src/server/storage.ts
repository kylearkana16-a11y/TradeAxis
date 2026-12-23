import "server-only";
import { READ_SECONDS } from "@/lib/attachments";
import { serverAuthClient } from "./auth-client";

/**
 * P2H: the one private bucket. Every call below runs with the signed-in user's own session, so Storage applies the storage.objects policies
 * (`app_storage.object_access`): no service key, no privileged client. Signed addresses are returned to the caller only, and are never
 * stored, logged or put into an error message.
 */
export const BUCKET = "workspace-files";

export class StorageFault extends Error {
  constructor(
    readonly operation: string,
    readonly status: number | null,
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
function fault(operation: string, error: unknown): StorageFault {
  const status = statusOf(error);
  console.error(`storage: ${operation} failed (${status ?? (error as Error)?.name ?? "unknown"})`);
  return new StorageFault(operation, status);
}

const bucket = async () => (await serverAuthClient()).storage.from(BUCKET);

/** A one-time upload address for exactly this key. Storage checks the insert policy now; the token lives 2 hours and cannot overwrite. */
export async function signUpload(key: string): Promise<{ url: string }> {
  const { data, error } = await (await bucket()).createSignedUploadUrl(key);
  if (error || !data) throw fault("sign upload", error);
  return { url: data.signedUrl };
}

/** The stored bytes, or null when no object exists at the key. */
export async function readObject(key: string): Promise<Uint8Array | null> {
  const { data, error } = await (await bucket()).download(key);
  if (error) {
    const status = statusOf(error);
    if (status === 400 || status === 404) return null;
    // supabase-js reports a missing object without a status in some versions.
    if (/not.?found/i.test((error as Error).message ?? "")) return null;
    throw fault("read", error);
  }
  return new Uint8Array(await data.arrayBuffer());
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
 * cannot be reached, so the caller keeps the file row as `deleting` and retries later.
 */
export async function removeObjects(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const files = await bucket();
  const { data, error } = await files.remove(keys);
  if (error) throw fault("remove", error);
  const removed = new Set((data ?? []).map((o) => o.name));
  for (const key of keys) {
    if (removed.has(key)) continue;
    const { data: exists, error: checkError } = await files.exists(key);
    if (checkError && statusOf(checkError) !== 400 && statusOf(checkError) !== 404) throw fault("remove check", checkError);
    if (exists) throw fault("remove (refused)", null);
  }
}
