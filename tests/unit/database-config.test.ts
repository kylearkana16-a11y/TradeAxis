import { describe, expect, test } from "vitest";
import { readServerEnv } from "@/server/env";
import { migrationUrl, OFFICIAL_PROJECT } from "../../prisma/guard";

const remote = `postgresql://postgres.${OFFICIAL_PROJECT}:pw@pooler.supabase.com:5432/postgres`;

describe("migration guard", () => {
  test("only additive commands reach the official project", () => {
    expect(migrationUrl(remote, ["migrate", "deploy"])).toContain("schema=app");
    expect(migrationUrl(remote, ["migrate", "status"])).toContain("schema=app");
    const refused = ["migrate reset", "migrate reset --force", "--force migrate reset", "migrate dev", "migrate resolve", "db push", "db execute"];
    for (const command of refused) expect(() => migrationUrl(remote, command.split(" ")), command).toThrow("local database");
  });

  test("refuses another project and the transaction pooler, and allows every command locally", () => {
    expect(() => migrationUrl("postgresql://postgres:pw@db.other.supabase.co:5432/postgres", ["migrate", "deploy"])).toThrow("official");
    expect(() => migrationUrl(remote.replace("5432", "6543"), ["migrate", "deploy"])).toThrow("5432");
    expect(migrationUrl("postgresql://postgres:pw@127.0.0.1:54322/postgres", ["migrate", "dev"])).toContain("schema=app");
  });
});

describe("server settings", () => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
    DATABASE_URL: "postgresql://tradeaxis_app.abc:secret-pw@pooler.supabase.com:6543/postgres?sslmode=verify-full",
    TRADEAXIS_OWNER_ID: "6d1f3c1e-7f0a-4a55-9b57-0d6b3f0c1a11",
  };

  test("accepts the restricted role of the same project", () => {
    const read = readServerEnv(env);
    expect(read).toMatchObject({ supabaseUrl: "https://abc.supabase.co", appUrl: "http://localhost:3000", ownerId: env.TRADEAXIS_OWNER_ID });
    // The driver would let `sslmode` replace the certificate settings.
    expect(read.databaseUrl).not.toContain("sslmode");
    expect(read.databaseTls).toMatchObject({ rejectUnauthorized: true, ca: expect.stringContaining("BEGIN CERTIFICATE") });
  });

  test.each([
    ["DATABASE_URL", undefined, "missing"],
    ["DATABASE_URL", env.DATABASE_URL.replace("tradeaxis_app", "postgres"), "tradeaxis_app"],
    ["DATABASE_URL", env.DATABASE_URL.replace(".abc", ".other"), "different projects"],
    ["DATABASE_URL", env.DATABASE_URL.replace("?sslmode=verify-full", ""), "sslmode"],
    ["DATABASE_URL", env.DATABASE_URL.replace("verify-full", "require"), "verify-full"],
    ["TRADEAXIS_OWNER_ID", undefined, "owner:create"],
    ["APP_URL", "http://tradeaxis.example", "https"],
    ["DATABASE_URL", "postgresql://tradeaxis_app:secret-pw@127.0.0.1/postgres", "both"],
    ["NEXT_PUBLIC_SUPABASE_URL", "http://abc.supabase.co", "https"],
    ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_secret_x", "publishable"],
  ])("refuses a wrong %s without showing it (%#)", (name, value, message) => {
    const read = () => readServerEnv({ ...env, [name]: value });
    expect(read).toThrow(message);
    expect(read).not.toThrow("secret-pw");
  });
});
