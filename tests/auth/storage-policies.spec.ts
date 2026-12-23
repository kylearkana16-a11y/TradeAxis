import { createHash, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { makePng } from "./png";

/**
 * P2H Storage authorization against the real Storage server of the disposable local stack (never the official project). Two synthetic
 * users with their own workspaces call Storage directly with their own sessions, as the app's server does. The service key is used only
 * by this test to create and remove its synthetic users and objects; the app never uses it.
 */

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const BUCKET = "workspace-files";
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

interface Party {
  id: string;
  workspace: string;
  client: SupabaseClient;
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
  if (signed.error) throw signed.error;
  const workspace = randomUUID();
  await sql("INSERT INTO app.user_profiles (id) VALUES ($1)", [data.user.id]);
  await sql("INSERT INTO app.workspaces (id, owner_id, name, is_test) VALUES ($1, $2, 'Storage test', true)", [workspace, data.user.id]);
  return { id: data.user.id, workspace, client };
}

/** A reservation as the app's server writes it: a pending row at a generated key. */
async function reserve(p: Party, purpose = "journal", mime = "image/png", size = 1000) {
  const id = randomUUID();
  const key = `${p.workspace}/${purpose}/${id}`;
  await sql(
    "INSERT INTO app.files (id, workspace_id, object_key, purpose, original_name, mime, byte_size, uploaded_by) VALUES ($1, $2, $3, $4, 'x.png', $5, $6, $7)",
    [id, p.workspace, key, purpose, mime, size, p.id],
  );
  return { id, key };
}
const markReady = (id: string, data: Buffer) =>
  sql("UPDATE app.files SET status = 'ready', sha256 = $2, validated_at = now(), byte_size = $3 WHERE id = $1", [id, sha(data), data.length]);
const objectExists = async (key: string) => (await sql("SELECT 1 FROM storage.objects WHERE bucket_id = $1 AND name = $2", [BUCKET, key])).length === 1;

/** The upload the browser makes: a one-time address signed with the user's session. */
async function signedUpload(p: Party, key: string, data: Buffer, type = "image/png") {
  const signed = await p.client.storage.from(BUCKET).createSignedUploadUrl(key);
  if (signed.error) return signed.error;
  return (await p.client.storage.from(BUCKET).uploadToSignedUrl(key, signed.data.token, blob(data, type), { contentType: type })).error;
}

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

test("a user uploads only to a key the server reserved in the user's own workspace", async () => {
  const own = await reserve(a);
  expect(await signedUpload(a, own.key, png(1))).toBeNull();
  expect(await objectExists(own.key)).toBe(true);

  const theirs = await reserve(b);
  expect(await signedUpload(a, theirs.key, png(2))).not.toBeNull();
  // A key in the user's own workspace that no row reserved, and manipulated paths, are refused.
  expect(await signedUpload(a, `${a.workspace}/journal/${randomUUID()}`, png(3))).not.toBeNull();
  expect(await signedUpload(a, `${a.workspace}/journal/../profile/${own.id}`, png(4))).not.toBeNull();
  expect(await signedUpload(a, `${b.workspace}/journal/${theirs.id}/../../${a.workspace}/x`, png(5))).not.toBeNull();
  expect(await objectExists(theirs.key)).toBe(false);
});

test("a stored file cannot be overwritten or deleted directly; the server unlinks it first", async () => {
  const file = await reserve(a);
  const data = png(6);
  expect(await signedUpload(a, file.key, data)).toBeNull();
  await markReady(file.id, data);
  const overwrite = await a.client.storage.from(BUCKET).upload(file.key, blob(png(7)), { upsert: true, contentType: "image/png" });
  expect(overwrite.error).not.toBeNull();
  await a.client.storage.from(BUCKET).remove([file.key]);
  expect(await objectExists(file.key)).toBe(true);
  const stored = await a.client.storage.from(BUCKET).download(file.key);
  expect(sha(new Uint8Array(await stored.data!.arrayBuffer()))).toBe(sha(data));
  // Unlinked by the server (deleting), the owner's session may remove it.
  await sql("UPDATE app.files SET status = 'deleting' WHERE id = $1", [file.id]);
  const removed = await a.client.storage.from(BUCKET).remove([file.key]);
  expect(removed.error).toBeNull();
  expect(await objectExists(file.key)).toBe(false);
});

test("workspace B cannot list, read, sign, replace or delete workspace A's files, even with the exact key", async () => {
  const file = await reserve(a);
  const data = png(8);
  expect(await signedUpload(a, file.key, data)).toBeNull();
  await markReady(file.id, data);
  const files = b.client.storage.from(BUCKET);
  expect((await files.download(file.key)).error).not.toBeNull();
  expect((await files.createSignedUrl(file.key, 60)).error).not.toBeNull();
  expect((await files.list(`${a.workspace}/journal`)).data ?? []).toEqual([]);
  expect((await files.upload(file.key, blob(png(9)), { upsert: true, contentType: "image/png" })).error).not.toBeNull();
  await files.remove([file.key]);
  expect(await objectExists(file.key)).toBe(true);
  // The owner sees only the owner's own files.
  const listed = (await a.client.storage.from(BUCKET).list(`${a.workspace}/journal`)).data ?? [];
  expect(listed.map((o) => o.name)).toContain(file.id);
});

test("anonymous visitors and public addresses get nothing", async () => {
  const file = await reserve(a);
  const data = png(10);
  expect(await signedUpload(a, file.key, data)).toBeNull();
  await markReady(file.id, data);
  const files = anon.storage.from(BUCKET);
  expect((await files.download(file.key)).error).not.toBeNull();
  expect((await files.createSignedUrl(file.key, 60)).error).not.toBeNull();
  expect((await files.list(a.workspace)).data ?? []).toEqual([]);
  expect((await files.createSignedUploadUrl(`${a.workspace}/journal/${randomUUID()}`)).error).not.toBeNull();
  const publicUrl = files.getPublicUrl(file.key).data.publicUrl;
  expect((await fetch(publicUrl)).status).toBeGreaterThanOrEqual(400);
});

test("a signed read address works until it expires, then fails", async () => {
  const file = await reserve(a);
  const data = png(11);
  expect(await signedUpload(a, file.key, data)).toBeNull();
  await markReady(file.id, data);
  const signed = await a.client.storage.from(BUCKET).createSignedUrl(file.key, 2);
  expect(signed.error).toBeNull();
  const first = await fetch(signed.data!.signedUrl);
  expect(first.status).toBe(200);
  expect(sha(new Uint8Array(await first.arrayBuffer()))).toBe(sha(data));
  await new Promise((r) => setTimeout(r, 4000));
  expect((await fetch(signed.data!.signedUrl)).status).toBeGreaterThanOrEqual(400);
});

test("the bucket refuses oversized objects and unsupported content types", async () => {
  const big = await reserve(a, "receipt", "application/pdf", 3_000_000);
  const oversized = Buffer.alloc(3 * 1024 * 1024 + 1, 0x41);
  oversized.write("%PDF-1.4\n", 0);
  expect(await signedUpload(a, big.key, oversized, "application/pdf")).not.toBeNull();
  const html = await reserve(a);
  expect(await signedUpload(a, html.key, Buffer.from("<html><script>alert(1)</script></html>"), "text/html")).not.toBeNull();
  const svg = await reserve(a);
  expect(await signedUpload(a, svg.key, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/svg+xml")).not.toBeNull();
  expect(await objectExists(big.key)).toBe(false);
  expect(await objectExists(html.key)).toBe(false);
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
