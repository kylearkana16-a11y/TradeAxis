// P2H: backs up, verifies and restores the binary files of the private bucket. A database dump holds only their metadata (app.files);
// this tool keeps the objects themselves with a manifest of keys, sizes and SHA-256. Owner-run administration only, never part of the app.
//
//   node scripts/storage-backup.mjs backup  <folder>   read-only: metadata from the database, objects from Storage, manifest.json
//   node scripts/storage-backup.mjs verify  <folder>   read-only: compares the live bucket and database with the manifest
//   node scripts/storage-backup.mjs restore <folder>   uploads objects that are missing in Storage, never overwrites one
//
// Needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (Storage, bypasses its policies: keep it off every shared machine) and
// DIRECT_URL (metadata, read in a read-only transaction). `restore` refuses a remote project unless --allow-remote is given.
// Keep the folder outside Git and outside any synced or public place: it holds private financial documents. Keys are never printed.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { loadLocalEnv } from "./local-env.mjs";
import { exitWithRedactedError } from "./redact.mjs";

process.on("uncaughtException", exitWithRedactedError);
process.on("unhandledRejection", exitWithRedactedError);

const BUCKET = "workspace-files";
const [command, folderArg] = process.argv.slice(2);
if (!["backup", "verify", "restore"].includes(command ?? "") || !folderArg) {
  throw new Error("Usage: node scripts/storage-backup.mjs backup|verify|restore <folder> [--allow-remote]");
}
const folder = resolve(folderArg);
if (existsSync(join(folder, ".git")) || resolve(folder).startsWith(resolve("."))) throw new Error("Choose a folder outside the repository.");

loadLocalEnv();
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, DIRECT_URL: databaseUrl } = process.env;
if (!url || !key || !databaseUrl) throw new Error("NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or DIRECT_URL is missing.");
const local = ["127.0.0.1", "localhost"].includes(new URL(url).hostname);
if (command === "restore" && !local && !process.argv.includes("--allow-remote")) throw new Error("Restoring into a remote project needs --allow-remote.");

const storage = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(BUCKET);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The Supabase certificate the app pins (src/server/supabase-ca.ts), for a remote database. */
function tls() {
  if (local) return undefined;
  const source = readFileSync("src/server/supabase-ca.ts", "utf8");
  return { ca: source.slice(source.indexOf("-----BEGIN"), source.lastIndexOf("-----") + 5), rejectUnauthorized: true };
}

async function metadata() {
  const address = new URL(databaseUrl);
  address.searchParams.delete("sslmode");
  const db = new pg.Client({ connectionString: address.href, ssl: tls() });
  await db.connect();
  try {
    await db.query("BEGIN TRANSACTION READ ONLY");
    const files = (await db.query(
      `SELECT id, workspace_id, bucket, object_key, purpose, mime, byte_size, sha256, status FROM app.files ORDER BY workspace_id, object_key`,
    )).rows;
    const objects = (await db.query("SELECT name FROM storage.objects WHERE bucket_id = $1 ORDER BY name", [BUCKET])).rows.map((r) => r.name);
    return { files, objects };
  } finally {
    await db.query("ROLLBACK").catch(() => undefined);
    await db.end();
  }
}

async function download(objectKey) {
  const { data, error } = await storage.download(objectKey);
  if (error) return null;
  return new Uint8Array(await data.arrayBuffer());
}

const manifestFile = join(folder, "manifest.json");
const objectFile = (objectKey) => join(folder, "objects", ...objectKey.split("/"));

if (command === "backup") {
  const { files, objects } = await metadata();
  const known = new Set(files.map((f) => f.object_key));
  const entries = [];
  const missing = [];
  for (const file of files.filter((f) => f.status === "ready")) {
    const bytes = await download(file.object_key);
    if (!bytes) {
      missing.push(file.object_key);
      continue;
    }
    const digest = sha(bytes);
    if (digest !== file.sha256) throw new Error(`Checksum differs from the database for one object (${file.id}). Nothing more was written.`);
    mkdirSync(dirname(objectFile(file.object_key)), { recursive: true });
    writeFileSync(objectFile(file.object_key), bytes, { mode: 0o600 });
    entries.push({ id: file.id, workspaceId: file.workspace_id, objectKey: file.object_key, purpose: file.purpose, mime: file.mime, size: bytes.length, sha256: digest });
  }
  const manifest = {
    createdAt: new Date().toISOString(),
    bucket: BUCKET,
    project: new URL(url).hostname.split(".")[0],
    files: entries,
    // Rows still waiting for upload validation or removal are listed, not copied.
    notReady: files.filter((f) => f.status !== "ready").map((f) => ({ id: f.id, status: f.status })),
    missingObjects: missing,
    objectsWithoutRow: objects.filter((name) => !known.has(name)),
  };
  mkdirSync(folder, { recursive: true });
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  console.log(`backup: ${entries.length} objects, ${entries.reduce((n, e) => n + e.size, 0)} bytes; missing ${missing.length}; without row ${manifest.objectsWithoutRow.length}; not ready ${manifest.notReady.length}`);
  if (missing.length) process.exitCode = 2;
} else {
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const { files, objects } = await metadata();
  const live = new Set(objects);
  const rows = new Map(files.map((f) => [f.object_key, f]));
  let restored = 0;
  let problems = 0;
  for (const entry of manifest.files) {
    const row = rows.get(entry.objectKey);
    if (!row || row.workspace_id !== entry.workspaceId || row.sha256 !== entry.sha256) {
      console.log(`metadata differs for ${entry.id}: restore the database first`);
      problems++;
      continue;
    }
    if (!live.has(entry.objectKey)) {
      if (command === "verify") {
        console.log(`missing object for ${entry.id}`);
        problems++;
        continue;
      }
      const bytes = readFileSync(objectFile(entry.objectKey));
      if (sha(bytes) !== entry.sha256) throw new Error(`Backup copy of ${entry.id} is damaged. Nothing was uploaded for it.`);
      const { error } = await storage.upload(entry.objectKey, new Blob([bytes], { type: entry.mime }), { upsert: false, contentType: entry.mime });
      if (error) throw new Error(`Upload of ${entry.id} failed (${error.statusCode ?? error.name}).`);
      restored++;
    }
    const check = await download(entry.objectKey);
    if (!check || sha(check) !== entry.sha256) {
      console.log(`checksum differs for ${entry.id}`);
      problems++;
    }
  }
  const manifestKeys = new Set(manifest.files.map((e) => e.objectKey));
  const unlisted = files.filter((f) => f.status === "ready" && !manifestKeys.has(f.object_key)).length;
  console.log(`${command}: ${manifest.files.length} in manifest, restored ${restored}, problems ${problems}, ready files newer than the backup ${unlisted}`);
  if (problems) process.exitCode = 2;
}
