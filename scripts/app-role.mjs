// Gives the restricted database role a new random password and stores DATABASE_URL in .env.local. Run it again to rotate.
// Usage: npm run db:app-role. Needs DIRECT_URL. The password is never printed, and the server receives only its SCRAM verifier.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { loadLocalEnv, saveLocalEnv } from "./local-env.mjs";
import { exitWithRedactedError, parseSecretUrl } from "./redact.mjs";

// Any failure prints a masked message only: an uncaught error would print its raw fields, and those can hold DIRECT_URL.
process.on("uncaughtException", exitWithRedactedError);
process.on("unhandledRejection", exitWithRedactedError);

loadLocalEnv();
const direct = parseSecretUrl("DIRECT_URL", process.env.DIRECT_URL);
const project = parseSecretUrl("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
if (direct.username !== `postgres.${project}`) throw new Error("DIRECT_URL must be the session pooler address of this project.");
direct.search = "";
const ca = readFileSync("src/server/supabase-ca.ts", "utf8").match(/-----BEGIN[^`]+/)[0];

const password = randomBytes(32).toString("hex");
const salt = randomBytes(16);
const salted = pbkdf2Sync(password, salt, 4096, 32, "sha256");
const hmac = (text) => createHmac("sha256", salted).update(text).digest();
const stored = createHash("sha256").update(hmac("Client Key")).digest("base64");
const verifier = `SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${hmac("Server Key").toString("base64")}`;

const db = new pg.Client({ connectionString: direct.href, ssl: { ca, rejectUnauthorized: true } });
await db.connect();
try {
  const { rows } = await db.query(
    "SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication AS unsafe FROM pg_roles WHERE rolname = 'tradeaxis_app'",
  );
  if (rows.length !== 1 || rows[0].unsafe) throw new Error("tradeaxis_app is missing or has rights it must not have.");
  await db.query(`ALTER ROLE tradeaxis_app LOGIN PASSWORD '${verifier}'`);
} finally {
  await db.end();
}

const app = new URL(direct);
app.username = `tradeaxis_app.${project}`;
app.password = password;
app.port = "6543";
app.search = "?sslmode=verify-full";
saveLocalEnv({ DATABASE_URL: app.href });
console.log("tradeaxis_app can sign in. DATABASE_URL was saved in .env.local.");
