import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { makePng } from "./png";

/**
 * P2H-R Storage authorization against the real Storage server of the disposable local stack (never the official project). Two synthetic
 * users with their own workspaces call Storage directly with their own sessions, exactly as the app's server does (src/server/storage.ts).
 * Lifecycle transitions are made in SQL the way the server's data layer makes them. The service key is used only by this test, to create
 * and remove its synthetic users, objects and the scratch bucket of the reproduction; the app never uses it.
 */

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const BUCKET = "workspace-files";
const SCRATCH = "p2hr-repro";
const TOKEN_HEADER = "x-tradeaxis-write-token";
const PASSWORD = "storage test password 1";

test.describe.configure({ mode: "serial", timeout: 120_000 });

async function sql<T extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("Storage tests need the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    return (await db.query(text, values)).rows as T[];
  } finally {
    await db.end();
  }
}

const png = (seed: number) => makePng(seed, 24, 16);
const blob = (data: Buffer, type = "image/png") => new Blob([new Uint8Array(data)], { type });
const sha = (data: Buffer | Uint8Array) => createHash("sha256").update(data).digest("hex");
const path = (key: string) => key.split("/").map(encodeURIComponent).join("/");

interface Party {
  id: string;
  workspace: string;
  client: SupabaseClient;
  access: string;
}
let admin: SupabaseClient;
let anon: SupabaseClient;
let a: Party;
let b: Party;
const created: string[] = [];

