import "server-only";

type Env = Record<string, string | undefined>;

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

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
  if (!local && !["require", "verify-full"].includes(database.searchParams.get("sslmode") ?? "")) {
    throw new Error("DATABASE_URL must set sslmode.");
  }
  return { supabaseUrl: supabase.origin, supabasePublishableKey: key, databaseUrl: database.href };
}
