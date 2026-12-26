import "server-only";
import { CONSENTS, LAUNCH_CONSENTS } from "@/lib/consent";
import { SUPABASE_CA } from "./supabase-ca";

type Env = Record<string, string | undefined>;

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function urlOf(env: Env, name: string): URL {
  const value = env[name];
  // The value itself is never part of a message: it may hold a password.
  if (!value || !URL.canParse(value)) throw new Error(`${name} is missing or not a valid URL. See .env.example.`);
  return new URL(value);
}

/** Validates the server's settings. Called on first use, so the demo needs none of them. */
export function readServerEnv(env: Env = process.env) {
  const supabase = urlOf(env, "NEXT_PUBLIC_SUPABASE_URL");
  const database = urlOf(env, "DATABASE_URL");
  const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const local = LOOPBACK.includes(supabase.hostname);
  const project = supabase.hostname.split(".")[0];

  if (!local && !(supabase.protocol === "https:" && supabase.hostname.endsWith(".supabase.co"))) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL must be the https address of the Supabase project.");
  }
  // This key reaches browsers. A secret or legacy service key would bypass row level security there.
  if (!key.startsWith("sb_publishable_")) throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be the publishable key.");
  if (!["postgresql:", "postgres:"].includes(database.protocol)) throw new Error("DATABASE_URL must be a PostgreSQL address.");
  // Supabase's pooler expects "role.project". Any other role could bypass row level security.
  if (database.username.split(".")[0] !== "tradeaxis_app") throw new Error("DATABASE_URL must sign in as tradeaxis_app.");
  if (local !== LOOPBACK.includes(database.hostname)) {
    throw new Error("DATABASE_URL and NEXT_PUBLIC_SUPABASE_URL must both be local or both be remote.");
  }
  if (!local && !`${database.hostname} ${database.username}`.includes(project)) {
    throw new Error("DATABASE_URL and NEXT_PUBLIC_SUPABASE_URL belong to different projects.");
  }
  if (!local && database.searchParams.get("sslmode") !== "verify-full") throw new Error("DATABASE_URL must set sslmode=verify-full.");
  // The driver lets the address override `ssl`, so the parameter gives way to settings that carry the certificate.
  database.searchParams.delete("sslmode");
  const app = urlOf({ APP_URL: env.APP_URL || "http://localhost:3000" }, "APP_URL");
  if (app.protocol !== "https:" && !LOOPBACK.includes(app.hostname)) throw new Error("APP_URL must use https.");
  const ownerId = env.TRADEAXIS_OWNER_ID ?? "";
  const registration = env.TRADEAXIS_REGISTRATION === "open";
  if (!registration && !UUID.test(ownerId)) throw new Error("TRADEAXIS_OWNER_ID is missing. Run `npm run owner:create`.");
  // P2K.5: registration opens on a disposable local stack, or on a public address that is ready for it (P2L). Never on the official project
  // from this computer, and never while a legal text is a draft or every visitor would share one limit.
  if (registration && !local) {
    if (LOOPBACK.includes(app.hostname)) throw new Error("TRADEAXIS_REGISTRATION=open needs a public APP_URL. Registration stays closed on the official project until P2L.");
    if (env.VERCEL !== "1" && env.TRADEAXIS_TRUSTED_PROXY !== "1") throw new Error("TRADEAXIS_REGISTRATION=open needs visitors' addresses from a trusted proxy.");
    if (LAUNCH_CONSENTS.some((d) => !CONSENTS[d].approved)) throw new Error("TRADEAXIS_REGISTRATION=open needs approved legal texts (src/lib/consent.ts).");
  }
  return {
    supabaseUrl: supabase.origin,
    supabasePublishableKey: key,
    databaseUrl: database.href,
    /** Checks the server's certificate and that it belongs to this host name. */
    databaseTls: local ? undefined : { ca: SUPABASE_CA, rejectUnauthorized: true },
    /** Address used in emailed links. Never taken from a request, whose host a visitor can choose. */
    appUrl: app.origin,
    /** The one account that may sign in while registration is closed. */
    ownerId,
    /** P2K.5: anyone with a confirmed address may sign in, each to a workspace of their own. Supabase must allow it as well. */
    registration,
  };
}