async function party(email: string): Promise<Party> {
  const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  created.push(data.user.id);
  const client = createClient(URL_, PUBLISHABLE, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (signed.error || !signed.data.session) throw signed.error ?? new Error("no session");
  const workspace = randomUUID();
  await sql("INSERT INTO app.user_profiles (id) VALUES ($1)", [data.user.id]);
  await sql("INSERT INTO app.workspaces (id, owner_id, name, is_test) VALUES ($1, $2, 'Storage test', true)", [workspace, data.user.id]);
  return { id: data.user.id, workspace, client, access: signed.data.session.access_token };
}

/** A reservation as the app's server writes it: a pending row at a random key that has nothing to do with the file's id. */
// P2K.4: as in the app, the reservation covers the file that follows (png() gives up to about 1 KB); the database refuses a larger one.
async function reserve(p: Party, purpose = "journal", mime = "image/png", size = 2000) {
  const id = randomUUID();
  const key = `${p.workspace}/${purpose}/${randomUUID()}`;
  await sql(
    "INSERT INTO app.files (id, workspace_id, object_key, purpose, original_name, mime, byte_size, uploaded_by) VALUES ($1, $2, $3, $4, 'x.png', $5, $6, $7)",
    [id, p.workspace, key, purpose, mime, size, p.id],
  );
  return { id, key };
}

/** The server's claim: pending -> validating with a one-time token whose hash the row holds, for five minutes. */
async function claim(id: string) {
  const token = randomBytes(32).toString("base64url");
  const rows = await sql(
    "UPDATE app.files SET status = 'validating', write_token_sha256 = $2, upload_deadline = now() + interval '300 seconds' WHERE id = $1 AND status = 'pending' RETURNING id",
    [id, sha(Buffer.from(token, "utf8"))],
  );
  expect(rows).toHaveLength(1);
  return token;
}
const markReady = (id: string, data: Buffer) =>
  sql(
    "UPDATE app.files SET status = 'ready', sha256 = $2, validated_at = now(), byte_size = $3, write_token_sha256 = NULL, upload_deadline = LEAST(upload_deadline, now()) WHERE id = $1 AND status = 'validating'",
    [id, sha(data), data.length],
  );
const endAs = (id: string, status: "rejected" | "failed" | "expired" | "deleting", reason: string | null) =>
  sql("UPDATE app.files SET status = $2, failure_reason = $3, write_token_sha256 = NULL, client_key = NULL WHERE id = $1", [id, status, reason]);
const objectExists = async (key: string, bucket = BUCKET) =>
  (await sql("SELECT 1 FROM storage.objects WHERE bucket_id = $1 AND name = $2", [bucket, key])).length === 1;

function headers(p: Party | null, extra: Record<string, string> = {}): Record<string, string> {
  return { apikey: PUBLISHABLE, ...(p ? { authorization: `Bearer ${p.access}` } : {}), ...extra };
}

/** The server's write (storage.writeObject): one POST, never an upsert, with the write token. */
async function write(p: Party | null, key: string, data: Buffer, opts: { token?: string; type?: string; upsert?: boolean; method?: "POST" | "PUT" } = {}) {
  const extra: Record<string, string> = { "content-type": opts.type ?? "image/png", "cache-control": "no-store", "x-upsert": String(opts.upsert ?? false) };
  if (opts.token) extra[TOKEN_HEADER] = opts.token;
  const res = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${path(key)}`, { method: opts.method ?? "POST", headers: headers(p, extra), body: new Uint8Array(data) });
  await res.body?.cancel().catch(() => undefined);
  return res.status;
}

/** The server's read-back (storage.readObject), or the owner's plain authenticated download without a token. */
async function read(p: Party | null, key: string, token?: string) {
  const res = await fetch(`${URL_}/storage/v1/object/authenticated/${BUCKET}/${path(key)}`, { headers: headers(p, token ? { [TOKEN_HEADER]: token } : {}) });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return { status: res.status, sha: null };
  }
  return { status: res.status, sha: sha(new Uint8Array(await res.arrayBuffer())) };
}

/** A one-time upload address, the P2H design this phase removes. */
async function signUpload(p: Party | null, key: string, token?: string) {
  const res = await fetch(`${URL_}/storage/v1/object/upload/sign/${BUCKET}/${path(key)}`, { method: "POST", headers: headers(p, token ? { [TOKEN_HEADER]: token } : {}) });
  await res.body?.cancel().catch(() => undefined);
  return res.status;
}

async function signRead(p: Party | null, key: string, seconds = 60, token?: string) {
  const res = await fetch(`${URL_}/storage/v1/object/sign/${BUCKET}/${path(key)}`, {
    method: "POST",
    headers: headers(p, { "content-type": "application/json", ...(token ? { [TOKEN_HEADER]: token } : {}) }),
    body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return { status: res.status, url: null };
  }
  const body = (await res.json()) as { signedURL?: string; signedUrl?: string };
  return { status: res.status, url: `${URL_}/storage/v1${body.signedURL ?? body.signedUrl}` };
}

async function remove(p: Party | null, key: string) {
  const res = await fetch(`${URL_}/storage/v1/object/${BUCKET}`, {
    method: "DELETE",
    headers: headers(p, { "content-type": "application/json" }),
    body: JSON.stringify({ prefixes: [key] }),
  });
  await res.body?.cancel().catch(() => undefined);
  return res.status;
}

async function copyOrMove(p: Party, kind: "copy" | "move", from: string, to: string, token?: string) {
  const res = await fetch(`${URL_}/storage/v1/object/${kind}`, {
    method: "POST",
    headers: headers(p, { "content-type": "application/json", ...(token ? { [TOKEN_HEADER]: token } : {}) }),
    body: JSON.stringify({ bucketId: BUCKET, sourceKey: from, destinationKey: to }),
  });
  await res.body?.cancel().catch(() => undefined);
  return res.status;
}

/** The same existence check and "missing" rule as storage.removeObjects (server-only, so mirrored here). */
async function stored(p: Party, key: string): Promise<boolean> {
  const missing = (e: unknown) => {
    const x = e as { status?: unknown; statusCode?: unknown; code?: unknown } | null;
    return x?.code === "NoSuchKey" || Number(x?.status) === 404 || String(x?.statusCode) === "404";
  };
  try {
    const { data, error } = await p.client.storage.from(BUCKET).exists(key);
    if (error && !missing(error)) throw error;
    return data === true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

const refused = (status: number) => expect(status, `Storage answered ${status}`).toBeGreaterThanOrEqual(400);

test.beforeAll(async () => {
  if (new URL(URL_).hostname !== "127.0.0.1" || !SERVICE) throw new Error("Storage tests need the disposable local stack.");
  admin = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  anon = createClient(URL_, PUBLISHABLE, { auth: { persistSession: false, autoRefreshToken: false } });
  a = await party("files-a@example.com");
  b = await party("files-b@example.com");
});

test.afterAll(async () => {
  const workspaces = [a?.workspace, b?.workspace].filter(Boolean);
  const keys = (await sql<{ name: string }>("SELECT name FROM storage.objects WHERE bucket_id = $1 AND split_part(name, '/', 1) = ANY ($2)", [BUCKET, workspaces])).map((r) => r.name);
  if (keys.length) await admin.storage.from(BUCKET).remove(keys);
  await sql("DELETE FROM app.files WHERE workspace_id = ANY ($1::uuid[])", [workspaces]);
  await sql("DELETE FROM app.workspaces WHERE id = ANY ($1::uuid[])", [workspaces]);
  await sql("DELETE FROM app.user_profiles WHERE id = ANY ($1::uuid[])", [created]);
  for (const id of created) await admin.auth.admin.deleteUser(id);
});

test("reproduction: a signed upload token outlives its policy and restores a deleted object (why P2H-R issues none)", async () => {
  // A scratch bucket with the P2H shape: an insert policy that allowed the upload when the address was issued.
  await sql("INSERT INTO storage.buckets (id, name, public) VALUES ($1, $1, false) ON CONFLICT (id) DO NOTHING", [SCRATCH]);
  await sql("DROP POLICY IF EXISTS p2hr_repro_insert ON storage.objects");
  await sql(`CREATE POLICY p2hr_repro_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = '${SCRATCH}' AND split_part(name, '/', 1) = auth.uid()::text)`);
  const key = `${a.id}/${randomUUID()}`;
  try {
    const files = a.client.storage.from(SCRATCH);
    const signed = await files.createSignedUploadUrl(key);
    expect(signed.error).toBeNull();
    // The reservation ends: the policy that allowed it is gone. The token still uploads, because Storage writes it as its own superuser.
    await sql("DROP POLICY p2hr_repro_insert ON storage.objects");
    expect((await files.uploadToSignedUrl(key, signed.data!.token, blob(png(90)), { contentType: "image/png" })).error).toBeNull();
    expect(await objectExists(key, SCRATCH)).toBe(true);
    // The object is deleted; the same token, replayed, puts an object back: an orphan nobody reserved.
    expect((await admin.storage.from(SCRATCH).remove([key])).error).toBeNull();
    expect(await objectExists(key, SCRATCH)).toBe(false);
    const replay = await files.uploadToSignedUrl(key, signed.data!.token, blob(png(91)), { contentType: "image/png" });
    expect(replay.error).toBeNull();
    expect(await objectExists(key, SCRATCH)).toBe(true);
  } finally {
    await sql("DROP POLICY IF EXISTS p2hr_repro_insert ON storage.objects");
    await admin.storage.from(SCRATCH).remove([key]);
    await admin.storage.deleteBucket(SCRATCH);
  }
});

test("one private bucket with type and size limits, and only select, insert and delete policies", async () => {
  expect(await sql("SELECT public, file_size_limit::text, allowed_mime_types FROM storage.buckets WHERE id = $1", [BUCKET])).toEqual([
    { public: false, file_size_limit: "3145728", allowed_mime_types: ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"] },
  ]);
  const policies = await sql<{ policyname: string; cmd: string; roles: string }>(
    "SELECT policyname, cmd, roles::text FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'tradeaxis_%' ORDER BY cmd",
  );
  expect(policies).toEqual([
    { policyname: "tradeaxis_files_delete", cmd: "DELETE", roles: "{authenticated}" },
    { policyname: "tradeaxis_files_insert", cmd: "INSERT", roles: "{authenticated}" },
    { policyname: "tradeaxis_files_select", cmd: "SELECT", roles: "{authenticated}" },
  ]);
});

test("no upload address can be issued for a file in any state, with or without the write token", async () => {
  const pending = await reserve(a);
  refused(await signUpload(a, pending.key));
  const validating = await reserve(a);
  const token = await claim(validating.id);
  refused(await signUpload(a, validating.key));
  refused(await signUpload(a, validating.key, token));
  expect(await write(a, validating.key, png(1), { token })).toBe(200);
  await markReady(validating.id, png(1));
  refused(await signUpload(a, validating.key, token));
  await endAs(validating.id, "deleting", null);
  refused(await signUpload(a, validating.key));
  refused(await signUpload(null, `${a.workspace}/journal/${randomUUID()}`));
  expect((await anon.storage.from(BUCKET).createSignedUploadUrl(`${a.workspace}/journal/${randomUUID()}`)).error).not.toBeNull();
});

test("only the server's write lands: validating, the right token, before the deadline, no upsert, the owner's own key", async () => {
  const file = await reserve(a);
  // Pending: nothing, with or without a guessed token.
  refused(await write(a, file.key, png(2)));
  refused(await write(a, file.key, png(2), { token: randomBytes(32).toString("base64url") }));
  const token = await claim(file.id);
  refused(await write(a, file.key, png(3)));
  refused(await write(a, file.key, png(3), { token: randomBytes(32).toString("base64url") }));
  refused(await write(a, file.key, png(3), { token, upsert: true }));
  refused(await write(a, file.key, png(3), { token, method: "PUT" }));
  refused(await write(b, file.key, png(3), { token }));
  refused(await write(null, file.key, png(3), { token }));
  expect(await objectExists(file.key)).toBe(false);
  const data = png(4);
  expect(await write(a, file.key, data, { token })).toBe(200);
  // The same token cannot write the key a second time (replay): the stored bytes stay the validated ones.
  refused(await write(a, file.key, png(5), { token }));
  refused(await write(a, file.key, png(5), { token, upsert: true }));
  expect(await read(a, file.key, token)).toEqual({ status: 200, sha: sha(data) });
  // A key in the user's own workspace that no row reserved, and manipulated paths, are refused even with a live token.
  refused(await write(a, `${a.workspace}/journal/${randomUUID()}`, png(6), { token }));
  refused(await write(a, `${a.workspace}/journal/../profile/${randomUUID()}`, png(6), { token }));
});

test("while validating, only the server's token reads the object back; nobody can sign, copy, move or delete it", async () => {
  const file = await reserve(a);
  const token = await claim(file.id);
  const data = png(7);
  expect(await write(a, file.key, data, { token })).toBe(200);
  expect((await read(a, file.key)).status).toBeGreaterThanOrEqual(400);
  expect(await read(a, file.key, token)).toEqual({ status: 200, sha: sha(data) });
  refused((await signRead(a, file.key)).status);
  refused((await signRead(a, file.key, 60, token)).status);
  expect((await read(b, file.key, token)).status).toBeGreaterThanOrEqual(400);
  const elsewhere = `${a.workspace}/journal/${randomUUID()}`;
  refused(await copyOrMove(a, "copy", file.key, elsewhere, token));
  refused(await copyOrMove(a, "move", file.key, elsewhere, token));
  await remove(a, file.key);
  expect(await objectExists(file.key)).toBe(true);
  expect(await objectExists(elsewhere)).toBe(false);
});

test("the write token is worthless after cancellation, expiry, failure, rejection, ready and deletion", async () => {
  const cases: { end: (id: string, data: Buffer) => Promise<unknown>; label: string }[] = [
    { label: "cancelled", end: (id) => endAs(id, "deleting", null) },
    { label: "expired", end: (id) => endAs(id, "expired", "interrupted") },
    { label: "failed", end: (id) => endAs(id, "failed", "verify") },
    { label: "rejected", end: (id) => endAs(id, "rejected", "content") },
    { label: "ready", end: (id, data) => markReady(id, data) },
    { label: "past deadline", end: (id) => sql("UPDATE app.files SET upload_deadline = now() - interval '1 second' WHERE id = $1", [id]) },
  ];
  for (const c of cases) {
    const file = await reserve(a);
    const token = await claim(file.id);
    await c.end(file.id, png(8));
    expect(await write(a, file.key, png(8), { token }), c.label).toBeGreaterThanOrEqual(400);
    expect(await objectExists(file.key), c.label).toBe(false);
    expect((await read(a, file.key, token)).status, c.label).toBeGreaterThanOrEqual(400);
  }
  // Deleted after it was stored: the old token cannot put it back.
  const stored = await reserve(a);
  const token = await claim(stored.id);
  expect(await write(a, stored.key, png(9), { token })).toBe(200);
  await markReady(stored.id, png(9));
  await endAs(stored.id, "deleting", null);
  expect(await remove(a, stored.key)).toBe(200);
  expect(await objectExists(stored.key)).toBe(false);
  refused(await write(a, stored.key, png(10), { token }));
  expect(await objectExists(stored.key)).toBe(false);
});

test("a ready file is read and signed by its owner only, and can never be replaced, copied, moved or deleted directly", async () => {
  const file = await reserve(a);
  const token = await claim(file.id);
  const data = png(11);
  expect(await write(a, file.key, data, { token })).toBe(200);
  await markReady(file.id, data);
  expect(await read(a, file.key)).toEqual({ status: 200, sha: sha(data) });
  const signed = await signRead(a, file.key);
  expect(signed.status).toBe(200);
  const fetched = await fetch(signed.url!);
  expect(fetched.status).toBe(200);
  expect(sha(new Uint8Array(await fetched.arrayBuffer()))).toBe(sha(data));
  refused(await write(a, file.key, png(12), { token }));
  refused(await write(a, file.key, png(12), { token, upsert: true }));
  refused(await write(a, file.key, png(12), { method: "PUT" }));
  const elsewhere = `${a.workspace}/journal/${randomUUID()}`;
  refused(await copyOrMove(a, "copy", file.key, elsewhere));
  refused(await copyOrMove(a, "move", file.key, elsewhere));
  await remove(a, file.key);
  expect(await objectExists(file.key)).toBe(true);
  expect(await objectExists(elsewhere)).toBe(false);
  expect(await read(a, file.key)).toEqual({ status: 200, sha: sha(data) });
});

test("a file being cleaned up can be deleted by its owner but never read or signed", async () => {
  for (const status of ["failed", "deleting"] as const) {
    const file = await reserve(a);
    const token = await claim(file.id);
    expect(await write(a, file.key, png(13), { token })).toBe(200);
    if (status === "deleting") await markReady(file.id, png(13));
    await endAs(file.id, status, status === "failed" ? "verify" : null);
    expect((await read(a, file.key)).status, status).toBeGreaterThanOrEqual(400);
    expect((await read(a, file.key, token)).status, status).toBeGreaterThanOrEqual(400);
    refused((await signRead(a, file.key)).status);
    await remove(b, file.key);
    expect(await objectExists(file.key), status).toBe(true);
    // The purge's existence check (storage.removeObjects): true while the object is there, "missing" once it is gone.
    expect(await stored(a, file.key), status).toBe(true);
    expect(await remove(a, file.key)).toBe(200);
    expect(await objectExists(file.key), status).toBe(false);
    expect(await stored(a, file.key), status).toBe(false);
  }
  // Refused content is never written: the purge's check must answer "missing" for a key that never held an object.
  const never = await reserve(a);
  await claim(never.id);
  await endAs(never.id, "rejected", "content");
  expect(await stored(a, never.key)).toBe(false);
});

test("workspace B cannot list, read, sign, replace or delete workspace A's files, even with the exact key and token", async () => {
  const file = await reserve(a);
  const token = await claim(file.id);
  const data = png(14);
  expect(await write(a, file.key, data, { token })).toBe(200);
  expect((await read(b, file.key, token)).status).toBeGreaterThanOrEqual(400);
  await markReady(file.id, data);
  const files = b.client.storage.from(BUCKET);
  expect((await files.download(file.key)).error).not.toBeNull();
  expect((await files.createSignedUrl(file.key, 60)).error).not.toBeNull();
  expect((await files.list(`${a.workspace}/journal`)).data ?? []).toEqual([]);
  refused(await write(b, file.key, png(15), { token, upsert: true }));
  await remove(b, file.key);
  expect(await objectExists(file.key)).toBe(true);
  expect(await read(a, file.key)).toEqual({ status: 200, sha: sha(data) });
});

test("anonymous visitors and public addresses get nothing", async () => {
  const file = await reserve(a);
  const token = await claim(file.id);
  const data = png(16);
  expect(await write(a, file.key, data, { token })).toBe(200);
  expect((await read(null, file.key, token)).status).toBeGreaterThanOrEqual(400);
  await markReady(file.id, data);
  const files = anon.storage.from(BUCKET);
  expect((await files.download(file.key)).error).not.toBeNull();
  expect((await files.createSignedUrl(file.key, 60)).error).not.toBeNull();
  expect((await files.list(a.workspace)).data ?? []).toEqual([]);
  const publicUrl = files.getPublicUrl(file.key).data.publicUrl;
  expect((await fetch(publicUrl)).status).toBeGreaterThanOrEqual(400);
});

test("resumable (TUS) uploads are refused, with or without the write token", async () => {
  const file = await reserve(a);
  const token = await claim(file.id);
  const b64 = (v: string) => Buffer.from(v).toString("base64");
  const data = png(17);
  const res = await fetch(`${URL_}/storage/v1/upload/resumable`, {
    method: "POST",
    headers: headers(a, {
      [TOKEN_HEADER]: token,
      "tus-resumable": "1.0.0",
      "upload-length": String(data.length),
      "upload-metadata": `bucketName ${b64(BUCKET)},objectName ${b64(file.key)},contentType ${b64("image/png")}`,
      "content-type": "application/offset+octet-stream",
    }),
    body: new Uint8Array(data),
  });
  await res.body?.cancel().catch(() => undefined);
  refused(res.status);
  expect(await objectExists(file.key)).toBe(false);
});

test("a signed read address works until it expires, then fails", async () => {
  const file = await reserve(a);
  const token = await claim(file.id);
  const data = png(18);
  expect(await write(a, file.key, data, { token })).toBe(200);
  await markReady(file.id, data);
  const signed = await signRead(a, file.key, 2);
  expect(signed.status).toBe(200);
  const first = await fetch(signed.url!);
  expect(first.status).toBe(200);
  expect(sha(new Uint8Array(await first.arrayBuffer()))).toBe(sha(data));
  await new Promise((r) => setTimeout(r, 4000));
  expect((await fetch(signed.url!)).status).toBeGreaterThanOrEqual(400);
});

test("the bucket refuses oversized objects and unsupported content types, even from the server's write", async () => {
  const big = await reserve(a, "receipt", "application/pdf", 3_000_000);
  const oversized = Buffer.alloc(3 * 1024 * 1024 + 1, 0x41);
  oversized.write("%PDF-1.4\n", 0);
  refused(await write(a, big.key, oversized, { token: await claim(big.id), type: "application/pdf" }));
  const html = await reserve(a);
  refused(await write(a, html.key, Buffer.from("<html><script>alert(1)</script></html>"), { token: await claim(html.id), type: "text/html" }));
  const svg = await reserve(a);
  refused(await write(a, svg.key, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), { token: await claim(svg.id), type: "image/svg+xml" }));
  expect(await objectExists(big.key)).toBe(false);
  expect(await objectExists(html.key)).toBe(false);
  expect(await objectExists(svg.key)).toBe(false);
});

test("Storage roles never reach the application tables", async () => {
  for (const role of ["authenticated", "anon"]) {
    const db = new Client(process.env.LOCAL_URL);
    await db.connect();
    try {
      await db.query("BEGIN");
      await db.query(`SET LOCAL ROLE ${role}`);
      await expect(db.query("SELECT id FROM app.files LIMIT 1")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await db.query("ROLLBACK").catch(() => undefined);
      await db.end();
    }
  }
  expect(await sql("SELECT has_schema_privilege('authenticated', 'app_storage', 'USAGE') AS usage, has_schema_privilege('anon', 'app_storage', 'USAGE') AS anon")).toEqual([
    { usage: true, anon: false },
  ]);
});
